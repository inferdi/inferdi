import {Elysia, type Context, type DefaultEphemeral, type DefaultMetadata, type DefaultSingleton} from 'elysia'

export type MaybePromise<T> = T | Promise<T>

export interface InferdiScope {
  dispose(): MaybePromise<void>
}

export interface InferdiRoot<Scope extends InferdiScope = InferdiScope> {
  createScope(): Scope
}

export type InferdiScopeOf<Root extends InferdiRoot> =
  Root extends InferdiRoot<infer Scope> ? Scope : never

export interface InferdiElysiaBinding<Container> {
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
const reserved = new Set<string>(reservedKeys)
type CustomKey<Key extends string> = [Key] extends [FiniteKey<Key>]
  ? Extract<Key, (typeof reservedKeys)[number] | `~${string}`> extends never ? Key : never
  : never
type KeyOption<Key extends string> = 'di' extends CustomKey<Key>
  ? {readonly key?: CustomKey<Key>}
  : {readonly key: CustomKey<Key>}

export type InferdiElysiaRequestContext =
  Context<{body: unknown, params: Record<string, string | undefined>}>

export type InferdiElysiaLifecyclePhase = 'setup' | 'error' | 'afterResponse'

export type InferdiElysiaLifecycleContext<Scope extends InferdiScope, Key extends string = 'di'> = {
  readonly request: Request
  readonly phase: InferdiElysiaLifecyclePhase
  readonly error?: unknown
} & InferdiElysiaContext<Scope, Key>

export type InferdiElysiaSkipContext = Pick<InferdiElysiaRequestContext, 'set'>

type CreateScope<Root, Scope> = (root: Root, context: InferdiElysiaRequestContext) => MaybePromise<Scope>

type ScopedCallbacks<Scope extends InferdiScope, Key extends string> = {
  readonly setupScope?: (scope: Scope, context: InferdiElysiaRequestContext) => MaybePromise<void>
  readonly autoDispose?: boolean | ((context: InferdiElysiaLifecycleContext<Scope, Key>) => MaybePromise<boolean>)
  readonly disposeScope?: (scope: Scope, context: InferdiElysiaLifecycleContext<Scope, Key>) => MaybePromise<void>
  readonly onDisposeError?: (error: unknown, context: InferdiElysiaLifecycleContext<Scope, Key>) => MaybePromise<void>
}

export type ScopedOptions<
  Root extends InferdiRoot,
  Key extends string = 'di',
  Scope extends InferdiScope = InferdiScopeOf<Root>
> = {
  readonly container: Root
  readonly scopePerRequest?: true
  readonly createScope?: CreateScope<Root, Scope>
} & KeyOption<Key> & ScopedCallbacks<NoInfer<Scope>, NoInfer<Key>>
  & ([InferdiScopeOf<Root>] extends [Scope] ? unknown : {readonly createScope: CreateScope<Root, Scope>})

export type RootOnlyOptions<Root extends InferdiRoot, Key extends string = 'di'> = {
  readonly container: Root
  readonly scopePerRequest: false
  readonly createScope?: never
  readonly setupScope?: never
  readonly disposeScope?: never
  readonly autoDispose?: never
  readonly onDisposeError?: never
} & KeyOption<Key>

export type InferdiElysiaOptions<
  Root extends InferdiRoot,
  Key extends string = 'di',
  Scope extends InferdiScope = InferdiScopeOf<Root>
> = ScopedOptions<Root, Key, Scope> | RootOnlyOptions<Root, Key>

export type InferdiElysiaScopedPlugin<Scope extends InferdiScope, Key extends string = 'di'> = Elysia<
  '', 'local', DefaultSingleton, {typebox: {}, error: []}, DefaultMetadata, {},
  Omit<DefaultEphemeral, 'derive'> & {derive: InferdiElysiaContext<Scope, Key>}
>

export type InferdiElysiaRootPlugin<Root extends InferdiRoot, Key extends string = 'di'> = Elysia<
  '', 'local', Omit<DefaultSingleton, 'decorator'> & {decorator: InferdiElysiaContext<Root, Key>}
>

type Invocation = InferdiElysiaSkipContext['set']
type CleanupContext = InferdiElysiaLifecycleContext<InferdiScope, string>
type Failure = {readonly error: unknown}
const skipped = new WeakSet<Invocation>()
const routeFailures = new WeakMap<Invocation, Failure>()
let instanceId = 0

/** Transfers successful-path disposal for the current Elysia invocation. */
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

export function inferdiElysia<
  Root extends InferdiRoot, Scope extends InferdiScope = InferdiScopeOf<Root>
>(options: ScopedOptions<Root, 'di', Scope>): InferdiElysiaScopedPlugin<Scope>

export function inferdiElysia<
  Root extends InferdiRoot, const Key extends string, Scope extends InferdiScope = InferdiScopeOf<Root>
>(options: ScopedOptions<Root, Key, Scope> & {readonly key: Key}): InferdiElysiaScopedPlugin<Scope, Key>

export function inferdiElysia<Root extends InferdiRoot>(
  options: RootOnlyOptions<Root>
): InferdiElysiaRootPlugin<Root>

export function inferdiElysia<Root extends InferdiRoot, const Key extends string>(
  options: RootOnlyOptions<Root, Key> & {readonly key: Key}
): InferdiElysiaRootPlugin<Root, Key>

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
