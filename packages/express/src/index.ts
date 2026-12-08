/**
 * Express 5 request-scope middleware for InferDI.
 *
 * Creates one InferDI scope per Express request, exposes it as `req.di`, and
 * disposes it from the underlying Node response completion events. The package
 * is lifecycle glue only: no decorators, reflection, route scanning,
 * controller layer, or handler parameter injection.
 *
 * @example
 * ```ts
 * import express from 'express'
 * import { inferdiExpress, type InferdiScopeOf } from '@inferdi/express'
 *
 * const root = buildRootContainer()
 *
 * declare global {
 *   namespace Express {
 *     interface Request {
 *       di: InferdiScopeOf<typeof root>
 *     }
 *   }
 * }
 *
 * const app = express()
 * app.use(inferdiExpress({ container: root }))
 *
 * app.get('/users/:id', async (req, res, next) => {
 *   try {
 *     res.json(await req.di.get('users').profile(req.params.id))
 *   } catch (error) {
 *     next(error)
 *   }
 * })
 * ```
 *
 * @module
 */

// @ts-types="npm:@types/express@^5.0.0"
import type { Request, RequestHandler, Response } from 'express'

// Type the host's global console for JSR source checks.
declare const console: typeof import('node:console')

/**
 * A value of type `T` or a promise resolving to it. Used by scope hooks so they
 * accept both synchronous and asynchronous implementations.
 *
 * @template T - The resolved value type.
 */
export type MaybePromise<T> = T | Promise<T>

/**
 * Minimal structural contract for a disposable InferDI request scope. Any
 * `Container` instance satisfies it.
 */
export interface InferdiScope {
  /**
   * Releases everything the scope owns. InferDI's `Container.dispose()` is
   * idempotent; custom scope implementations should preserve that behavior.
   */
  dispose(): MaybePromise<void>
}

/**
 * Structural contract for the root container handed to the middleware.
 *
 * @template Scope - The per-request scope type produced by `createScope()`.
 */
export interface InferdiRoot<Scope extends InferdiScope = InferdiScope> {
  /** Opens a fresh request scope. Called once per request. */
  createScope(): Scope
}

/**
 * Extracts the request-scope type created by a root container.
 *
 * @template Root - A structural root container with `createScope()`.
 */
export type InferdiScopeOf<Root extends InferdiRoot> =
  ReturnType<Root['createScope']>

type CreateScope<Root, Scope> = (
  root: Root,
  req: Request,
  res: Response
) => MaybePromise<Scope>

/**
 * Options for {@link inferdiExpress}.
 *
 * @template Root  - The root container type.
 * @template Scope - The per-request scope type.
 */
export type InferdiExpressOptions<
  Root extends InferdiRoot,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
> = {
  /** The root container. It is never disposed by this middleware. */
  readonly container: Root
  /**
   * Overrides how a request scope is created. Defaults to
   * `root.createScope()`. May be async.
   */
  readonly createScope?: CreateScope<Root, Scope>
  /**
   * Optional hook to hydrate the freshly created scope before route handlers
   * can read it from `req.di`.
   */
  readonly setupScope?: (
    scope: Scope,
    req: Request,
    res: Response
  ) => MaybePromise<void>
  /**
   * Overrides request-scope disposal. Defaults to `scope.dispose()`.
   */
  readonly disposeScope?: (
    scope: Scope,
    req: Request,
    res: Response
  ) => MaybePromise<void>
  /**
   * Controls whether the middleware disposes the request scope after response
   * completion. Returning `false` transfers disposal responsibility to
   * application code.
   */
  readonly autoDispose?:
    | boolean
    | ((req: Request, res: Response) => MaybePromise<boolean>)
  /**
   * Optional sink for response-completion cleanup failures. Returning normally
   * marks the cleanup error as handled; omitted failures are logged.
   */
  readonly onDisposeError?: (
    error: unknown,
    req: Request,
    res: Response
  ) => MaybePromise<void>
} & (InferdiScopeOf<Root> extends Scope ? unknown : {
  readonly createScope: CreateScope<Root, Scope>
})

type RequestWithDi<Scope extends InferdiScope> = Request & {
  di: Scope
}

type DisposeScope<Scope extends InferdiScope> = (
  scope: Scope,
  req: Request,
  res: Response
) => MaybePromise<void>

function disposeDefaultScope(scope: InferdiScope): MaybePromise<void> {
  return scope.dispose()
}

type AutoDispose = InferdiExpressOptions<InferdiRoot>['autoDispose']

type DisposeErrorHandler =
  InferdiExpressOptions<InferdiRoot>['onDisposeError']

const skippedRequests = new WeakSet<Request>()

function isPromiseLike<T>(value: T | PromiseLike<T>): value is PromiseLike<T> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  )
}

function handleDisposeError(
  error: unknown,
  req: Request,
  res: Response,
  onDisposeError: DisposeErrorHandler,
  errors: unknown[]
): void | PromiseLike<void> {
  if (onDisposeError === undefined) {
    errors.push(error)
    return
  }

  try {
    const handling = onDisposeError(error, req, res)
    if (isPromiseLike(handling)) {
      return handling.then(undefined, (handlerError) => {
        errors.push(error)
        errors.push(handlerError)
      })
    }
  } catch (handlerError) {
    errors.push(error)
    errors.push(handlerError)
  }
}

function disposeWithErrors<Scope extends InferdiScope>(
  scope: Scope,
  req: Request,
  res: Response,
  disposeScope: DisposeScope<Scope>,
  onDisposeError: DisposeErrorHandler,
  errors: unknown[]
): void | PromiseLike<void> {
  try {
    const disposing = disposeScope(scope, req, res)
    if (isPromiseLike(disposing)) {
      return disposing.then(
        undefined,
        (error) => handleDisposeError(error, req, res, onDisposeError, errors)
      )
    }
  } catch (error) {
    return handleDisposeError(error, req, res, onDisposeError, errors)
  }
}

function logCleanupErrors(errors: unknown[]): void {
  if (errors.length === 0) return

  const err = errors.length === 1
    ? errors[0]
    : new AggregateError(errors, 'InferDI Express request cleanup failed')

  try {
    console.error('Failed to dispose InferDI Express request scope', err)
  } catch {
    // Response cleanup must not fail because fallback logging failed
  }
}

const pendingSlotWork = new WeakMap<Request, Promise<unknown>>()

function inRequestSlot<T>(req: Request, run: () => T | PromiseLike<T>): T | Promise<T> {
  const pending = pendingSlotWork.get(req)
  const result = pending === undefined ? run() : pending.then(run, run)
  return isPromiseLike(result) ? trackSlotWork(req, result) : result
}

function trackSlotWork<T>(req: Request, result: PromiseLike<T>): Promise<T> {
  const work = Promise.resolve(result)
  pendingSlotWork.set(req, work)
  const release = () => {
    if (pendingSlotWork.get(req) === work) pendingSlotWork.delete(req)
  }
  void work.then(release, release)
  return work
}

function restoreSlot<Scope extends InferdiScope>(
  req: RequestWithDi<Scope>,
  hadSlot: boolean,
  previous: Scope | undefined
): void {
  if (hadSlot) (req as {di: Scope | undefined}).di = previous
  else delete (req as {di?: Scope}).di
}

function forwardError(next: (error?: unknown) => void, error: unknown): void {
  // Express uses falsy values and these strings to control routing.
  next(!error || error === 'route' || error === 'router'
    ? new Error('InferDI Express scope setup failed', {cause: error})
    : error)
}

function disposeAfterSetupFailure<Scope extends InferdiScope>(
  scope: Scope,
  req: RequestWithDi<Scope>,
  res: Response,
  disposeScope: DisposeScope<Scope>,
  onDisposeError: DisposeErrorHandler,
  hadSlot?: boolean,
  previous?: Scope
): void | PromiseLike<void> {
  const errors: unknown[] = []
  const disposing = disposeWithErrors(scope, req, res, disposeScope, onDisposeError, errors)
  const finish = () => {
    logCleanupErrors(errors)
    if (hadSlot !== undefined) restoreSlot(req, hadSlot, previous)
  }
  if (isPromiseLike(disposing)) return disposing.then(finish)
  finish()
}

function forwardOwnedFailure<Scope extends InferdiScope>(
  scope: Scope,
  req: RequestWithDi<Scope>,
  res: Response,
  next: (error?: unknown) => void,
  error: unknown,
  disposeScope: DisposeScope<Scope>,
  onDisposeError: DisposeErrorHandler,
  hadSlot?: boolean,
  previous?: Scope
): void {
  const disposing = disposeAfterSetupFailure(
    scope, req, res, disposeScope, onDisposeError, hadSlot, previous
  )
  if (isPromiseLike(disposing)) {
    void trackSlotWork(req, disposing).then(() => forwardError(next, error))
  } else {
    forwardError(next, error)
  }
}

/*
 * Response-completion disposal, shaped like the Koa adapter: a single
 * `onComplete` handler attached to `finish`/`close` removes both listeners and
 * is made idempotent by the `disposed` flag. Normal completion (`fire(false)`)
 * honors `autoDispose` and `skipInferdiDispose` — including a client abort that
 * fires `close` after the handler ran, which is the manual-ownership contract
 * (the route owns that scope's disposal). `force` is used only when the response
 * is *already* destroyed at activation: the handler never ran, so no
 * application-owned cleanup will, and force bypasses `autoDispose` /
 * `skipInferdiDispose` so an already-dead connection cannot leak its scope
 */
function activate<Scope extends InferdiScope>(
  scope: Scope,
  req: RequestWithDi<Scope>,
  res: Response,
  next: (error?: unknown) => void,
  disposeScope: DisposeScope<Scope>,
  autoDispose: AutoDispose,
  onDisposeError: DisposeErrorHandler,
  hadSlot: boolean,
  previous: Scope | undefined
): void {
  /*
   * Manual ownership over a live connection is the cheap fast path: no
   * completion listeners and no cleanup closures
   */
  if (autoDispose === false && !res.destroyed && !res.writableFinished) {
    next()
    return
  }

  let disposed = false

  const cleanupWithPolicy = async (force: boolean): Promise<void> => {
    const errors: unknown[] = []
    let shouldDispose = force || autoDispose !== false

    if (!force && typeof autoDispose === 'function') {
      try {
        const autoDisposeResult = autoDispose(req, res)
        shouldDispose = isPromiseLike(autoDisposeResult)
          ? await autoDisposeResult !== false
          : autoDisposeResult !== false
      } catch (error) {
        shouldDispose = true
        const handling = handleDisposeError(
          error,
          req,
          res,
          onDisposeError,
          errors
        )
        if (isPromiseLike(handling)) {
          await handling
        }
      }
    }

    if (shouldDispose) {
      const disposing = disposeWithErrors(
        scope,
        req,
        res,
        disposeScope,
        onDisposeError,
        errors
      )
      if (isPromiseLike(disposing)) {
        await disposing
      }
    }

    logCleanupErrors(errors)
  }

  const fire = (force: boolean): void => {
    if (disposed) return
    disposed = true

    // Keep the flag available to any other InferDI middleware on this request.
    if (!force && skippedRequests.has(req)) return

    if (!force && autoDispose === false) return
    if (disposeScope === disposeDefaultScope &&
        typeof autoDispose !== 'function' && onDisposeError === undefined) {
      // The container's default disposer takes no request slot.
      void cleanup(force)
      return
    }

    if (req.di === scope && !pendingSlotWork.has(req)) {
      const result = cleanup(force)
      if (isPromiseLike(result)) void trackSlotWork(req, result)
      return
    }

    void inRequestSlot(req, () => {
      // Only a shadowed slot needs swapping. Hold it until every hook settles.
      const visible = req.di
      if (visible === scope) return cleanup(force)
      const hadSlot = Object.hasOwn(req, 'di')
      req.di = scope
      const restoreVisible = () => restoreSlot(req, hadSlot, visible)
      const result = cleanup(force)
      if (isPromiseLike(result)) return Promise.resolve(result).finally(restoreVisible)
      restoreVisible()
    })
  }

  function cleanup(force: boolean): void | PromiseLike<void> {
    if (typeof autoDispose === 'function' || onDisposeError !== undefined) {
      return cleanupWithPolicy(force)
    }

    try {
      const disposing = disposeScope(scope, req, res)
      if (isPromiseLike(disposing)) {
        return disposing.then(undefined, (error) => logCleanupErrors([error]))
      }
    } catch (error) {
      logCleanupErrors([error])
    }
  }

  const onComplete = () => {
    res.removeListener('finish', onComplete)
    res.removeListener('close', onComplete)
    fire(false)
  }

  /*
   * Already destroyed (e.g. client disconnected during async setup, or manual
   * ownership over a dead connection): force a cleanup and never call next() —
   * the request will not complete normally
   */
  if (res.writableFinished || res.destroyed) {
    fire(!res.writableFinished)
    return
  }

  try {
    res.on('finish', onComplete)
    res.on('close', onComplete)
  } catch (error) {
    /*
     * A partial attach (`finish` on, `close` threw) would leave a live listener
     * that fires after the error handler ends the response and dispose the scope
     * a second time. Match the Koa adapter and drop both before owned cleanup
     */
    res.removeListener('finish', onComplete)
    res.removeListener('close', onComplete)
    forwardOwnedFailure(scope, req, res, next, error, disposeScope, onDisposeError, hadSlot, previous)
    return
  }

  // A custom response may finish or close as the listeners attach.
  if (res.writableFinished || res.destroyed) {
    res.removeListener('finish', onComplete)
    res.removeListener('close', onComplete)
    fire(!res.writableFinished)
    return
  }

  next()
}

function runExposeScope<Scope extends InferdiScope>(
  scope: Scope,
  req: Request,
  res: Response,
  next: (error?: unknown) => void,
  setupScope:
    | ((
        scope: Scope,
        req: Request,
        res: Response
      ) => MaybePromise<void>)
    | undefined,
  disposeScope: DisposeScope<Scope>,
  autoDispose: AutoDispose,
  onDisposeError: DisposeErrorHandler
): void {
  const pending = pendingSlotWork.get(req)
  if (pending !== undefined) {
    // Cleanup already borrowed the slot. Read the previous value after it
    // restores the slot, since setup may now race an observed response close.
    const resume = () => runExposeScope(
      scope, req, res, next, setupScope, disposeScope, autoDispose, onDisposeError
    )
    void pending.then(resume, resume)
    return
  }

  const typedReq = req as RequestWithDi<Scope>
  const hadSlot = Object.hasOwn(typedReq, 'di')
  const previous = typedReq.di

  try {
    typedReq.di = scope
  } catch (error) {
    forwardOwnedFailure(scope, typedReq, res, next, error, disposeScope, onDisposeError)
    return
  }

  if (setupScope !== undefined) {
    let result: MaybePromise<void>
    try {
      result = setupScope(scope, req, res)
    } catch (error) {
      forwardOwnedFailure(
        scope, typedReq, res, next, error, disposeScope, onDisposeError, hadSlot, previous
      )
      return
    }

    if (isPromiseLike(result)) {
      const setup = result.then(undefined, (error) => {
        const disposing = disposeAfterSetupFailure(
          scope, typedReq, res, disposeScope, onDisposeError, hadSlot, previous
        )
        if (isPromiseLike(disposing)) return disposing.then(() => { throw error })
        throw error
      })
      void trackSlotWork(req, setup).then(
        () => activate(
          scope, typedReq, res, next, disposeScope, autoDispose, onDisposeError, hadSlot, previous
        ),
        (error) => forwardError(next, error)
      )
      return
    }
  }

  activate(scope, typedReq, res, next, disposeScope, autoDispose, onDisposeError, hadSlot, previous)
}

/**
 * Marks the current Express request scope as manually owned by application
 * code. Use this when a route intentionally keeps the scope beyond the HTTP
 * response boundary, such as background work that will dispose the scope
 * later.
 * One call applies to every InferDI middleware instance on the request.
 *
 * @param req - The current Express request.
 */
export function skipInferdiDispose(req: Request): void {
  skippedRequests.add(req)
}

/**
 * Creates Express middleware that opens one InferDI request scope per request
 * and exposes it as `req.di`.
 *
 * @template Root  - The root container type.
 * @template Scope - The request scope type.
 */
export function inferdiExpress<
  Root extends InferdiRoot,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
>(
  options: InferdiExpressOptions<Root, Scope>
): RequestHandler {
  const root = options.container
  const createScope = options.createScope
  const setupScope = options.setupScope
  const disposeScope = options.disposeScope ?? disposeDefaultScope
  const autoDispose = options.autoDispose
  const onDisposeError = options.onDisposeError

  return function inferdiExpressMiddleware(req, res, next) {
    if (createScope === undefined) {
      let scope: Scope

      try {
        scope = root.createScope() as Scope
      } catch (error) {
        forwardError(next, error)
        return
      }

      runExposeScope(
        scope,
        req,
        res,
        next,
        setupScope,
        disposeScope,
        autoDispose,
        onDisposeError
      )
      return
    }

    let scopeResult: MaybePromise<Scope>

    try {
      scopeResult = createScope(root, req, res)
    } catch (error) {
      forwardError(next, error)
      return
    }

    if (isPromiseLike(scopeResult)) {
      void Promise.resolve(scopeResult).then(
        (scope) => runExposeScope(
          scope,
          req,
          res,
          next,
          setupScope,
          disposeScope,
          autoDispose,
          onDisposeError
        ),
        (error) => forwardError(next, error)
      )
      return
    }

    runExposeScope(
      scopeResult,
      req,
      res,
      next,
      setupScope,
      disposeScope,
      autoDispose,
      onDisposeError
    )
  }
}
