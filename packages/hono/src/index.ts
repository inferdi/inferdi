/**
 * Hono request-scope middleware for InferDI.
 *
 * Creates one InferDI scope per Hono request, exposes it through Hono context
 * variables, and disposes it when the bounded route pipeline completes. The
 * package is lifecycle glue only: no decorators, reflection, route scanning, or
 * handler parameter injection.
 *
 * @example
 * ```ts
 * import { Hono } from 'hono'
 * import { inferdiHono, type InferdiHonoEnv } from '@inferdi/hono'
 *
 * const root = buildRootContainer()
 * type AppEnv = InferdiHonoEnv<typeof root>
 *
 * const app = new Hono<AppEnv>()
 * app.use('*', inferdiHono({ container: root }))
 *
 * app.get('/users/:id', async (c) => {
 *   return c.json(await c.var.di.get('users').profile(c.req.param('id')))
 * })
 * ```
 *
 * @module
 */

import type { Context, Env, MiddlewareHandler } from 'hono'
import {skippedContexts} from './skipped-contexts.ts'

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
 * Hono `Env` fragment that exposes a concrete scope under a context variable
 * key.
 *
 * @template Scope - The scope exposed on Hono context variables.
 * @template Key   - The Hono variable key. Defaults to `'di'`.
 */
export type InferdiHonoScopeEnv<
  Scope extends InferdiScope,
  Key extends string = 'di',
> = {
  Variables: ScopeSlot<Scope, Key>
}

/**
 * Hono `Env` fragment that exposes the scope returned by `Root#createScope()`.
 *
 * @template Root - The root container type.
 * @template Key  - The Hono variable key. Defaults to `'di'`.
 */
export type InferdiHonoEnv<
  Root extends InferdiRoot,
  Key extends string = 'di',
> = InferdiHonoScopeEnv<InferdiScopeOf<Root>, Key>

type ScopeVariables<Scope extends InferdiScope, Key extends string> =
  InferdiHonoScopeEnv<Scope, Key>['Variables']

type ExposedVariables<Variables, Scope extends InferdiScope, Key extends string> =
  Variables extends object
    ? Omit<Variables, Key> & ScopeVariables<Scope, Key>
    : ScopeVariables<Scope, Key>

// The selected variable is overwritten before setup and cleanup hooks run.
type ExposedEnv<E extends Env, Scope extends InferdiScope, Key extends string> =
  E extends Env ? Omit<E, 'Variables'> & Env & {
    Variables: ExposedVariables<E['Variables'], Scope, Key>
  } : never

type IncompatibleSlot<Variables, Scope extends InferdiScope, Key extends string> =
  Variables extends object ? {
    [K in Key & keyof Variables]: Scope extends Variables[K] ? never : K
  }[Key & keyof Variables] : never

type CheckSlot<E extends Env, Scope extends InferdiScope, Key extends string> =
  [IncompatibleSlot<E['Variables'], Scope, Key>] extends [never] ? unknown : {
    readonly 'InferDI scope is incompatible with the existing Hono variable':
      IncompatibleSlot<E['Variables'], Scope, Key>
  }

type CreateScope<Root, Scope, E extends Env> = (
  root: Root,
  context: Context<E>
) => MaybePromise<Scope>

/**
 * Options for {@link inferdiHono}.
 *
 * @template Root  - The root container type.
 * @template E     - Existing Hono environment available to setup hooks.
 * @template Key   - The context variable key.
 * @template Scope - The per-request scope type.
 */
export type InferdiHonoOptions<
  Root extends InferdiRoot,
  E extends Env = Env,
  Key extends string = 'di',
  Scope extends InferdiScope = InferdiScopeOf<Root>,
> = MiddlewareOptions<Root, E, Key, Scope> &
  ('di' extends Key ? unknown : {readonly key: Key})

type MiddlewareOptions<Root extends InferdiRoot, E extends Env, Key extends string, Scope extends InferdiScope> =
  RequestOptions<Root, E, Key, Scope> & (IsDefaultScope<Root, Scope> extends true ? unknown : {
    readonly createScope: CreateScope<Root, Scope, E>
  })

type RequestOptions<Root extends InferdiRoot, E extends Env, Key extends string, Scope extends InferdiScope> = {
  /** The root container. It is never disposed by this middleware. */
  readonly container: Root
  /** Required when the default 'di' slot is unavailable. */
  readonly key?: Key
  /**
   * Overrides how a request scope is created. Defaults to
   * `root.createScope()`. May be async.
   */
  readonly createScope?: CreateScope<Root, Scope, E>
  /**
   * Optional hook to hydrate the freshly created scope before route handlers
   * can read it from `c.var`.
   */
  readonly setupScope?: (
    scope: Scope,
    context: TypedContext<E, Scope, Key>
  ) => MaybePromise<void>
  /**
   * Overrides request-scope disposal. Defaults to `scope.dispose()`.
   */
  readonly disposeScope?: (
    scope: Scope,
    context: TypedContext<E, Scope, Key>
  ) => MaybePromise<void>
  /**
   * Controls whether the middleware disposes the request scope after `next()`.
   * Returning `false` transfers disposal responsibility to application code.
   */
  readonly autoDispose?:
    | boolean
    | ((
        context: TypedContext<E, Scope, Key>
      ) => MaybePromise<boolean>)
  /**
   * Optional sink for disposal failures. If it returns normally, the disposal
   * error is considered handled; omitted post-response cleanup failures are
   * logged.
   */
  readonly onDisposeError?: (
    error: unknown,
    context: TypedContext<E, Scope, Key>
  ) => MaybePromise<void>
}

type TypedContext<
  E extends Env,
  Scope extends InferdiScope,
  Key extends string,
> = Context<ExposedEnv<E, Scope, Key>>

function assertScopeSlot(key: string, value: unknown): void {
  if (value !== undefined && typeof (value as Partial<InferdiScope> | null)?.dispose !== 'function') {
    throw new Error(`@inferdi/hono: request scope key "${key}" is occupied by a value without dispose(). Choose a different key.`)
  }
}

function isPromiseLike<T>(value: T | PromiseLike<T>): value is PromiseLike<T> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  )
}

function logCleanupErrors(errors: unknown[]): void {
  if (errors.length === 0) return

  const err = errors.length === 1
    ? errors[0]
    : new AggregateError(errors, 'InferDI Hono request cleanup failed')

  try {
    console.error('Failed to dispose InferDI Hono request scope', err)
  } catch {
    // Response cleanup must not fail because the fallback logger failed
  }
}

function disposeDefault(scope: InferdiScope): void | PromiseLike<void> {
  try {
    const disposing = scope.dispose()
    if (isPromiseLike(disposing)) {
      return disposing.then(undefined, (error) => logCleanupErrors([error]))
    }
  } catch (error) {
    logCleanupErrors([error])
  }
}

function disposeWithErrors<
  E extends Env,
  Scope extends InferdiScope,
  Key extends string,
>(
  scope: Scope,
  context: TypedContext<E, Scope, Key>,
  disposeScope: (
    scope: Scope,
    context: TypedContext<E, Scope, Key>
  ) => MaybePromise<void>,
  onDisposeError:
    | ((
        error: unknown,
        context: TypedContext<E, Scope, Key>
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

function handleDisposeError<
  E extends Env,
  Scope extends InferdiScope,
  Key extends string,
>(
  error: unknown,
  context: TypedContext<E, Scope, Key>,
  onDisposeError:
    | ((
        error: unknown,
        context: TypedContext<E, Scope, Key>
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

/**
 * Marks the current Hono request as manually disposed by application code.
 * Streaming routes should call this before returning a streaming `Response`,
 * then dispose the scope in the stream callback's own `finally` block.
 *
 * @param context - The current Hono context.
 */
export function skipInferdiDispose(context: Context): void {
  skippedContexts.add(context)
}

// A required factory supplies the scope directly. Keep the zero-argument
// compatibility check for omitted and optional factories in the next overload.
export function inferdiHono<
  Root extends InferdiRoot,
  E extends Env = Env,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(
  options: FactoryCheck<Factory> & RequestOptions<Root, E, 'di', Scope> & {
    readonly createScope: CreateScope<Root, Scope, E>
  } & CheckSlot<E, Scope, 'di'>
): MiddlewareHandler<E & InferdiHonoScopeEnv<Scope, 'di'>>

/**
 * Creates Hono middleware that opens one InferDI request scope per request and
 * exposes it as `c.var.di`.
 *
 * @template Root  - The root container type.
 * @template E     - Existing Hono environment visible in setup hooks.
 * @template Scope - The request scope type.
 */
export function inferdiHono<
  Root extends InferdiRoot,
  E extends Env = Env,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(
  options: FactoryCheck<Factory> & MiddlewareOptions<Root, E, 'di', Scope> & CheckSlot<E, Scope, 'di'>
): MiddlewareHandler<E & InferdiHonoScopeEnv<Scope, 'di'>>

/**
 * Creates Hono middleware that opens one InferDI request scope per request and
 * exposes it under a custom Hono context variable key.
 *
 * @template Root  - The root container type.
 * @template E     - Existing Hono environment visible in setup hooks.
 * @template Key   - The Hono context variable key.
 * @template Scope - The request scope type.
 */
export function inferdiHono<
  Root extends InferdiRoot,
  E extends Env = Env,
  const Key extends string = string,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(
  options: FactoryCheck<Factory> & MiddlewareOptions<Root, E, Key, Scope> & {readonly key: Key} & CheckSlot<E, Scope, Key>
): MiddlewareHandler<E & InferdiHonoScopeEnv<Scope, Key>>

// Preserve literal inference on TS 5.2 before considering named options.
export function inferdiHono<
  Root extends InferdiRoot,
  E extends Env = Env,
  const Key extends string = string,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
  Factory = unknown
>(
  options: FactoryCheck<Factory> & InferdiHonoOptions<Root, E, Key, Scope> & CheckSlot<E, Scope, Key>
): MiddlewareHandler<E & InferdiHonoScopeEnv<Scope, Key>>

export function inferdiHono<
  Root extends InferdiRoot,
  E extends Env = Env,
  Key extends string = string,
  Scope extends InferdiScope = InferdiScopeOf<Root>,
>(
  supplied: unknown
): unknown {
  const options = supplied as InferdiHonoOptions<Root, E, Key, Scope>
  const root = options.container
  const key = (options.key ?? 'di') as Key
  const createScope = options.createScope
  const disposeScope =
    options.disposeScope ??
    ((scope: Scope) => scope.dispose())
  const setupScope = options.setupScope
  const autoDispose = options.autoDispose
  const onDisposeError = options.onDisposeError
  const useDefaultDisposePath =
    options.disposeScope === undefined &&
    (options.autoDispose === undefined || options.autoDispose === true) &&
    options.onDisposeError === undefined

  const middleware: MiddlewareHandler<E> = async (context, next) => {
    const typedContext = context as unknown as TypedContext<E, Scope, Key>
    const setVar = typedContext.set as unknown as (
      key: Key,
      value: Scope | undefined
    ) => void
    assertScopeSlot(key, typedContext.get(key))

    let scope: Scope
    if (createScope === undefined) {
      scope = root.createScope() as Scope
    } else {
      const result = createScope(root, context)
      scope = isPromiseLike(result) ? await result : result
    }

    /*
     * Expose the scope before setupScope so setup-failure cleanup hooks
     * (`disposeScope` / `onDisposeError`) see the same `c.var[key]` as the
     * success path. Route handlers never observe a half-built scope because
     * `next()` has not run yet
     */
    let exposed = false
    let previous: Scope | undefined
    try {
      // A custom factory can change the slot while creating the scope
      previous = typedContext.get(key)
      assertScopeSlot(key, previous)
      setVar(key, scope)
      exposed = true

      if (setupScope !== undefined) {
        const setupResult = setupScope(scope, typedContext)
        if (isPromiseLike(setupResult)) {
          await setupResult
        }
      }
    } catch (error) {
      // Preserve the exposure or setup error and report cleanup failures separately
      const cleanupErrors: unknown[] = []
      const disposing = disposeWithErrors(
        scope,
        typedContext,
        disposeScope,
        onDisposeError,
        cleanupErrors
      )
      if (isPromiseLike(disposing)) {
        await disposing
      }
      if (exposed) setVar(key, previous)
      logCleanupErrors(cleanupErrors)
      throw error
    }

    let routeError: unknown
    let hasRouteError = false

    try {
      await next()
    } catch (error) {
      routeError = error
      hasRouteError = true
    }

    const routeFailed = hasRouteError || typedContext.error !== undefined
    const skipped = !routeFailed && skippedContexts.has(context)

    let disposed = false
    if (!skipped) {
      if (useDefaultDisposePath) {
        const disposing = disposeDefault(scope)
        if (isPromiseLike(disposing)) {
          await disposing
        }
        disposed = true
      } else {
        const visible = typedContext.get(key)
        if (visible !== scope) setVar(key, scope)

        const cleanupErrors: unknown[] = []
        let shouldDispose = autoDispose !== false

        if (typeof autoDispose === 'function') {
          try {
            const autoDisposeResult = autoDispose(typedContext)
            shouldDispose = isPromiseLike(autoDisposeResult)
              ? await autoDisposeResult !== false
              : autoDisposeResult !== false
          } catch (error) {
            shouldDispose = true
            const handling = handleDisposeError(
              error,
              typedContext,
              onDisposeError,
              cleanupErrors
            )
            if (isPromiseLike(handling)) {
              await handling
            }
          }
        }

        if (shouldDispose) {
          const disposing = disposeWithErrors(
            scope,
            typedContext,
            disposeScope,
            onDisposeError,
            cleanupErrors
          )
          if (isPromiseLike(disposing)) {
            await disposing
          }
          disposed = true
        }

        /*
         * Cleanup runs after `next()`: a failure here must never replace an
         * already-produced response, so it is observed via `onDisposeError` or
         * logged — never thrown
         */
        logCleanupErrors(cleanupErrors)
        if (visible !== scope) setVar(key, visible)
      }
    }

    // Unwind a shadowed slot before an enclosing middleware resumes.
    if (disposed && previous !== undefined && typedContext.get(key) === scope) {
      setVar(key, previous)
    }

    // The route error keeps flowing through Hono's normal error handling
    if (hasRouteError) {
      throw routeError
    }
  }

  return middleware
}
