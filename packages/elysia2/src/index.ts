/**
 * InferDI plugin for Elysia 2. Exposes a request scope at `ctx.di.scope`
 * by default and releases it through Elysia's deferred cleanup. Root-only
 * mode exposes the application container through the same binding.
 *
 * @module
 */

import {Elysia, type Context, type DefaultEphemeral, type DefaultMetadata, type DefaultSingleton} from 'elysia'

/**
 * A value available immediately or through a Promise.
 *
 * @template T - The resolved value type.
 */
export type MaybePromise<T> = T | Promise<T>

/** Structural contract for a disposable request scope. */
export interface InferdiScope {
  /**
   * Releases resources owned by the scope.
   *
   * @returns A Promise when disposal completes asynchronously.
   */
  dispose(): MaybePromise<void>
}

/**
 * Structural contract for a root container supplied to the plugin.
 *
 * @template Scope - The scope created for each request in scoped mode.
 */
export interface InferdiRoot<Scope extends InferdiScope = InferdiScope> {
  /**
   * Opens a fresh request scope.
   *
   * @returns The new scope.
   */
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
 * @template Root - The container that creates the scope.
 */
export type InferdiScopeOf<Root extends InferdiRoot> =
  ScopeResult<Root['createScope']> extends infer S ? S extends InferdiScope ? S : InferdiScope : never

/**
 * Context binding that holds the exact request scope or root container.
 *
 * @template Container - The exposed container type.
 */
export interface InferdiElysiaBinding<Container> {
  /** The container exposed by this binding. */
  readonly scope: Container
}

// Elysia clones plain decorator objects, including plain structural roots nested inside them.
class Binding<Container> implements InferdiElysiaBinding<Container> {
  constructor(readonly scope: Container) {}
}

// Elysia merges derive/decorator indexes into its own request context fields.
type FiniteKey<Key extends string> = Key extends string
  ? {} extends Record<Key, never> ? never : Key
  : never

type KeyChoices<Key extends string> = {[K in Key]: Record<K, never>}[Key]

/**
 * Elysia context fields contributed by an InferDI binding.
 *
 * @template Container - The exposed container type.
 * @template Key - The binding key, defaulting to `'di'`. Finite unions expose optional fields.
 */
export type InferdiElysiaContext<Container, Key extends string = 'di'> =
  [Key] extends [FiniteKey<Key>]
    ? [keyof KeyChoices<Key>] extends [never] ? Partial<Record<Key, InferdiElysiaBinding<Container>>>
      : Record<Key, InferdiElysiaBinding<Container>>
    : {}

const reservedKeys = [
  'request', 'set', 'store', 'server', 'path', 'route', 'rid', 'qi', 'trace',
  'redirect', 'status', 'problem', 'defer', 'body', 'query', 'headers',
  'params', 'cookie', 'contentType', 'responseValue', 'error', 'code', 'phase', '_arf',
  '__proto__', 'constructor', 'prototype'
] as const
const reserved = /* @__PURE__ */ new Set<string>(reservedKeys)
type CustomKey<Key extends string> = [Key] extends [FiniteKey<Key>]
  ? Extract<Key, (typeof reservedKeys)[number] | `~${string}`> extends never ? Key : never
  : never
type KeyOption<Key extends string> = 'di' extends CustomKey<Key>
  ? {readonly key?: CustomKey<Key>}
  : {readonly key: CustomKey<Key>}

/** Elysia context provided to scope creation and setup hooks after input validation. */
export type InferdiElysiaRequestContext =
  Omit<Context, 'body' | 'params' | 'query' | 'headers' | 'defer'> & {
    body: unknown
    params: unknown
    query: unknown
    headers: unknown
    defer(callback: (context: InferdiElysiaRequestContext & {responseValue: unknown}) => unknown): MaybePromise<void>
  }

/** Phase associated with scope cleanup. */
export type InferdiElysiaLifecyclePhase = 'setup' | 'error' | 'afterResponse'

/**
 * Context passed to cleanup hooks with the plugin instance's scope binding.
 *
 * @template Scope - The scope being cleaned up.
 * @template Key - The context key for the binding.
 */
export type InferdiElysiaLifecycleContext<Scope extends InferdiScope, Key extends string = 'di'> = {
  /** The request associated with cleanup. */
  readonly request: Request
  /** The lifecycle phase that triggered cleanup. */
  readonly phase: InferdiElysiaLifecyclePhase
  /** The original failure when one was observed. */
  readonly error?: unknown
} & InferdiElysiaContext<Scope, Key>

/** Invocation context required to transfer disposal ownership. */
export type InferdiElysiaSkipContext = Pick<InferdiElysiaRequestContext, 'set'>

type CreateScope<Root, Scope> = (root: Root, context: InferdiElysiaRequestContext) => MaybePromise<Scope>

type ScopedCallbacks<Scope extends InferdiScope, Key extends string> = {
  /** Prepares the scope before its binding is exposed. */
  readonly setupScope?: (scope: Scope, context: InferdiElysiaRequestContext) => MaybePromise<void>
  /** Controls automatic disposal after handoff. Defaults to true. */
  readonly autoDispose?: boolean | ((context: InferdiElysiaLifecycleContext<Scope, Key>) => MaybePromise<boolean>)
  /** Replaces the default call to the scope's `dispose()` method. */
  readonly disposeScope?: (scope: Scope, context: InferdiElysiaLifecycleContext<Scope, Key>) => MaybePromise<void>
  /** Receives failures from the disposal policy or disposer. */
  readonly onDisposeError?: (error: unknown, context: InferdiElysiaLifecycleContext<Scope, Key>) => MaybePromise<void>
}

/**
 * Options for creating and exposing one scope per request.
 *
 * @template Root - The application container.
 * @template Key - The binding key, defaulting to `'di'`.
 * @template Scope - The scope type produced for each request.
 */
export type ScopedOptions<
  Root extends InferdiRoot,
  Key extends string = 'di',
  Scope extends InferdiScope = InferdiScopeOf<Root>
> = RequestOptions<Root, Key, Scope> & (IsDefaultScope<Root, Scope> extends true ? unknown : {readonly createScope: CreateScope<Root, Scope>})

type RequestOptions<
  Root extends InferdiRoot,
  Key extends string,
  Scope extends InferdiScope
> = {
  /** The root used to create request scopes. */
  readonly container: Root
  /** Enables request-scope mode, which is the default. */
  readonly scopePerRequest?: true
  /** Creates a request scope in place of calling `container.createScope()`. */
  readonly createScope?: CreateScope<Root, Scope>
} & KeyOption<Key> & ScopedCallbacks<NoInfer<Scope>, NoInfer<Key>>

/**
 * Options for exposing the application container as a decorator.
 *
 * @template Root - The application container.
 * @template Key - The binding key, defaulting to `'di'`.
 */
export type RootOnlyOptions<Root extends InferdiRoot, Key extends string = 'di'> = {
  /** The application-owned container exposed on the context. */
  readonly container: Root
  /** Selects root-only mode. */
  readonly scopePerRequest: false
  readonly createScope?: ForbiddenFactory
  readonly setupScope?: never
  readonly disposeScope?: never
  readonly autoDispose?: never
  readonly onDisposeError?: never
} & KeyOption<Key>

/**
 * Configuration accepted by the InferDI Elysia 2 plugin.
 *
 * @template Root - The application container.
 * @template Key - The binding key, defaulting to `'di'`.
 * @template Scope - The scope type exposed in request-scope mode.
 */
export type InferdiElysiaOptions<
  Root extends InferdiRoot,
  Key extends string = 'di',
  Scope extends InferdiScope = InferdiScopeOf<Root>
> = ScopedOptions<Root, Key, Scope> | RootOnlyOptions<Root, Key>

/**
 * Elysia plugin that derives a request-scope binding.
 *
 * @template Scope - The scope exposed on each request.
 * @template Key - The binding key, defaulting to `'di'`.
 */
export type InferdiElysiaScopedPlugin<Scope extends InferdiScope, Key extends string = 'di'> = Elysia<
  '', 'local', DefaultSingleton, {typebox: {}, error: []}, DefaultMetadata, {},
  Omit<DefaultEphemeral, 'derive'> & {derive: InferdiElysiaContext<Scope, Key>}
>

/**
 * Elysia plugin that decorates the context with a root container binding.
 *
 * @template Root - The application container exposed on the context.
 * @template Key - The binding key, defaulting to `'di'`.
 */
export type InferdiElysiaRootPlugin<Root extends InferdiRoot, Key extends string = 'di'> = Elysia<
  '', 'local', Omit<DefaultSingleton, 'decorator'> & {decorator: InferdiElysiaContext<Root, Key>}
>

type Invocation = InferdiElysiaSkipContext['set']
type CleanupContext = InferdiElysiaLifecycleContext<InferdiScope, string>
type Failure = {readonly error: unknown}
const skipped = new WeakSet<Invocation>()
const routeFailures = new WeakMap<Invocation, Failure>()
let instanceId = 0

/**
 * Transfers successful-path disposal for the current Elysia invocation to the caller.
 *
 * @param context - The Elysia context containing the current invocation's `set`.
 */
export function skipInferdiDispose({set}: InferdiElysiaSkipContext): void {
  skipped.add(set)
}

function isPromise<T>(value: MaybePromise<T>): value is Promise<T> {
  return typeof (value as Promise<T> | undefined)?.then === 'function'
}

function logFailure(error: unknown, phase: InferdiElysiaLifecyclePhase): void {
  try {
    console.error('Failed to dispose InferDI Elysia 2 request scope', {err: error, phase})
  } catch {
    // Cleanup must survive a failing sink.
  }
}

function reportFailures(errors: unknown[], phase: InferdiElysiaLifecyclePhase): void {
  if (errors.length > 0) {
    logFailure(errors.length === 1 ? errors[0] : new AggregateError(errors, 'InferDI Elysia 2 cleanup failed'), phase)
  }
}

function defaultCleanup(scope: InferdiScope, phase: InferdiElysiaLifecyclePhase): MaybePromise<void> {
  try {
    const result = scope.dispose()
    if (isPromise(result)) return result.then(undefined, error => logFailure(error, phase))
  } catch (error) {
    logFailure(error, phase)
  }
}

function lifecycleContext(
  key: string, slot: Binding<InferdiScope>, request: Request, phase: InferdiElysiaLifecyclePhase, failure?: Failure
): CleanupContext {
  return {
    request,
    phase,
    [key]: slot,
    ...(failure && {error: failure.error})
  }
}

// A required factory supplies the scope directly. Keep the zero-argument
// compatibility check for omitted and optional factories in the next overload.
export function inferdiElysia<
  Root extends InferdiRoot, Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(options: FactoryCheck<Factory> & RequestOptions<Root, 'di', Scope> & {readonly createScope: CreateScope<Root, Scope>}): InferdiElysiaScopedPlugin<Scope>

/**
 * Installs request-scope lifecycle hooks under the default binding key.
 *
 * @param options - The root container and optional scope lifecycle hooks.
 * @returns An Elysia plugin exposing the request scope at `ctx.di.scope`.
 */
export function inferdiElysia<
  Root extends InferdiRoot, Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(options: FactoryCheck<Factory> & ScopedOptions<Root, 'di', Scope>): InferdiElysiaScopedPlugin<Scope>

/**
 * Installs request-scope lifecycle hooks under a custom binding key.
 *
 * @param options - The root container, context key, and optional scope lifecycle hooks.
 * @returns An Elysia plugin exposing the request scope at `ctx[key].scope`.
 */
export function inferdiElysia<
  Root extends InferdiRoot, const Key extends string, Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(options: FactoryCheck<Factory> & ScopedOptions<Root, Key, Scope> & {readonly key?: Key}): InferdiElysiaScopedPlugin<Scope, Key>

/**
 * Exposes the root container under the default binding key.
 *
 * @param options - The root container and the root-only mode flag.
 * @returns An Elysia plugin exposing the root at `ctx.di.scope`.
 */
export function inferdiElysia<Root extends InferdiRoot>(
  options: RootOnlyOptions<Root>
): InferdiElysiaRootPlugin<Root>

/**
 * Exposes the root container under a custom binding key.
 *
 * @param options - The root container, context key, and the root-only mode flag.
 * @returns An Elysia plugin exposing the root at `ctx[key].scope`.
 */
export function inferdiElysia<Root extends InferdiRoot, const Key extends string>(
  options: RootOnlyOptions<Root, Key> & {readonly key?: Key}
): InferdiElysiaRootPlugin<Root, Key>

/**
 * Creates an Elysia 2 plugin for request scopes or root-only access.
 *
 * @param options - The container, binding key, and lifecycle options.
 * @returns The configured Elysia plugin.
 */
export function inferdiElysia(options: unknown): unknown {
  const config = options as Omit<InferdiElysiaOptions<InferdiRoot, string>, 'key'> & {readonly key?: string}
  const {container, key = 'di'} = config
  if (reserved.has(key) || key.startsWith('~')) {
    throw new Error(`@inferdi/elysia2: context key "${key}" is reserved. Choose a different key.`)
  }
  const plugin = new Elysia({name: '@inferdi/elysia2', seed: ++instanceId})
  if (config.scopePerRequest === false) {
    const binding = new Binding(container)
    // The string overload treats an empty key as an object argument.
    return key === '' ? plugin.decorate({'': binding}) : plugin.decorate(key, binding)
  }

  const {createScope, setupScope, autoDispose, disposeScope, onDisposeError} = config
  const defaultDisposal = disposeScope === undefined && onDisposeError === undefined
    && typeof autoDispose !== 'function'
  const customSetup = createScope !== undefined || setupScope !== undefined
  const pending = customSetup ? new WeakSet<Invocation>() : undefined

  function cleanup(
    slot: Binding<InferdiScope>, request: Request, set: Invocation, forced?: Failure
  ): MaybePromise<void> {
    const failure = forced ?? routeFailures.get(set)
    const phase = forced ? 'setup' : failure ? 'error' : 'afterResponse'
    if (!forced && (autoDispose === false || (!failure && skipped.has(set)))) return
    if (defaultDisposal) return defaultCleanup(slot.scope, phase)

    const context = lifecycleContext(key, slot, request, phase, failure)
    const unhandled: unknown[] = []

    function report(error: unknown): MaybePromise<void> {
      if (onDisposeError === undefined) {
        unhandled.push(error)
        return
      }
      const handlerFailed = (handlerError: unknown) => {
        unhandled.push(error, handlerError)
      }
      try {
        const result = onDisposeError(error, context)
        if (isPromise(result)) return result.then(undefined, handlerFailed)
      } catch (handlerError) {
        handlerFailed(handlerError)
      }
    }

    function dispose(): MaybePromise<void> {
      try {
        const result = disposeScope ? disposeScope(slot.scope, context) : slot.scope.dispose()
        if (isPromise(result)) return result.then(undefined, report)
      } catch (error) {
        return report(error)
      }
    }

    function finish(shouldDispose: boolean): MaybePromise<void> {
      const result = shouldDispose !== false ? dispose() : undefined
      if (isPromise(result)) return result.then(() => reportFailures(unhandled, phase))
      reportFailures(unhandled, phase)
    }

    if (!forced && typeof autoDispose === 'function') {
      function failed(error: unknown): MaybePromise<void> {
        const handling = report(error)
        return isPromise(handling) ? handling.then(() => finish(true)) : finish(true)
      }
      let decision: MaybePromise<boolean>
      try {
        decision = autoDispose(context)
        if (isPromise(decision)) return decision.then(finish, failed)
      } catch (error) {
        return failed(error)
      }
      return finish(decision)
    }
    return finish(true)
  }

  function fail(scope: InferdiScope, request: Request, set: Invocation, error: unknown): Promise<never> {
    const work = cleanup(new Binding(scope), request, set, {error})
    if (isPromise(work)) return work.then(() => { throw error })
    throw error
  }

  function expose(
    scope: InferdiScope, request: Request, set: Invocation,
    defer: InferdiElysiaRequestContext['defer'] | undefined, suspended: boolean
  ): MaybePromise<Record<string, unknown>> {
    if (request.signal.aborted) return fail(scope, request, set, request.signal.reason)
    const slot = new Binding(scope)
    if (suspended) {
      // Elysia can abort between resolving derive's Promise and entering the next hook.
      pending!.add(set)
      defer!(() => {
        // A trace hook can fail after exposure and before the handoff hook.
        const abort = pending!.delete(set) && request.signal.aborted
        return cleanup(slot, request, set, abort ? {error: request.signal.reason} : undefined)
      })
    } else {
      defer?.(() => cleanup(slot, request, set))
    }
    return {[key]: slot}
  }

  function prepare(context: InferdiElysiaRequestContext): MaybePromise<Record<string, unknown>> {
    const {request, set} = context
    function setup(scope: InferdiScope, suspended: boolean): MaybePromise<Record<string, unknown>> {
      if (request.signal.aborted) return fail(scope, request, set, request.signal.reason)
      if (setupScope) {
        let result: MaybePromise<void>
        try {
          result = setupScope(scope, context)
          if (isPromise(result)) {
            return result.then(
              () => expose(scope, request, set, context.defer, true),
              error => fail(scope, request, set, error)
            )
          }
        } catch (error) {
          return fail(scope, request, set, error)
        }
      }
      return expose(scope, request, set, suspended || autoDispose !== false ? context.defer : undefined, suspended)
    }

    const scope = createScope ? createScope(container, context) : container.createScope()
    return isPromise(scope) ? scope.then(value => setup(value, true)) : setup(scope, false)
  }

  const scoped = customSetup
    ? plugin.derive('plugin', prepare)
    : autoDispose === false
      ? plugin.derive('plugin', ({request, set}) => expose(container.createScope(), request, set, undefined, false))
      : plugin.derive('plugin', ({request, set, defer}) => expose(container.createScope(), request, set, defer, false))

  if (pending) plugin.onBeforeHandle('plugin', ({set}) => { pending.delete(set) })
  if (autoDispose !== false) {
    plugin.onError('plugin', ({set, error}) => { routeFailures.set(set, {error}) })
  }
  return scoped
}
