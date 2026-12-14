/**
 * Koa v3 request-scope middleware for InferDI.
 *
 * Creates one InferDI scope per Koa request, exposes it through `ctx.state`,
 * and disposes it from the underlying Node response completion events. The
 * package is lifecycle glue only: no decorators, reflection, route scanning,
 * controller layer, or handler parameter injection.
 *
 * @example
 * ```ts
 * import Koa from 'koa'
 * import { inferdiKoa, type InferdiScopeOf } from '@inferdi/koa'
 *
 * const root = buildRootContainer()
 *
 * declare module 'koa' {
 *   interface DefaultState {
 *     di: InferdiScopeOf<typeof root>
 *   }
 * }
 *
 * const app = new Koa()
 * app.use(inferdiKoa({ container: root }))
 *
 * app.use(async (ctx) => {
 *   ctx.body = await ctx.state.di.get('users').profile('42')
 * })
 * ```
 *
 * @module
 */

// @ts-types="npm:@types/koa@^3.0.0"
import type {
  Context,
  DefaultContext,
  DefaultState,
  Middleware,
  ParameterizedContext
} from 'koa'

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

// A single literal guarantees a property. A dynamic key only reserves possibilities.
type KeyChoices<Key extends string> = { [K in Key]: Record<K, never> }[Key]
type ScopeSlot<Scope, Key extends string> =
  [keyof KeyChoices<Key>] extends [never] ? Partial<Record<Key, Scope>>
    : {} extends KeyChoices<Key> ? Partial<Record<Key, Scope>>
      : Record<Key, Scope>

/**
 * Koa state fragment that exposes a concrete scope under a state key.
 *
 * @template Scope - The scope exposed on `ctx.state`.
 * @template Key   - The Koa state key. Defaults to `'di'`.
 */
export type InferdiKoaState<
  Scope extends InferdiScope,
  Key extends string = 'di',
> = ScopeSlot<Scope, Key>

type ExposedState<State, Scope extends InferdiScope, Key extends string> =
  State extends unknown ? Omit<State, Key> & InferdiKoaState<Scope, Key> : never

/**
 * Koa context with a concrete InferDI request scope present on `ctx.state`.
 *
 * @template StateT  - Existing Koa state type.
 * @template ContextT - Existing Koa context extension type.
 * @template Scope   - The scope exposed on `ctx.state`.
 * @template Key     - The Koa state key. Defaults to `'di'`.
 */
export type InferdiKoaContext<
  StateT,
  ContextT,
  Scope extends InferdiScope,
  Key extends string = 'di',
> = ParameterizedContext<
  ExposedState<StateT, Scope, Key>,
  ContextT
>

type IncompatibleSlot<State, Scope extends InferdiScope, Key extends string> =
  State extends object ? {
    [K in Key & keyof State]: Scope extends State[K] ? never : K
  }[Key & keyof State] : never

type CheckSlot<State, Scope extends InferdiScope, Key extends string> =
  [IncompatibleSlot<State, Scope, Key>] extends [never] ? unknown : {
    readonly 'InferDI scope is incompatible with the existing Koa state key':
      IncompatibleSlot<State, Scope, Key>
  }

type CreateScope<Root, Scope, StateT, ContextT> = (
  root: Root,
  context: ParameterizedContext<StateT, ContextT>
) => MaybePromise<Scope>

/**
 * Options for {@link inferdiKoa}.
 *
 * @template Root    - The root container type.
 * @template StateT  - Existing Koa state available to setup hooks.
 * @template ContextT - Existing Koa context extensions available to hooks.
 * @template Key     - The `ctx.state` key.
 * @template Scope   - The per-request scope type.
 */
export type InferdiKoaOptions<
  Root extends InferdiRoot,
  StateT = DefaultState,
  ContextT = DefaultContext,
  Key extends string = 'di',
  Scope extends InferdiScope = InferdiScopeOf<Root>,
> = MiddlewareOptions<Root, StateT, ContextT, Key, Scope> &
  ('di' extends Key ? unknown : {readonly key: Key})

// The overloads provide the key constraint directly so Koa.use preserves literal inference.
type MiddlewareOptions<Root extends InferdiRoot, StateT, ContextT, Key extends string, Scope extends InferdiScope> =
  RequestOptions<Root, StateT, ContextT, Key, Scope> & (IsDefaultScope<Root, Scope> extends true ? unknown : {
    readonly createScope: CreateScope<Root, Scope, StateT, ContextT>
  })

type RequestOptions<Root extends InferdiRoot, StateT, ContextT, Key extends string, Scope extends InferdiScope> = {
  /** The root container. It is never disposed by this middleware. */
  readonly container: Root
  /** Required when the default 'di' slot is unavailable. */
  readonly key?: Key
  /**
   * Overrides how a request scope is created. Defaults to
   * `root.createScope()`. May be async.
   */
  readonly createScope?: CreateScope<Root, Scope, StateT, ContextT>
  /**
   * Optional hook to hydrate the freshly created scope before downstream
   * middleware can read it from `ctx.state`.
   */
  readonly setupScope?: (
    scope: Scope,
    context: InferdiKoaContext<StateT, ContextT, Scope, Key>
  ) => MaybePromise<void>
  /**
   * Overrides request-scope disposal. Defaults to `scope.dispose()`.
   */
  readonly disposeScope?: (
    scope: Scope,
    context: InferdiKoaContext<StateT, ContextT, Scope, Key>
  ) => MaybePromise<void>
  /**
   * Controls whether the middleware disposes the request scope after response
   * completion. Returning `false` transfers disposal responsibility to
   * application code.
   */
  readonly autoDispose?:
    | boolean
    | ((
        context: InferdiKoaContext<StateT, ContextT, Scope, Key>
      ) => MaybePromise<boolean>)
  /**
   * Optional sink for cleanup failures. Returning normally marks the cleanup
   * error as handled; omitted failures are emitted through `ctx.app`.
   */
  readonly onDisposeError?: (
    error: unknown,
    context: InferdiKoaContext<StateT, ContextT, Scope, Key>
  ) => MaybePromise<void>
}

type TypedContext<
  StateT,
  ContextT,
  Scope extends InferdiScope,
  Key extends string,
> = InferdiKoaContext<StateT, ContextT, Scope, Key>

const skippedContexts = new WeakSet<Context>()

function assertScopeSlot(key: string, value: unknown): void {
  if (value !== undefined && typeof (value as Partial<InferdiScope> | null)?.dispose !== 'function') {
    throw new Error(`@inferdi/koa: request scope key "${key}" is occupied by a value without dispose(). Choose a different key.`)
  }
}

function disposeDefaultScope(scope: InferdiScope): MaybePromise<void> {
  return scope.dispose()
}

function isPromiseLike<T>(value: T | PromiseLike<T>): value is PromiseLike<T> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  )
}

const pendingSlotWork = new WeakMap<object, Map<string, Promise<unknown>>>()

function inStateSlot<T>(
  context: Context,
  key: string,
  run: () => T | PromiseLike<T>
): T | Promise<T> {
  const slots = pendingSlotWork.get(context)
  const pending = slots?.get(key)
  const result = pending === undefined ? run() : pending.then(run, run)
  return isPromiseLike(result) ? trackSlotWork(context, key, result, slots) : result
}

function trackSlotWork<T>(
  context: Context,
  key: string,
  result: PromiseLike<T>,
  slots = pendingSlotWork.get(context)
): Promise<T> {
  const work = Promise.resolve(result)
  const active = slots ?? new Map<string, Promise<unknown>>()
  active.set(key, work)
  if (slots === undefined) pendingSlotWork.set(context, active)
  const release = () => {
    if (active.get(key) !== work) return
    active.delete(key)
    if (active.size === 0) pendingSlotWork.delete(context)
  }
  void work.then(release, release)
  return work
}

function restoreSlot<Key extends string>(
  state: Record<Key, unknown>,
  key: Key,
  hadSlot: boolean,
  previous: unknown
): void {
  if (hadSlot) state[key] = previous
  else Reflect.deleteProperty(state, key)
}

function cleanupError(errors: unknown[]): unknown {
  if (errors.length === 1) return errors[0]

  return new AggregateError(errors, 'InferDI Koa request cleanup failed')
}

function normalizeError(error: unknown): Error {
  if (
    Object.prototype.toString.call(error) === '[object Error]' ||
    error instanceof Error
  ) {
    return error as Error
  }

  return new Error(`non-error thrown: ${String(error)}`)
}

function emitAppError(error: unknown, context: Context): void {
  try {
    context.app.emit('error', normalizeError(error), context)
  } catch {
    // Response cleanup must not fail because application error reporting failed
  }
}

function emitUnhandledCleanupErrors(
  errors: unknown[],
  context: Context
): void {
  if (errors.length === 0) return

  emitAppError(cleanupError(errors), context)
}

function handleDisposeError<
  StateT,
  ContextT,
  Scope extends InferdiScope,
  Key extends string,
>(
  error: unknown,
  context: TypedContext<StateT, ContextT, Scope, Key>,
  onDisposeError:
    | ((
        error: unknown,
        context: TypedContext<StateT, ContextT, Scope, Key>
      ) => MaybePromise<void>)
    | undefined,
  errors: unknown[]
): void | PromiseLike<void> {
  if (onDisposeError === undefined) {
    errors.push(error)
    return
  }

  try {
    const handling = onDisposeError(error, context)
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

function disposeWithErrors<
  StateT,
  ContextT,
  Scope extends InferdiScope,
  Key extends string,
>(
  scope: Scope,
  context: TypedContext<StateT, ContextT, Scope, Key>,
  disposeScope: (
    scope: Scope,
    context: TypedContext<StateT, ContextT, Scope, Key>
  ) => MaybePromise<void>,
  onDisposeError:
    | ((
        error: unknown,
        context: TypedContext<StateT, ContextT, Scope, Key>
      ) => MaybePromise<void>)
    | undefined,
  errors: unknown[]
): void | PromiseLike<void> {
  try {
    const disposing = disposeScope(scope, context)
    if (isPromiseLike(disposing)) {
      return disposing.then(
        undefined,
        (error) => handleDisposeError(
          error,
          context,
          onDisposeError,
          errors
        )
      )
    }
  } catch (error) {
    return handleDisposeError(error, context, onDisposeError, errors)
  }
}

async function disposeAfterSetupFailure<
  StateT,
  ContextT,
  Scope extends InferdiScope,
  Key extends string,
>(
  scope: Scope,
  context: TypedContext<StateT, ContextT, Scope, Key>,
  setupError: unknown,
  disposeScope: (
    scope: Scope,
    context: TypedContext<StateT, ContextT, Scope, Key>
  ) => MaybePromise<void>,
  onDisposeError:
    | ((
        error: unknown,
        context: TypedContext<StateT, ContextT, Scope, Key>
      ) => MaybePromise<void>)
    | undefined,
  clearScope: (() => void) | undefined
): Promise<never> {
  /*
   * Surface only the original setup error. Cleanup failures during
   * teardown go to `onDisposeError`, else are emitted through the app sink —
   * never aggregated into the thrown error
   */
  const errors: unknown[] = []
  const disposing = disposeWithErrors(
    scope,
    context,
    disposeScope,
    onDisposeError,
    errors
  )

  try {
    await disposing
  } finally {
    clearScope?.()
  }
  emitUnhandledCleanupErrors(errors, context)
  throw setupError
}

/**
 * Marks the current Koa request scope as manually owned by application code.
 *
 * Koa stream responses normally do not need this: the middleware waits for the
 * underlying Node response `finish` / `close` events. Use this only when a
 * route intentionally keeps the scope beyond the HTTP response boundary, such
 * as background work that will dispose the scope later.
 * One call applies to every InferDI middleware instance on the request.
 *
 * @param context - The current Koa context.
 */
export function skipInferdiDispose(context: Context): void {
  skippedContexts.add(context)
}

// A required factory supplies the scope directly. Keep the zero-argument
// compatibility check for omitted and optional factories in the next overload.
export function inferdiKoa<
  Root extends InferdiRoot,
  StateT = DefaultState,
  ContextT = DefaultContext,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(
  options: FactoryCheck<Factory> & RequestOptions<Root, StateT, ContextT, 'di', Scope> & {
    readonly createScope: CreateScope<Root, Scope, StateT, ContextT>
  } & CheckSlot<StateT, Scope, 'di'>
): Middleware<StateT & InferdiKoaState<Scope, 'di'>, ContextT>

/**
 * Creates Koa middleware that opens one InferDI request scope per request and
 * exposes it as `ctx.state.di`.
 *
 * @template Root    - The root container type.
 * @template StateT  - Existing Koa state visible in setup hooks.
 * @template ContextT - Existing Koa context extensions visible in hooks.
 * @template Scope   - The request scope type.
 */
export function inferdiKoa<
  Root extends InferdiRoot,
  StateT = DefaultState,
  ContextT = DefaultContext,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(
  options: FactoryCheck<Factory> & MiddlewareOptions<Root, StateT, ContextT, 'di', Scope> & CheckSlot<StateT, Scope, 'di'>
): Middleware<StateT & InferdiKoaState<Scope, 'di'>, ContextT>

/**
 * Creates Koa middleware that opens one InferDI request scope per request and
 * exposes it under a custom `ctx.state` key.
 *
 * @template Root    - The root container type.
 * @template StateT  - Existing Koa state visible in setup hooks.
 * @template ContextT - Existing Koa context extensions visible in hooks.
 * @template Key     - The Koa state key.
 * @template Scope   - The request scope type.
 */
export function inferdiKoa<
  Root extends InferdiRoot,
  StateT = DefaultState,
  ContextT = DefaultContext,
  /*
   * `const Key` makes an inferred custom key behave like a literal here. Without
   * it, `StateT & InferdiKoaState<Scope, Key>` does not survive Koa's `.use()`
   * state inference for a non-default key, collapsing `ctx.state[key]` to `any`
   */
  const Key extends string = string,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(
  options: FactoryCheck<Factory> & MiddlewareOptions<Root, StateT, ContextT, Key, Scope> & {
    readonly key: Key
  } & CheckSlot<StateT, Scope, Key>
): Middleware<StateT & InferdiKoaState<Scope, Key>, ContextT>

// Named options can omit the key when the default is one of the alternatives.
export function inferdiKoa<
  Root extends InferdiRoot,
  StateT = DefaultState,
  ContextT = DefaultContext,
  const Key extends string = string,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(
  options: FactoryCheck<Factory> & InferdiKoaOptions<Root, StateT, ContextT, Key, Scope> & CheckSlot<StateT, Scope, Key>
): Middleware<StateT & InferdiKoaState<Scope, Key>, ContextT>

export function inferdiKoa<
  Root extends InferdiRoot,
  StateT = DefaultState,
  ContextT = DefaultContext,
  Key extends string = string,
  Scope extends InferdiScope = InferdiScopeOf<Root>
>(
  options: MiddlewareOptions<Root, StateT, ContextT, Key, Scope>
): Middleware<StateT & InferdiKoaState<Scope, Key>, ContextT> {
  const root = options.container
  const key = (options.key ?? 'di') as Key
  const createScope = options.createScope
  const setupScope = options.setupScope
  const disposeScope = options.disposeScope ?? disposeDefaultScope
  const autoDispose = options.autoDispose
  const onDisposeError = options.onDisposeError

  return async function inferdiKoaMiddleware(context, next) {
    const upstreamContext = context as ParameterizedContext<StateT, ContextT>
    const typedContext = context as TypedContext<
      StateT,
      ContextT,
      Scope,
      Key
    >
    assertScopeSlot(key, (upstreamContext.state as Record<Key, unknown>)[key])

    /*
     * No-hook fast path: the default scope factory is synchronous, so skip the
     * wrapper indirection and the `isPromiseLike` probe a custom factory needs
     */
    let scope: Scope
    if (createScope === undefined) {
      scope = root.createScope() as Scope
    } else {
      const scopeResult = createScope(root, upstreamContext)
      scope = isPromiseLike(scopeResult) ? await scopeResult : scopeResult
    }
    let clearScope: (() => void) | undefined
    // An enclosing terminal hook may fire during an asynchronous setup. Keep
    // the slot until setup or its failure cleanup has settled.
    function expose(): void | PromiseLike<void> {
      try {
        const state = typedContext.state as Record<Key, unknown>
        const hadSlot = Object.hasOwn(state, key)
        const previous = state[key]
        // A custom factory can replace state or change the slot before exposure.
        assertScopeSlot(key, previous)
        state[key] = scope
        clearScope = () => restoreSlot(state, key, hadSlot, previous)

        const result = setupScope?.(scope, typedContext)
        if (isPromiseLike(result)) return result.then(undefined, (error) =>
          disposeAfterSetupFailure(scope, typedContext, error, disposeScope, onDisposeError, clearScope)
        )
      } catch (error) {
        return disposeAfterSetupFailure(scope, typedContext, error, disposeScope, onDisposeError, clearScope)
      }
    }
    const setup = setupScope === undefined && pendingSlotWork.get(context)?.get(key) === undefined
      ? expose()
      : inStateSlot<void>(context, key, expose)
    if (isPromiseLike(setup)) await setup

    if (autoDispose === false && !context.res.destroyed && !context.res.writableFinished) {
      await next()
      return
    }

    let disposed = false
    /*
     * Set when downstream throws so the completion cleanup disposes
     * even if `skipInferdiDispose` was called — skip suppresses only successful
     * cleanup. `autoDispose` is still honored (an explicit `false` keeps the
     * app's ownership even on error, matching the other adapters)
     */
    let routeFailed = false
    const response = context.res

    const cleanupWithPolicy = (force: boolean): void | PromiseLike<void> => {
      const errors: unknown[] = []
      function finish() {
        emitUnhandledCleanupErrors(errors, context)
      }

      function dispose(allowed: boolean): void | PromiseLike<void> {
        if (allowed === false) return
        const result = disposeWithErrors(scope, typedContext, disposeScope, onDisposeError, errors)
        if (isPromiseLike(result)) return result.then(finish)
        finish()
      }

      function failed(error: unknown): void | PromiseLike<void> {
        const result = handleDisposeError<StateT, ContextT, Scope, Key>(error, typedContext, onDisposeError, errors)
        return isPromiseLike(result) ? result.then(() => dispose(true)) : dispose(true)
      }

      if (force || typeof autoDispose !== 'function') return dispose(true)
      let decision: MaybePromise<boolean>
      try {
        decision = autoDispose(typedContext)
        if (isPromiseLike(decision)) return decision.then(dispose, failed)
      } catch (error) {
        return failed(error)
      }
      return dispose(decision)
    }

    const runCleanup = (force: boolean): void | PromiseLike<void> => {
      if (disposed) return
      disposed = true

      // Keep the flag available to any other InferDI middleware on this request.
      if (!force && !routeFailed && skippedContexts.has(context)) return

      if (!force && autoDispose === false) return
      if (disposeScope === disposeDefaultScope &&
          typeof autoDispose !== 'function' && onDisposeError === undefined) {
        return cleanup(force)
      }

      const state = typedContext.state as Record<Key, unknown>
      const active = pendingSlotWork.get(context)
      if (state[key] === scope && active?.get(key) === undefined) {
        const result = cleanup(force)
        return isPromiseLike(result) ? trackSlotWork(context, key, result, active) : result
      }

      return inStateSlot(context, key, () => {
        // Preserve the published value after a shadowed scope finishes cleanup.
        const state = typedContext.state as Record<Key, unknown>
        const visible = state[key]
        if (visible === scope) return cleanup(force)
        const hadSlot = Object.hasOwn(state, key)
        state[key] = scope
        const restoreVisible = () => restoreSlot(state, key, hadSlot, visible)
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
        const disposing = disposeScope(scope, typedContext)
        if (isPromiseLike(disposing)) {
          return disposing.then(undefined, (error) => emitAppError(error, context))
        }
      } catch (error) {
        emitAppError(error, context)
      }
    }

    // An async setup hook can finish the raw response before we attach.
    if (response.writableFinished) {
      const disposing = runCleanup(false)
      if (isPromiseLike(disposing)) await disposing
      return
    }

    /*
     * One shared completion handler, attached with `on` rather than `once`: it
     * removes both listeners on the first event, so each request avoids the two
     * per-listener `once` wrapper allocations, while `runCleanup`'s `disposed`
     * flag keeps it idempotent. `finish` = response written; `close` =
     * connection closed before completion
     */
    const onComplete = () => {
      response.removeListener('finish', onComplete)
      response.removeListener('close', onComplete)
      const disposing = runCleanup(false)
      if (isPromiseLike(disposing)) disposing.then(
        undefined,
        /* v8 ignore next -- runCleanup handles user failures */
        (error) => emitAppError(error, context)
      )
    }

    try {
      response.on('finish', onComplete)
      response.on('close', onComplete)
    } catch (error) {
      response.removeListener('finish', onComplete)
      response.removeListener('close', onComplete)
      await disposeAfterSetupFailure(
        scope,
        typedContext,
        error,
        disposeScope,
        onDisposeError,
        clearScope
      )
    }

    /*
     * An async `createScope` / `setupScope` can yield the event loop long enough
     * for the client to disconnect. If `close` already fired during that await,
     * the listeners above missed it; `destroyed` is true iff that already
     * happened, so dispose now instead of leaking the scope
     */
    if (response.writableFinished || response.destroyed) {
      response.removeListener('finish', onComplete)
      response.removeListener('close', onComplete)
      try {
        await runCleanup(!response.writableFinished)
      } catch (error) {
        /* v8 ignore start -- runCleanup sinks its own errors; final bug guard */
        emitAppError(error, context)
        /* v8 ignore stop */
      }
      return
    }

    try {
      await next()
    } catch (error) {
      routeFailed = true
      throw error
    }
  }
}
