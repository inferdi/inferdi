/**
 * Elysia request-scope plugin for InferDI.
 *
 * Creates one InferDI scope per Elysia request, exposes it on the request
 * context, and disposes it through guarded success/error lifecycle hooks. The
 * package is lifecycle glue only: no decorators, reflection, route scanning, or
 * handler parameter injection.
 *
 * Cleanup is lifecycle-bound: the scope is disposed from `onAfterResponse`. If
 * the runtime never reaches that hook (a connection aborts before the response
 * is produced, or the process exits mid-request), `dispose()` is not called.
 * The per-request scope is tracked in a `WeakMap`, so the bookkeeping itself is
 * collected once the Elysia context is unreachable, but resources the scope holds
 * (connections, handles) are released only when `dispose()` actually runs.
 *
 * @example
 * ```ts
 * import { Elysia } from 'elysia'
 * import { inferdiElysia } from '@inferdi/elysia'
 *
 * const root = buildRootContainer()
 *
 * const app = new Elysia()
 *   .use(inferdiElysia({ container: root }))
 *   .get('/users/:id', ({ di, params }) =>
 *     di.get('users').profile(params.id),
 *   )
 * ```
 *
 * @module
 */

import { Elysia, type Context } from 'elysia'
import type {
  DefinitionBase,
  MetadataBase,
  RouteBase
} from 'elysia'

/**
 * A value of type `T` or a promise resolving to it. Used by the scope hooks so
 * they accept both synchronous and asynchronous implementations.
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
 * Structural contract for the root container handed to the plugin.
 *
 * @template Scope - The per-request scope type produced by `createScope()`.
 */
export interface InferdiRoot<Scope extends InferdiScope = InferdiScope> {
  /** Opens a fresh request scope. Called once per request in scoped mode. */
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

type KeyOption<Key extends string> = {
  /** Required when the default 'di' slot is unavailable. */
  readonly key?: CustomKey<Key>
} & ('di' extends CustomKey<Key> ? unknown : {readonly key: CustomKey<Key>})

// A single literal guarantees a property. A dynamic key only reserves possibilities.
type KeyChoices<Key extends string> = { [K in Key]: Record<K, never> }[Key]
type ScopeSlot<Scope, Key extends string> =
  [keyof KeyChoices<Key>] extends [never] ? Partial<Record<Key, Scope>>
    : {} extends KeyChoices<Key> ? Partial<Record<Key, Scope>>
      : Record<Key, Scope>

const reservedKeys = [
  'body', 'query', 'params', 'headers', 'cookie', 'server', 'redirect', 'set',
  'path', 'route', 'url', 'qi', 'request', 'store', 'status', 'response', 'responseValue',
  'contentType', 'phase', 'error', 'code', '__proto__', 'constructor', 'prototype'
] as const
const reservedKeySet = /* @__PURE__ */ new Set<string>(reservedKeys)
type CustomKey<Key extends string> = Key & (
  Extract<Key, (typeof reservedKeys)[number]> extends never ? unknown : never
)

/**
 * Elysia context fragment that exposes a concrete scope under a context key.
 *
 * @template Scope - The scope exposed on Elysia request context.
 * @template Key   - The Elysia context key. Defaults to `'di'`.
 */
export type InferdiElysiaContext<
  Scope extends InferdiScope,
  Key extends string = 'di',
> = ScopeSlot<Scope, Key>

/**
 * Elysia context fragment that exposes a root container under a context key.
 *
 * @template Root - The root container exposed in root-only mode.
 * @template Key  - The Elysia context key. Defaults to `'di'`.
 */
export type InferdiElysiaRootContext<
  Root extends InferdiRoot,
  Key extends string = 'di',
> = ScopeSlot<Root, Key>

/** Lifecycle phase that triggered request-scope cleanup. */
export type InferdiElysiaLifecyclePhase = 'setup' | 'error' | 'afterResponse'

type RequestContext = Omit<Context, 'body' | 'params' | 'query' | 'headers'> & {
  body: unknown
}

/** Raw request fields available during derive, before route validation. */
export type InferdiElysiaRequestContext = RequestContext & {
  params: Record<string, unknown> | undefined
  query: Record<string, unknown>
  headers: Record<string, unknown>
}

/**
 * Narrow cleanup context passed to `disposeScope`, `autoDispose`, and
 * `onDisposeError`. It intentionally exposes only stable fields shared by
 * Elysia success and error hooks.
 *
 * @template Scope - The request scope type.
 * @template Key   - The context key carrying the scope.
 */
export type InferdiElysiaLifecycleContext<
  Scope extends InferdiScope,
  Key extends string = 'di',
> = {
  readonly request: Request
  readonly phase: InferdiElysiaLifecyclePhase
  readonly error?: unknown
} & InferdiElysiaContext<Scope, Key>

/**
 * Context passed to `setupValidatedScope`. It runs through Elysia `resolve`,
 * after validation has completed, and includes the already-created request
 * scope under the configured context key.
 *
 * @template Scope - The request scope type.
 * @template Key   - The context key carrying the scope.
 */
export type InferdiElysiaValidatedContext<
  Scope extends InferdiScope,
  Key extends string = 'di',
> = Omit<RequestContext, 'cookie'> & {
  // Schemas can replace the whole field. AOT can skip unused parsers.
  params: unknown
  query: unknown
  headers: unknown
  cookie: Context['cookie'] | undefined
} & InferdiElysiaContext<Scope, Key>

/**
 * Context fragment accepted by {@link skipInferdiDispose}. Any Elysia context
 * object satisfies this contract.
 */
export type InferdiElysiaSkipContext = {
  readonly request: Request
  readonly set?: InferdiElysiaRequestContext['set']
}

type CreateScope<Root, Scope> = (
  root: Root,
  context: InferdiElysiaRequestContext
) => MaybePromise<Scope>

/**
 * Options for the default scoped mode: one request scope per request, exposed
 * on Elysia context and disposed after bounded request work.
 *
 * @template Root  - The root container type.
 * @template Key   - The context key.
 * @template Scope - The per-request scope type.
 */
export type ScopedOptions<
  Root extends InferdiRoot,
  Key extends string,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
> = RequestOptions<Root, Key, Scope> & (IsDefaultScope<Root, Scope> extends true ? unknown : {
  readonly createScope: CreateScope<Root, Scope>
})

type RequestOptions<
  Root extends InferdiRoot,
  Key extends string,
  Scope extends InferdiScope
> = {
  /** The root container. */
  readonly container: Root
  /** Scoped mode marker. Omit or set `true` to keep per-request scopes. */
  readonly scopePerRequest?: true
  /**
   * Overrides how a request scope is created. Defaults to
   * `root.createScope()`. May be async.
   */
  readonly createScope?: CreateScope<Root, Scope>
  /**
   * Optional hook to hydrate the freshly created scope before route handlers
   * can read it from Elysia context.
   */
  readonly setupScope?: (
    scope: Scope,
    context: InferdiElysiaRequestContext
  ) => MaybePromise<void>
  /**
   * Optional hook to hydrate the scope from validated request data. Runs after
   * Elysia validation and before route handlers.
   */
  readonly setupValidatedScope?: (
    scope: Scope,
    context: InferdiElysiaValidatedContext<Scope, Key>
  ) => MaybePromise<void>
  /** Overrides request-scope disposal. Defaults to `scope.dispose()`. */
  readonly disposeScope?: (
    scope: Scope,
    context: InferdiElysiaLifecycleContext<Scope, Key>
  ) => MaybePromise<void>
  /**
   * Controls whether the plugin disposes the request scope. Returning `false`
   * transfers disposal responsibility to application code.
   */
  readonly autoDispose?:
    | boolean
    | ((
        context: InferdiElysiaLifecycleContext<Scope, Key>
      ) => MaybePromise<boolean>)
  /**
   * Optional sink for cleanup failures. Returning normally marks the cleanup
   * error as handled; omitted failures are logged with `console.error`.
   */
  readonly onDisposeError?: (
    error: unknown,
    context: InferdiElysiaLifecycleContext<Scope, Key>
  ) => MaybePromise<void>
} & KeyOption<Key>

/**
 * Options for root-only mode (`scopePerRequest: false`): exposes the root
 * container through Elysia context and installs no request-scope hooks.
 *
 * @template Root - The root container type.
 * @template Key  - The context key.
 */
export type RootOnlyOptions<
  Root extends InferdiRoot,
  Key extends string,
> = {
  /** The root container. */
  readonly container: Root
  /** Root-only mode marker. */
  readonly scopePerRequest: false
  /** Forbidden in root-only mode. */
  readonly createScope?: ForbiddenFactory
  /** Forbidden in root-only mode. */
  readonly setupScope?: never
  /** Forbidden in root-only mode. */
  readonly setupValidatedScope?: never
  /** Forbidden in root-only mode. */
  readonly disposeScope?: never
  /** Forbidden in root-only mode. */
  readonly autoDispose?: never
  /** Forbidden in root-only mode. */
  readonly onDisposeError?: never
} & KeyOption<Key>

/**
 * Plugin options. A discriminated union on `scopePerRequest`:
 * - omitted / `true` -> {@link ScopedOptions}.
 * - `false` -> {@link RootOnlyOptions}.
 *
 * @template Root  - The root container type.
 * @template Key   - The context key.
 * @template Scope - The per-request scope type.
 */
export type InferdiElysiaOptions<
  Root extends InferdiRoot,
  Key extends string = 'di',
  Scope extends InferdiScope = InferdiScopeOf<Root>,
> =
  | ScopedOptions<Root, Key, Scope>
  | RootOnlyOptions<Root, Key>

/**
 * Elysia plugin type returned by scoped InferDI mode.
 *
 * @template Scope - The request scope exposed on Elysia context.
 * @template Key   - The context key carrying the request scope.
 */
export type InferdiElysiaScopedPlugin<
  Scope extends InferdiScope,
  Key extends string,
> = Elysia<
  '',
  {
    decorator: {}
    store: {}
    derive: {}
    resolve: {}
  },
  DefinitionBase,
  MetadataBase,
  RouteBase,
  {
    derive: InferdiElysiaContext<Scope, Key>
    resolve: {}
    schema: {}
    standaloneSchema: {}
    response: {}
  },
  {
    derive: {}
    resolve: {}
    schema: {}
    standaloneSchema: {}
    response: {}
  }
>

/**
 * Elysia plugin type returned by root-only InferDI mode.
 *
 * @template Root - The root container exposed on Elysia context.
 * @template Key  - The context key carrying the root container.
 */
export type InferdiElysiaRootPlugin<
  Root extends InferdiRoot,
  Key extends string,
> = Elysia<
  '',
  {
    decorator: InferdiElysiaRootContext<Root, Key>
    store: {}
    derive: {}
    resolve: {}
  },
  DefinitionBase,
  MetadataBase,
  RouteBase,
  {
    derive: {}
    resolve: {}
    schema: {}
    standaloneSchema: {}
    response: {}
  },
  {
    derive: {}
    resolve: {}
    schema: {}
    standaloneSchema: {}
    response: {}
  }
>

type BaseScope = InferdiScope
type BaseRoot = InferdiRoot<BaseScope>
type BaseOptions = InferdiElysiaOptions<BaseRoot, string, BaseScope>

/**
 * Per-request bookkeeping. One record is created in `derive` when the scope is
 * opened. A configured validated setup must finish before ownership can be
 * transferred. `hasError` distinguishes a thrown `undefined` from success.
 */
type RequestState = {
  readonly scope: BaseScope
  previousSlot?: SlotSnapshot
  setupComplete?: true
  hasError: boolean
  error?: unknown
}

type SlotSnapshot = { readonly value: unknown } | undefined

function readSlot(context: Record<string, unknown>, key: string): SlotSnapshot {
  return Object.hasOwn(context, key) ? {value: context[key]} : undefined
}

function restoreSlot(context: Record<string, unknown>, key: string, slot: SlotSnapshot): void {
  if (slot !== undefined) context[key] = slot.value
  else delete context[key]
}

/*
 * All plugin instances share the ownership marker for one Elysia invocation.
 * A request-only context remains supported for application-owned handoffs.
 */
type RequestIdentity = InferdiElysiaRequestContext['set']

const skippedRequests = new WeakSet<object>()
let pluginInstanceId = 0

function isPromiseLike<T>(value: T | PromiseLike<T>): value is PromiseLike<T> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  )
}

function lifecycleContext<
  Scope extends InferdiScope,
  Key extends string,
>(
  key: Key,
  scope: Scope,
  request: Request,
  phase: InferdiElysiaLifecyclePhase,
  error?: unknown
): InferdiElysiaLifecycleContext<Scope, Key> {
  const result = {
    request,
    phase,
    [key]: scope
  } as InferdiElysiaLifecycleContext<Scope, Key>

  if (error !== undefined) {
    ;(result as { error?: unknown }).error = error
  }

  return result
}

function handleDisposeError<
  Scope extends InferdiScope,
  Key extends string,
>(
  error: unknown,
  context: InferdiElysiaLifecycleContext<Scope, Key>,
  onDisposeError:
    | ((
        error: unknown,
        context: InferdiElysiaLifecycleContext<Scope, Key>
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
  Scope extends InferdiScope,
  Key extends string,
>(
  scope: Scope,
  context: InferdiElysiaLifecycleContext<Scope, Key>,
  disposeScope: (
    scope: Scope,
    context: InferdiElysiaLifecycleContext<Scope, Key>
  ) => MaybePromise<void>,
  onDisposeError:
    | ((
        error: unknown,
        context: InferdiElysiaLifecycleContext<Scope, Key>
      ) => MaybePromise<void>)
    | undefined,
  errors: unknown[]
): void | PromiseLike<void> {
  try {
    const disposing = disposeScope(scope, context)
    if (isPromiseLike(disposing)) {
      return disposing.then(
        undefined,
        (error) => handleDisposeError(error, context, onDisposeError, errors)
      )
    }
  } catch (error) {
    return handleDisposeError(error, context, onDisposeError, errors)
  }
}

function logUnhandledDisposeErrors<
  Scope extends InferdiScope,
  Key extends string,
>(
  errors: unknown[],
  context: InferdiElysiaLifecycleContext<Scope, Key>
): void {
  if (errors.length === 0) return

  const err = errors.length === 1
    ? errors[0]
    : new AggregateError(errors, 'InferDI Elysia request cleanup failed')

  try {
    console.error('Failed to dispose InferDI Elysia request scope', {
      err,
      phase: context.phase
    })
  } catch {
    // Response cleanup must not fail because the fallback logger failed
  }
}

async function disposeAfterSetupFailure<
  Scope extends InferdiScope,
  Key extends string,
>(
  scope: Scope,
  request: Request,
  setupError: unknown,
  key: Key,
  disposeScope: (
    scope: Scope,
    context: InferdiElysiaLifecycleContext<Scope, Key>
  ) => MaybePromise<void>,
  onDisposeError:
    | ((
        error: unknown,
        context: InferdiElysiaLifecycleContext<Scope, Key>
      ) => MaybePromise<void>)
    | undefined
): Promise<never> {
  /*
   * Surface only the original setup error; cleanup failures go to
   * `onDisposeError`, else are logged — never aggregated into the thrown error
   */
  const errors: unknown[] = []
  const disposeContext = lifecycleContext(
    key,
    scope,
    request,
    'setup',
    setupError
  )
  const disposing = disposeWithErrors(
    scope,
    disposeContext,
    disposeScope,
    onDisposeError,
    errors
  )

  await disposing

  logUnhandledDisposeErrors(errors, disposeContext)
  throw setupError
}

/**
 * Marks the current Elysia request as manually disposed by application code.
 *
 * The plugin disposes the request scope from `onAfterResponse`, which Elysia
 * runs once the response is produced — for a user-created streaming `Response`
 * or `ReadableStream`, that is after the headers and first chunk are sent, not
 * after the stream drains. Any route that keeps using scoped services past its
 * `return` (a `ReadableStream`, server-sent events, a WebSocket handoff, or
 * background work) MUST call this first and dispose the scope itself when that
 * work ends; otherwise the scope is torn down mid-stream. Calling it on a
 * normal request leaks the scope, since the plugin no longer owns disposal.
 *
 * The skip applies only to the successful `afterResponse` path: if the request
 * fails, the recorded error forces disposal regardless, so a half-finished
 * stream still releases its scope.
 *
 * A single call with the Elysia context covers every InferDI plugin handling
 * that invocation.
 *
 * @param context - The current Elysia context.
 */
export function skipInferdiDispose(
  context: InferdiElysiaSkipContext
): void {
  skippedRequests.add(context.set ?? context.request)
}

// A required factory supplies the scope directly. Keep the zero-argument
// compatibility check for omitted and optional factories in the next overload.
export function inferdiElysia<
  Root extends InferdiRoot,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(
  options: FactoryCheck<Factory> & RequestOptions<Root, 'di', Scope> & {
    readonly createScope: CreateScope<Root, Scope>
  }
): InferdiElysiaScopedPlugin<Scope, 'di'>

/**
 * Creates an Elysia plugin that opens one InferDI request scope per request and
 * exposes it as `di`.
 *
 * @template Root  - The root container type.
 * @template Scope - The request scope type.
 */
export function inferdiElysia<
  Root extends InferdiRoot,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(
  options: FactoryCheck<Factory> & ScopedOptions<Root, 'di', Scope>
): InferdiElysiaScopedPlugin<Scope, 'di'>

/**
 * Creates an Elysia plugin that opens one InferDI request scope per request and
 * exposes it under a custom context key.
 *
 * @template Root  - The root container type.
 * @template Key   - The Elysia context key.
 * @template Scope - The request scope type.
 */
export function inferdiElysia<
  Root extends InferdiRoot,
  const Key extends string,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(
  options: FactoryCheck<Factory> & ScopedOptions<Root, Key, Scope>
): InferdiElysiaScopedPlugin<Scope, Key>

/**
 * Creates a root-only Elysia plugin that exposes the root container as `di` and
 * installs no request-scope lifecycle hooks.
 *
 * @template Root - The root container type.
 */
export function inferdiElysia<
  Root extends InferdiRoot,
>(
  options: RootOnlyOptions<Root, 'di'>
): InferdiElysiaRootPlugin<Root, 'di'>

/**
 * Creates a root-only Elysia plugin that exposes the root container under a
 * custom context key and installs no request-scope lifecycle hooks.
 *
 * @template Root - The root container type.
 * @template Key  - The Elysia context key.
 */
export function inferdiElysia<
  Root extends InferdiRoot,
  const Key extends string,
>(
  options: RootOnlyOptions<Root, Key>
): InferdiElysiaRootPlugin<Root, Key>

export function inferdiElysia(options: unknown): unknown {
  const typedOptions = options as BaseOptions
  const root = typedOptions.container
  const key = typedOptions.key ?? 'di'
  if (reservedKeySet.has(key)) {
    throw new Error(`@inferdi/elysia: context key "${key}" is reserved. Choose a different key.`)
  }
  const scoped = typedOptions.scopePerRequest !== false
  const instanceId = ++pluginInstanceId
  const seed = {
    key,
    scopePerRequest: scoped,
    instanceId
  }

  if (!scoped) {
    const plugin = new Elysia({
      name: '@inferdi/elysia',
      seed
    })
    // The string overload treats an empty key as an object argument.
    return key === '' ? plugin.decorate({'': root}) : plugin.decorate(key, root)
  }

  // Elysia allocates a fresh response settings object even when handle()
  // receives the same Fetch Request more than once.
  const requestState = new WeakMap<RequestIdentity, RequestState>()
  const hasPreValidationHooks =
    typedOptions.createScope !== undefined || typedOptions.setupScope !== undefined
  const hasCustomDisposeScope = typedOptions.disposeScope !== undefined
  const hasDisposeErrorHandler = typedOptions.onDisposeError !== undefined
  /*
   * `autoDispose: true` is the default-disposal semantics, so it stays on the
   * synchronous default path alongside an omitted `autoDispose`, matching
   * Fastify/Hono. Only a `false` value, a predicate, a custom `disposeScope`, or
   * an `onDisposeError` sink require the `disposeOnce` path
   */
  const useDefaultDisposePath =
    !hasCustomDisposeScope &&
    (typedOptions.autoDispose === undefined ||
      typedOptions.autoDispose === true) &&
    !hasDisposeErrorHandler
  const createScope =
    typedOptions.createScope ??
    ((root: BaseRoot) => root.createScope())
  const setupScope = typedOptions.setupScope
  const setupValidatedScope = typedOptions.setupValidatedScope
  const disposeScope =
    typedOptions.disposeScope ??
    ((scope: BaseScope) => scope.dispose())
  const autoDispose = typedOptions.autoDispose
  const onDisposeError = typedOptions.onDisposeError

  function disposeDefaultOnce(
    request: Request,
    set: RequestIdentity
  ): void | PromiseLike<void> {
    const state = requestState.get(set)

    if (state === undefined) return

    const scope = state.scope
    const phase = state.hasError ? 'error' as const : 'afterResponse' as const
    const error = state.error
    requestState.delete(set)

    const handedOff = setupValidatedScope === undefined || state.setupComplete === true
    if (handedOff && phase === 'afterResponse' &&
        (skippedRequests.has(set) || skippedRequests.has(request))) return

    /*
     * Stay synchronous when dispose() is synchronous: no `async`, so a sync
     * teardown finishes in the same tick without scheduling a microtask. Only
     * an actually-async dispose returns a promise for Elysia to await
     */
    try {
      const disposing = scope.dispose()
      if (isPromiseLike(disposing)) {
        return disposing.then(undefined, (disposeError) => {
          logUnhandledDisposeErrors(
            [disposeError],
            lifecycleContext(key, scope, request, phase, error)
          )
        })
      }
    } catch (disposeError) {
      logUnhandledDisposeErrors(
        [disposeError],
        lifecycleContext(key, scope, request, phase, error)
      )
    }
  }

  async function disposeOnce(request: Request, set: RequestIdentity) {
    const state = requestState.get(set)

    if (state === undefined) return

    const scope = state.scope
    const phase = state.hasError ? 'error' as const : 'afterResponse' as const
    const error = state.error
    requestState.delete(set)

    const handedOff = setupValidatedScope === undefined || state.setupComplete === true
    if (handedOff && phase === 'afterResponse' &&
        (skippedRequests.has(set) || skippedRequests.has(request))) return

    const disposeContext = lifecycleContext(
      key,
      scope,
      request,
      phase,
      error
    )
    const errors: unknown[] = []
    let shouldDispose = !handedOff || autoDispose !== false

    if (handedOff && typeof autoDispose === 'function') {
      try {
        const autoDisposeResult = autoDispose(disposeContext)
        shouldDispose = isPromiseLike(autoDisposeResult)
          ? await autoDisposeResult !== false
          : autoDisposeResult !== false
      } catch (autoDisposeError) {
        shouldDispose = true
        const handling = handleDisposeError(
          autoDisposeError,
          disposeContext,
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
        disposeContext,
        disposeScope,
        onDisposeError,
        errors
      )
      if (isPromiseLike(disposing)) {
        await disposing
      }
    }

    /*
     * Elysia schedules `onAfterResponse` after the response has been produced;
     * cleanup failures must stay observable without corrupting the response
     */
    logUnhandledDisposeErrors(errors, disposeContext)
  }

  const plugin = new Elysia({
    name: '@inferdi/elysia',
    seed
  })

  const withScope = !hasPreValidationHooks && setupValidatedScope === undefined
    ? plugin.derive({ as: 'scoped' }, ({ set }) => {
        const scope = root.createScope()

        requestState.set(set, { scope, hasError: false })

        return {
          [key]: scope
        }
      })
    : !hasPreValidationHooks
    ? plugin.derive({ as: 'scoped' }, (context) => {
        const scope = root.createScope()
        // Inspect only the custom slot here. Escaping the full derive context
        // would make Sucrose enable parsing unrelated request fields.
        const slots: Record<string, unknown> = context
        const previousSlot = Object.hasOwn(slots, key) ? {value: slots[key]} : undefined
        requestState.set(context.set, {scope, hasError: false, previousSlot})
        return { [key]: scope }
      })
    : plugin.derive({ as: 'scoped' }, async (context) => {
        const scope = await createScope(root, context)

        try {
          if (setupScope !== undefined) {
            await setupScope(scope, context)
          }

          const state: RequestState = {scope, hasError: false}
          if (setupValidatedScope !== undefined) {
            state.previousSlot = readSlot(context, key)
          }
          requestState.set(context.set, state)
          return {
            [key]: scope
          }
        } catch (error) {
          await disposeAfterSetupFailure(
            scope,
            context.request,
            error,
            key,
            disposeScope,
            onDisposeError
          )
        }
      })

  let withValidatedScope = withScope as Elysia

  if (setupValidatedScope !== undefined) {
    const setupValidatedScopeHook = setupValidatedScope

    withValidatedScope = withValidatedScope.resolve(
      { as: 'scoped' },
      async (context) => {
        const state = requestState.get(context.set)

        /* v8 ignore start -- invariant: resolve runs only after derive opened
           the scope; unreachable unless Elysia changes hook ordering */
        if (state === undefined) {
          throw new Error(
            '@inferdi/elysia: request scope is unavailable in ' +
              'setupValidatedScope; the derive hook did not open a scope ' +
              'before resolve ran'
          )
        }
        /* v8 ignore stop */

        const slots: Record<string, unknown> = context
        const shadowed = slots[key] !== state.scope
        const visible = shadowed ? readSlot(slots, key) : undefined
        if (shadowed) slots[key] = state.scope

        try {
          await setupValidatedScopeHook(
            state.scope,
            context as InferdiElysiaValidatedContext<BaseScope, string>
          )
        } catch (error) {
          requestState.delete(context.set)
          try {
            await disposeAfterSetupFailure(
              state.scope, context.request, error, key, disposeScope, onDisposeError
            )
          } finally {
            // A sibling may have published a scope under the same key.
            restoreSlot(slots, key, shadowed ? visible : state.previousSlot)
          }
        }

        if (shadowed) restoreSlot(slots, key, visible)
        state.previousSlot = undefined
        state.setupComplete = true

        return {}
      }
    )
  }

  /*
   * The disposal hooks read only `request` and `set` (destructured), never the whole
   * context. Elysia's Sucrose statically analyzes every lifecycle handler and,
   * the moment a handler passes the full `context` to another function, marks
   * *all* of `body`/`query`/`cookie`/`headers` as needed — forcing Elysia to
   * parse them on every request in this plugin's scope. Touching only those fields
   * keeps that inference empty, so the adapter adds no request-time parsing for
   * routes that do not ask for it. `request` is not an inference-gated field
   */
  return withValidatedScope
    .onError({ as: 'scoped' }, ({ set, error }) => {
      const state = requestState.get(set)
      if (state !== undefined) {
        state.hasError = true
        state.error = error
      }
    })
    .onAfterResponse({ as: 'scoped' }, async ({ request, set }) =>
      useDefaultDisposePath
        ? disposeDefaultOnce(request, set)
        : disposeOnce(request, set)
    )
}
