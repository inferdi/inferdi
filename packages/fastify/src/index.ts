/**
 * Fastify v5 request-scope adapter for InferDI.
 *
 * Registers a plugin that decorates `app.di` with your root container and, by
 * default, opens one InferDI scope per request on `request.di`. Automatic
 * cleanup after a completed response requires earlier `onResponse` hooks to
 * continue the chain. The published types stay structural — you supply
 * your own concrete container types via module augmentation.
 *
 * @example
 * ```ts
 * import Fastify from 'fastify'
 * import { inferdiFastify } from '@inferdi/fastify'
 *
 * const app = Fastify()
 * app.register(inferdiFastify, { container: root })
 * ```
 *
 * @module
 */

import fp from 'fastify-plugin'
import type {
  FastifyInstance,
  FastifyPluginAsync,
  FastifyReply,
  FastifyRequest
} from 'fastify'

/**
 * A value of type `T` or a promise resolving to it. Used by the scope hooks
 * ({@link InferdiFastifyOptions}'s `createScope` / `setupScope` /
 * `disposeScope` / `autoDispose` / `onDisposeError`) so they accept both
 * synchronous and asynchronous implementations.
 *
 * @template T - The resolved value type.
 */
export type MaybePromise<T> = T | Promise<T>

/**
 * Minimal structural contract for a disposable InferDI scope. The adapter only
 * needs a `dispose()` method; any `Container` instance satisfies it. Kept
 * intentionally narrow so the plugin never depends on the concrete container
 * type carried by your application.
 */
export interface InferdiScope {
  /**
   * Releases everything the scope owns. Must be idempotent: the adapter relies
   * on calling it at most once per request, but a no-op second call must not
   * throw or double-release. InferDI's `Container.dispose()` already satisfies
   * this; custom implementations must preserve it. May be synchronous — a sync
   * `dispose()` finishes in the same tick without scheduling a microtask.
   */
  dispose(): MaybePromise<void>
}

/**
 * Structural contract for the root container handed to the plugin. The only
 * universal requirement is `createScope()`, which the plugin calls once per
 * request to open a child scope. The root needs a `dispose()` method *only* when
 * `disposeRootOnClose: true`; that requirement is enforced at the option level
 * (see {@link ScopedOptions}'s `disposeRootOnClose`), not by this base type, so
 * the contract matches the other adapters' `InferdiRoot`.
 *
 * @template Scope - The per-request scope type produced by `createScope()`.
 */
export interface InferdiRoot<Scope extends InferdiScope = InferdiScope> {
  /** Opens a fresh child scope. Called once per request in scoped mode. */
  createScope(): Scope
}

// TS matches overloads from the end. Pad short lists for TS 5.2 and
// require a marker before the three signatures supported by core.
declare const marker: unique symbol
type Padding = {
  (this: typeof marker, input: 1): void
  (this: typeof marker, input: 2): void
  (this: typeof marker, input: 3): void
}

// Keep an invalid branch visible in unions. Only the last signature may
// accept zero arguments. Otherwise the application must choose a factory.
type ScopeResult<F> = [F] extends [never] ? false : F extends unknown
  ? Padding & F extends {
      (this: infer First, ...args: never[]): unknown
      (...args: infer A): unknown
      (...args: infer B): unknown
      (...args: infer C): infer S extends InferdiScope
    }
    ? [First] extends [typeof marker]
      ? [] extends A | B ? false
        : [] extends C ? [S] extends [never] ? false : S
          : false
      : false
    : false
  : never

// A supplied callback can also have an unrelated last overload. Capture
// the inferred function before contextual typing erases the other signatures.
type Overloaded<F> = F extends unknown
  ? Padding & F extends {
      (this: infer Previous, ...args: never[]): unknown
      (...args: never[]): unknown
    }
    ? [Previous] extends [typeof marker] ? never : F
    : never
  : never

// With exactOptionalPropertyTypes, TS treats an optional never as a
// discriminant and accepts a missing factory in the scoped union branch.
// An uninhabitable callable keeps the prohibition without that narrowing.
type ForbiddenFactory = (() => never) & {readonly [marker]: never}

type FactoryCheck<F> = {readonly createScope?: F} &
  ([Overloaded<F>] extends [never] ? unknown : {readonly createScope: never})

type IsDefaultScope<Root extends InferdiRoot, Scope> =
  [ScopeResult<Root['createScope']>] extends [Scope] ? true : false

/**
 * Extracts the request-scope type created by a root container.
 *
 * @template Root - A structural root container with `createScope()`.
 */
export type InferdiScopeOf<Root extends InferdiRoot> =
  ScopeResult<Root['createScope']> extends infer S ? S extends InferdiScope ? S : InferdiScope : never

type CreateScope<Root, Scope> = (
  root: Root,
  request: FastifyRequest,
  reply: FastifyReply
) => MaybePromise<Scope>

/**
 * Options for the default (scoped) mode: one request scope per request,
 * decorated on `request.di` with a cleanup hook in `onResponse`.
 *
 * @template Root  - The root container type.
 * @template Scope - The per-request scope type.
 */
export type ScopedOptions<
  Root extends InferdiRoot,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
> = RequestOptions<Root, Scope> & (IsDefaultScope<Root, Scope> extends true ? unknown : {
  readonly createScope: CreateScope<Root, Scope>
})

type RequestOptions<
  Root extends InferdiRoot,
  Scope extends InferdiScope
> = {
  /** The root container. Decorated on `app.di`. */
  readonly container: Root
  /** Scoped mode marker. Omit or set `true` to keep per-request scopes. */
  readonly scopePerRequest?: true
  /**
   * Overrides how a per-request scope is created. Defaults to
   * `root.createScope()`. May be async.
   */
  readonly createScope?: CreateScope<Root, Scope>
  /**
   * Optional hook to populate the freshly created scope (e.g. seed request
   * context) before it is exposed on `request.di`. Runs in `onRequest`; a
   * throw disposes the half-built scope and propagates the original error.
   */
  readonly setupScope?: (
    scope: Scope,
    request: FastifyRequest,
    reply: FastifyReply
  ) => MaybePromise<void>
  /** Overrides request-scope disposal. Defaults to `scope.dispose()`. */
  readonly disposeScope?: (
    scope: Scope,
    request: FastifyRequest,
    reply: FastifyReply
  ) => MaybePromise<void>
  /**
   * Controls whether the plugin disposes the request scope after the response
   * is sent. Returning `false` transfers disposal responsibility to application
   * code. The scope remains available through `request.di` for manual cleanup.
   */
  readonly autoDispose?:
    | boolean
    | ((request: FastifyRequest, reply: FastifyReply) => MaybePromise<boolean>)
  /**
   * Optional sink for request-scope disposal failures. Returning normally marks
   * the cleanup error as handled; omitted failures are logged with
   * `request.log.error(...)`. This hook does not receive errors from
   * earlier Fastify hooks that prevent cleanup from running.
   */
  readonly onDisposeError?: (
    error: unknown,
    request: FastifyRequest,
    reply: FastifyReply
  ) => MaybePromise<void>
  /**
   * Wait for automatic request cleanup before disposing the root on close.
   * If an earlier `onResponse` interrupts the chain, close can wait indefinitely.
   * The application owns retained scopes. Defaults to `false`.
   * Enabling it requires the root to be disposable: when `Root` has no
   * `dispose()`, this narrows to `false` so `true` is a compile error.
   */
  readonly disposeRootOnClose?: [Root] extends [InferdiScope] ? boolean : false
}

/**
 * Options for root-only mode (`scopePerRequest: false`): the plugin decorates
 * only `app.di` and installs no request/response hooks, so per-request scope
 * options are forbidden.
 *
 * @template Root  - The root container type.
 * @template Scope - The scope type (unused in this mode; kept for the union).
 */
export type RootOnlyOptions<
  Root extends InferdiRoot,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
> = {
  /** The root container. Decorated on `app.di`. */
  readonly container: Root
  /** Root-only mode marker. */
  readonly scopePerRequest: false
  /** Forbidden in root-only mode. */
  readonly createScope?: ForbiddenFactory
  /** Forbidden in root-only mode. */
  readonly setupScope?: never
  /** Forbidden in root-only mode. */
  readonly disposeScope?: never
  /** Forbidden in root-only mode. */
  readonly autoDispose?: never
  /** Forbidden in root-only mode. */
  readonly onDisposeError?: never
  /**
   * Dispose the root container on `fastify.close()`. Defaults to `false`.
   * Enabling it requires the root to be disposable: when `Root` has no
   * `dispose()`, this narrows to `false` so `true` is a compile error.
   */
  readonly disposeRootOnClose?: [Root] extends [InferdiScope] ? boolean : false
}

/**
 * Plugin options. A discriminated union on `scopePerRequest`:
 * - omitted / `true` → {@link ScopedOptions} (per-request scopes on `request.di`).
 * - `false` → {@link RootOnlyOptions} (only `app.di`, no request hooks). The
 *   per-request hooks (`createScope`, `setupScope`, `disposeScope`,
 *   `autoDispose`, `onDisposeError`) are statically forbidden in this branch.
 *
 * @template Root  - The root container type.
 * @template Scope - The per-request scope type.
 *
 * @example
 * ```ts
 * // Scoped (default):
 * app.register(inferdiFastify, { container: root })
 *
 * // Root-only:
 * app.register(inferdiFastify, { container: root, scopePerRequest: false })
 * ```
 */
export type InferdiFastifyOptions<
  Root extends InferdiRoot,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
> = ScopedOptions<Root, Scope> | RootOnlyOptions<Root, Scope>

type DecoratedRequest<Scope extends InferdiScope> = FastifyRequest & {
  di: Scope | null
}

type RequestState = {
  readonly reply: FastifyReply
  scope: BaseScope | null
  responseEnded: boolean
  routeFailed: boolean
}

type DisposeScope<Scope extends InferdiScope> = (
  scope: Scope,
  request: FastifyRequest,
  reply: FastifyReply
) => MaybePromise<void>

type AutoDispose =
  | boolean
  | ((request: FastifyRequest, reply: FastifyReply) => MaybePromise<boolean>)

type DisposeErrorHandler = (
  error: unknown,
  request: FastifyRequest,
  reply: FastifyReply
) => MaybePromise<void>

type BaseScope = InferdiScope
/*
 * The implementation always handles a disposable root: `disposeRootOnClose`
 * calls `root.dispose()`, and the public `disposeRootOnClose` type guarantees
 * the root is an `InferdiScope` whenever it can be `true`
 */
type BaseRoot = InferdiRoot<BaseScope> & InferdiScope
type BaseOptions = InferdiFastifyOptions<BaseRoot, BaseScope>

/**
 * Public call signature of {@link inferdiFastify}. A generic Fastify plugin:
 * `Root` is inferred from the `container` you pass to `app.register(...)`, and
 * `Scope` defaults to `InferdiScopeOf<Root>`, matching the other adapters.
 *
 * Inference caveat (Fastify-specific): the plugin is consumed by
 * `app.register(plugin, opts)`, whose own generics collapse a generic plugin's
 * type parameters to their constraints *before* the option object is checked.
 * As a result, hook callbacks written inline in `app.register(...)` do **not**
 * receive a concrete `Scope` — annotate the parameter explicitly to recover it:
 *
 * ```ts
 * app.register(inferdiFastify, {
 *   container: root,
 *   // Without the annotation the param is `any` (register cannot infer it).
 *   setupScope: (scope: InferdiScopeOf<typeof root>) => { ... },
 * })
 * ```
 *
 * The concrete-scope contract is delivered without annotation when the option
 * object is typed directly as {@link ScopedOptions} / {@link InferdiFastifyOptions}.
 *
 * @template Root  - The root container type.
 * @template Scope - The per-request scope type.
 */
export type InferdiFastifyPlugin = <
  Root extends InferdiRoot,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(
  fastify: FastifyInstance,
  options: FactoryCheck<Factory> & InferdiFastifyOptions<Root, Scope>
) => Promise<void>

const skippedRequests = new WeakSet<FastifyRequest>()

function hookError(error: unknown): Error {
  // Fastify treats a falsy callback argument as success.
  return error ? error as Error : new Error('InferDI Fastify scope setup failed', {cause: error})
}

function isPromiseLike<T>(value: T | PromiseLike<T>): value is PromiseLike<T> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  )
}

function handleDisposeError(
  error: unknown,
  request: FastifyRequest,
  reply: FastifyReply,
  onDisposeError: DisposeErrorHandler | undefined,
  errors: unknown[]
): void | PromiseLike<void> {
  if (onDisposeError === undefined) {
    errors.push(error)
    return
  }

  try {
    const handling = onDisposeError(error, request, reply)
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
  request: FastifyRequest,
  reply: FastifyReply,
  disposeScope: DisposeScope<Scope>,
  onDisposeError: DisposeErrorHandler | undefined,
  errors: unknown[]
): void | PromiseLike<void> {
  try {
    const disposing = disposeScope(scope, request, reply)
    if (isPromiseLike(disposing)) {
      return disposing.then(
        undefined,
        (error) => handleDisposeError(error, request, reply, onDisposeError, errors)
      )
    }
  } catch (error) {
    return handleDisposeError(error, request, reply, onDisposeError, errors)
  }
}

function logRequestCleanupErrors(
  errors: unknown[],
  request: FastifyRequest
): void {
  if (errors.length === 0) return

  const err = errors.length === 1
    ? errors[0]
    : new AggregateError(errors, 'InferDI Fastify request cleanup failed')

  try {
    request.log.error({ err }, 'Failed to dispose InferDI request scope')
  } catch {
    /*
     * A throwing custom logger must not replace the original setup error nor
     * stall the `onResponse` hook chain. Fastify's own docs recommend wrapping
     * `onResponse` logging in try/catch for exactly this reason
     */
  }
}

/**
 * Marks the current Fastify request scope as manually owned by application
 * code. Use this when a route intentionally keeps the scope beyond the response
 * boundary. Call before sending the response. A client abort after handoff
 * respects the skip. An observed request error overrides it, subject to
 * `autoDispose`. The application must release any retained scope.
 *
 * @param request - The current Fastify request.
 */
export function skipInferdiDispose(request: FastifyRequest): void {
  skippedRequests.add(request)
}

async function inferdiFastifyPlugin(
  fastify: FastifyInstance,
  options: BaseOptions
) {
  const root = options.container

  fastify.decorate('di', root as never)

  // Fastify drains the transport before onClose, but async onResponse and
  // initialization after disconnect can still be running. Never retain requests.
  const drain: {active: number, ready?: () => void} | undefined = options.disposeRootOnClose === true
    ? {active: 0}
    : undefined
  if (drain) {
    fastify.addHook('onClose', async () => {
      if (drain.active) await new Promise<void>(resolve => { drain.ready = resolve })
      try {
        await root.dispose()
      } catch (error) {
        // Avvio treats a falsy onClose rejection as success.
        throw error || new Error('InferDI Fastify root disposal failed', {cause: error})
      }
    })
  }

  if (options.scopePerRequest === false) return

  const disposeScope: DisposeScope<BaseScope> =
    options.disposeScope ?? ((scope) => scope.dispose())
  const autoDispose: AutoDispose | undefined = options.autoDispose
  const onDisposeError = options.onDisposeError
  // Literal false transfers ownership at exposure, before either disposal path.
  const useDefaultDisposePath =
    options.disposeScope === undefined &&
    typeof autoDispose !== 'function' &&
    options.onDisposeError === undefined

  const requestStates = new WeakMap<FastifyReply['raw'], RequestState>()

  function aborted(): Error {
    return new Error('InferDI Fastify request aborted before the request scope was exposed')
  }

  function createRequestState(reply: FastifyReply): RequestState {
    if (drain) drain.active++
    const state: RequestState = {
      reply,
      scope: null,
      responseEnded: false,
      routeFailed: false
    }
    requestStates.set(reply.raw, state)
    reply.raw.on('close', onResponseClose)
    return state
  }

  function forgetRequest(reply: FastifyReply): void {
    requestStates.delete(reply.raw)
    reply.raw.removeListener('close', onResponseClose)
    if (drain && --drain.active === 0) drain.ready?.()
  }

  // IncomingMessage can be complete when the client disconnects. Response
  // close still fires in that case, before Fastify can run onResponse.
  function onResponseClose(this: FastifyReply['raw']): void {
    const state = requestStates.get(this)
    /* v8 ignore start -- Native response events cannot reach this listener after it is removed with its state. */
    if (state === undefined) {
      return
    }
    /* v8 ignore stop */

    if (this.writableFinished) {
      // An earlier onResponse may still be running. Only a successful skip
      // already settles ownership without invoking any policy or disposer.
      if (state.scope !== null && !state.routeFailed && skippedRequests.has(state.reply.request)) {
        forgetRequest(state.reply)
      }
      return
    }

    state.responseEnded = true
    if (state.scope !== null) {
      // The response has closed. Cleanup already routes its errors to the sink.
      disposeExposedScope(state, state.reply.request, state.scope)
    }
  }

  fastify.decorateRequest('di', null)

  const createScope = options.createScope
  const setupScope = options.setupScope

  /*
   * The thrown error is always the original setup error; a disposal failure
   * goes to the sink (never aggregated into the thrown error), so error
   * handlers see the real cause
   */
  const disposeUnexposedScope = (
    state: RequestState,
    request: FastifyRequest,
    scope: BaseScope
  ): void | PromiseLike<void> => {
    /*
     * Expose `request.di` so setup-failure `disposeScope` /
     * `onDisposeError` see the same handle the success path exposes, then
     * clear it before the original setup error reaches Fastify's error
     * handlers — they must never observe a half-built or disposed scope
     */
    ;(request as DecoratedRequest<BaseScope>).di = scope
    const errors: unknown[] = []
    const disposing = disposeWithErrors(
      scope,
      request,
      state.reply,
      disposeScope,
      onDisposeError,
      errors
    )
    const finalize = () => {
      ;(request as DecoratedRequest<BaseScope>).di = null
      logRequestCleanupErrors(errors, request)
      forgetRequest(state.reply)
    }
    if (isPromiseLike(disposing)) {
      return disposing.then(finalize)
    }

    finalize()
  }

  const finishSetupFailure = (
    scope: BaseScope,
    state: RequestState,
    request: FastifyRequest,
    setupError: unknown,
    done: (error?: Error) => void
  ): void => {
    const disposing = disposeUnexposedScope(state, request, scope)
    if (isPromiseLike(disposing)) {
      disposing.then(() => {
        done(hookError(setupError))
      })
      return
    }

    done(hookError(setupError))
  }

  const finishEndedBeforeExposure = (
    scope: BaseScope,
    state: RequestState,
    request: FastifyRequest,
    done: (error?: Error) => void
  ): void => {
    const disposing = disposeUnexposedScope(state, request, scope)
    const error = state.reply.sent ? undefined : aborted()

    if (isPromiseLike(disposing)) {
      disposing.then(() => {
        done(error)
      })
      return
    }

    done(error)
  }

  const exposeAfterSetup = (
    scope: BaseScope,
    state: RequestState,
    request: FastifyRequest,
    done: (error?: Error) => void
  ): void => {
    if (state.responseEnded || state.reply.raw.destroyed) {
      finishEndedBeforeExposure(scope, state, request, done)
      return
    }
    ;(request as DecoratedRequest<BaseScope>).di = scope
    if (autoDispose === false) forgetRequest(state.reply)
    else state.scope = scope
    done()
  }

  const finishSetup = (
    scope: BaseScope,
    state: RequestState,
    request: FastifyRequest,
    done: (error?: Error) => void
  ): void => {
    if (setupScope === undefined || state.responseEnded || state.reply.raw.destroyed) {
      exposeAfterSetup(scope, state, request, done)
      return
    }

    let setupResult: MaybePromise<void>
    try {
      setupResult = setupScope(scope, request, state.reply)
    } catch (error) {
      finishSetupFailure(scope, state, request, error, done)
      return
    }

    if (isPromiseLike(setupResult)) {
      setupResult.then(
        () => exposeAfterSetup(scope, state, request, done),
        (error) => finishSetupFailure(scope, state, request, error, done)
      )
      return
    }

    exposeAfterSetup(scope, state, request, done)
  }

  /*
   * Stay synchronous when `createScope` / `setupScope` are synchronous: a
   * microtask is scheduled only when one of them actually returns a promise,
   * mirroring the disposal fast path
   */
  fastify.addHook('onRequest', (request, reply, done) => {
    // A preceding hook can resume after the only close event.
    if (reply.raw.destroyed) return done(aborted())
    const state = createRequestState(reply)
    let scope: BaseScope
    try {
      if (createScope === undefined) {
        scope = root.createScope()
      } else {
        const result = createScope(root, request, reply)
        if (isPromiseLike(result)) {
          result.then(
            value => finishSetup(value, state, request, done),
            error => {
              forgetRequest(reply)
              done(hookError(error))
            }
          )
          return
        }
        scope = result
      }
    } catch (error) {
      forgetRequest(reply)
      done(hookError(error))
      return
    }

    finishSetup(scope, state, request, done)
  })

  function disposeCustom(
    scope: BaseScope,
    request: FastifyRequest,
    reply: FastifyReply
  ): boolean | PromiseLike<boolean> {
    const errors: unknown[] = []
    function dispose(shouldDispose: boolean): boolean | PromiseLike<boolean> {
      if (!shouldDispose) return false
      const disposing = disposeWithErrors(
        scope,
        request,
        reply,
        disposeScope,
        onDisposeError,
        errors
      )
      if (isPromiseLike(disposing)) {
        return disposing.then(finish)
      }
      return finish()
    }

    function finish(): true {
      logRequestCleanupErrors(errors, request)
      return true
    }

    function policyFailed(error: unknown): boolean | PromiseLike<boolean> {
      const handling = handleDisposeError(error, request, reply, onDisposeError, errors)
      return isPromiseLike(handling) ? handling.then(() => dispose(true)) : dispose(true)
    }

    if (typeof autoDispose !== 'function') return dispose(true)
    let decision: MaybePromise<boolean>
    try {
      decision = autoDispose(request, reply)
      if (isPromiseLike(decision)) return decision.then(
        (value) => dispose(value !== false),
        policyFailed
      )
    } catch (error) {
      return policyFailed(error)
    }
    return dispose(decision !== false)
  }

  function disposeExposedScope(
    state: RequestState,
    request: FastifyRequest,
    scope: BaseScope,
    done?: () => void
  ): void {
    /*
     * Clear the double-dispose guard up front, but keep `request.di` pointing at
     * the scope so the cleanup hooks observe the same handle the request did.
     * Clear it after disposal, but preserve it under manual ownership.
     */
    state.scope = null

    if (skippedRequests.has(request) && !state.routeFailed) {
      // Manual ownership keeps the public request slot available.
      forgetRequest(state.reply)
      done?.()
      return
    }

    const finalize = (shouldDispose?: boolean | void) => {
      if (shouldDispose !== false) {
        ;(request as DecoratedRequest<BaseScope>).di = null
      }
      forgetRequest(state.reply)
      done?.()
    }

    let shouldDispose: boolean | void = undefined
    try {
      const cleanup = useDefaultDisposePath
        ? scope.dispose()
        : disposeCustom(scope, request, state.reply)

      if (isPromiseLike<boolean | void>(cleanup)) {
        void cleanup.then(finalize, (error) => {
          logRequestCleanupErrors([error], request)
          finalize()
        })
        return
      }
      shouldDispose = cleanup
    } catch (error) {
      logRequestCleanupErrors([error], request)
    }

    finalize(shouldDispose)
  }

  /*
   * A route/hook error marks the request failed so `onResponse`
   * disposes even when `skipInferdiDispose` was called. Fastify runs `onError`
   * before `onResponse`. The state is absent when the failure originated in the
   * `onRequest` scope hooks (which already deleted it); there is nothing to flag
   */
  fastify.addHook('onError', (_request, reply, _error, done) => {
    const state = requestStates.get(reply.raw)
    if (state !== undefined) {
      state.routeFailed = true
    }
    done()
  })

  fastify.addHook('onResponse', (request, reply, done) => {
    const state = requestStates.get(reply.raw)
    if (state === undefined) {
      done()
      return
    }

    const scope = state.scope
    if (scope === null) {
      // Setup may have sent a response while it still owns the scope.
      state.responseEnded = true
      done()
      return
    }

    disposeExposedScope(state, request, scope, done)
  })
}

const pluginMetadata = {name: '@inferdi/fastify', fastify: '5.x'}

/**
 * Fastify v5 plugin that wires an InferDI container into the request lifecycle.
 *
 * Decorates `app.di` with the root container. In the default scoped mode it
 * decorates `request.di` after setup in `onRequest`. Automatic cleanup uses
 * `onResponse` or native response close on an early disconnect. An earlier
 * shared or inherited `onResponse` failure can prevent cleanup and block
 * opt-in root shutdown. Handle those failures locally. Disposal errors go
 * to `onDisposeError` or `request.log.error`. With `scopePerRequest: false`
 * it installs no request/response hooks and exposes only `app.di`.
 * Wrapped with `fastify-plugin`, so the decorators are visible to the
 * surrounding encapsulation context.
 *
 * Publish your own concrete container types via module augmentation of
 * `FastifyRequest.di` / `FastifyInstance.di` — the plugin keeps its public
 * types structural and never declares them globally.
 *
 * @example
 * ```ts
 * import Fastify from 'fastify'
 * import { inferdiFastify, type InferdiScopeOf } from '@inferdi/fastify'
 *
 * declare module 'fastify' {
 *   interface FastifyInstance { di: typeof root }
 *   interface FastifyRequest { di: InferdiScopeOf<typeof root> }
 * }
 *
 * const app = Fastify()
 * app.register(inferdiFastify, { container: root })
 *
 * app.get('/me', async (req) => req.di.get('userService').current())
 * ```
 */
export const inferdiFastify = /* @__PURE__ */ fp(
  inferdiFastifyPlugin as FastifyPluginAsync<BaseOptions>,
  pluginMetadata
) as InferdiFastifyPlugin

// A required factory supplies the scope directly. Keep the zero-argument
// compatibility check for omitted and optional factories in the next overload.
export function createInferdiFastifyPlugin<
  Root extends InferdiRoot,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(options: FactoryCheck<Factory> & RequestOptions<Root, Scope> & {
  readonly createScope: CreateScope<Root, Scope>
}): FastifyPluginAsync

/** Builds a plugin with concrete scope types inferred from its options. */
export function createInferdiFastifyPlugin<
  Root extends InferdiRoot,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(options: FactoryCheck<Factory> & InferdiFastifyOptions<Root, Scope>): FastifyPluginAsync
export function createInferdiFastifyPlugin<
  Root extends InferdiRoot,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(options: FactoryCheck<Factory> & InferdiFastifyOptions<Root, Scope>): FastifyPluginAsync {
  return fp((async (app) => inferdiFastify<Root, Scope, Factory>(app, options)) satisfies FastifyPluginAsync, pluginMetadata)
}
