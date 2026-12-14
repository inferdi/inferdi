declare const requiredInputs: unique symbol
declare const scopeInputMarker: unique symbol
declare const lazyMode: unique symbol
declare const scopeRequired: unique symbol
declare const scopeContext: unique symbol
declare const erasedOverride: unique symbol
declare const blockedOverrides: unique symbol

/**
 * A deferred reference to a value of type `T`. Calling `.get()` resolves the
 * underlying value on demand, without capturing the instance at construction time.
 *
 * Produced when you register a service with a non-empty `lazyKey` — the
 * container additionally registers a sibling key of the user's choice typed as
 * `Lazy<T>`. Inject the lazy companion when target resolution should be deferred
 * until its `.get()` is called. Lazy injection preserves the target lifetime and
 * does not make short-lived services safe for singleton consumers.
 *
 * @example
 * ```ts
 * import { Container, type Lazy } from '@inferdi/inferdi'
 *
 * class Audit {
 *   constructor(private readonly clockLazy: Lazy<Clock>) {}
 *   record() { this.clockLazy.get().now() }
 * }
 * ```
 */
export type Lazy<T> = { readonly get: () => T }

/**
 * A deferred reference to a declarative async service. Calling `.get()` starts
 * or joins resolution of the underlying target and returns its native Promise.
 * Merely resolving or injecting the wrapper does not start the target.
 *
 * Produced by the `lazyKey` overload of {@link Container.registerAsyncFactory}
 * and by async-propagated class registrations. A Promise-valued
 * `registerFactory` remains {@link Lazy}<Promise<T>> instead.
 *
 * @example
 * ```ts
 * import { Container, type AsyncLazy } from '@inferdi/inferdi'
 *
 * const c = new Container()
 *   .registerAsyncFactory('db', async () => Database.connect(), [], undefined, 'dbLazy')
 *
 * const dbLazy: AsyncLazy<Database> = c.get('dbLazy')
 * const db = await dbLazy.get()
 * ```
 */
export type AsyncLazy<T> = { readonly get: () => Promise<T> }

/**
 * The lifetime of a registration:
 * - `singleton` — one instance per owning container (default).
 * - `scoped` — one instance per `createScope()` child.
 * - `transient` — a new instance for every resolve; caller-owned, never disposed.
 *
 * Exported so users can write `Spec<V, L>` and `SpecMap<M, L>` for
 * explicit `Container<...>` annotations and
 * `Module<TRequirements, TProvides>` signatures.
 */
export type Lifetime = 'singleton' | 'scoped' | 'transient'

interface ServiceSpec<V, L extends Lifetime> {
  /** The service type produced by the registration. */
  readonly type: V
  /** The lifetime of the registration. */
  readonly lifetime: L
}

/**
 * A synchronous entry of the type-level registry: the service type plus its
 * lifetime. Use {@link AsyncSpec} for declarative async entries and a union
 * of both for entries that can have either mode.
 *
 * IMPORTANT: declared as `interface`, not type alias. TypeScript caches
 * instantiations of named interfaces; inline `{ type: V; lifetime: L }` literals
 * are re-evaluated and merged via `&` on every step of a fluent chain, which
 * grows compiler work quadratically on long chains.
 *
 * @template V - The service type produced by the registration.
 * @template L - The {@link Lifetime} that governs the service.
 *
 * @example
 * ```ts
 * import { Container, type Spec, type Lazy } from '@inferdi/inferdi'
 *
 * type Cfg = { port: number }
 * type Deps = {
 *   cfg: Spec<Cfg, 'singleton'>
 *   req: Spec<{ id: string }, 'scoped'>
 *   tickLazy: Spec<Lazy<Date>, 'transient'>
 * }
 * declare const c: Container<Deps>
 * ```
 */
export interface Spec<V, L extends Lifetime = 'singleton'>
  extends ServiceSpec<V, L> {
  /** Discriminant for synchronous registrations. */
  readonly async: false
}

/**
 * A declarative asynchronous registration. `V` is the final service type,
 * not the Promise used while initializing it. Resolve these keys through
 * {@link Container.getAsync}; classes that declare an `AsyncSpec` dependency
 * are classified as async automatically.
 *
 * @example
 * ```ts
 * const c = new Container()
 *   .registerAsyncFactory('db', async () => Database.connect(), [])
 *
 * const db = await c.getAsync('db')
 * ```
 */
export interface AsyncSpec<
  V,
  L extends Lifetime = 'singleton'
> extends ServiceSpec<V, L> {
  /** Discriminant for declarative asynchronous registrations. */
  readonly async: true
}

/**
 * Synchronous companion registration produced by the `lazyKey` parameter of
 * `registerClass` or `registerFactory`.
 * Carries the target service's lifetime in `lazyOf` so the type-level
 * lifetime guard can permit only singleton-target companions inside a
 * singleton consumer, matching the runtime guard.
 *
 * The companion itself is always `'transient'` (the `{ get }` wrapper is
 * cheap and caller-owned). Manual `Spec<Lazy<V>, 'transient'>` registrations
 * (created by hand via `registerValue`/`registerFactory`) are *not*
 * `LazySpec` — the type system treats them as plain transient values, not
 * managed lazy companions. The private type-only mode discriminant makes
 * named `LazySpec` annotations the supported way to describe managed
 * companions in explicit container and module shapes.
 *
 * @template V          - The wrapped service type (the `T` in `Lazy<T>`).
 * @template TargetLifetime - The lifetime of the underlying target service.
 *
 * @example
 * ```ts
 * import { Container, type LazySpec, type Spec } from '@inferdi/inferdi'
 *
 * declare const c: Container<{
 *   cfg:     Spec<{ port: number }>
 *   cfgLazy: LazySpec<{ port: number }, 'singleton'>
 * }>
 * ```
 */
export interface LazySpec<V, TargetLifetime extends Lifetime>
  extends Spec<Lazy<V>, 'transient'> {
  /** The lifetime of the target reached through the lazy wrapper. */
  readonly lazyOf: TargetLifetime
  /** Type marker for a managed synchronous companion. */
  readonly [lazyMode]: 'sync'
}

/**
 * Asynchronous companion registration produced by a declarative async target.
 * The wrapper itself is transient and caller-owned; `lazyOf` records the
 * target lifetime for compile-time and runtime lifetime guards.
 *
 * Manual `Spec<AsyncLazy<V>, 'transient'>` registrations are ordinary
 * transient values, not managed companions. Use this exported interface for
 * explicit `Container` and `Module` shapes.
 *
 * @template V          - The final service type returned by `AsyncLazy.get()`.
 * @template TargetLifetime - The lifetime of the underlying target service.
 *
 * @example
 * ```ts
 * import { Container, type AsyncLazySpec, type AsyncSpec } from '@inferdi/inferdi'
 *
 * declare const c: Container<{
 *   db: AsyncSpec<Database, 'singleton'>
 *   dbLazy: AsyncLazySpec<Database, 'singleton'>
 * }>
 * ```
 */
export interface AsyncLazySpec<V, TargetLifetime extends Lifetime>
  extends Spec<AsyncLazy<V>, 'transient'> {
  /** The lifetime of the target reached through the lazy wrapper. */
  readonly lazyOf: TargetLifetime
  /** Type marker for a managed asynchronous companion. */
  readonly [lazyMode]: 'async'
}

interface RequiredInputs<K extends string | symbol> {
  readonly [requiredInputs]: K
}

interface ScopeInputSpec<V, K extends string | symbol>
  extends Spec<V, 'scoped'> {
  readonly [scopeInputMarker]: true
  readonly [requiredInputs]: K
}

type KeysOfUnion<T> = T extends unknown ? keyof T : never

declare const possibleRegistrationMarker: unique symbol

type PossibleRegistrationMarker = typeof possibleRegistrationMarker

type KnownKeys<T> = PossibleRegistrationMarker extends keyof T
  ? Exclude<keyof T & (string | symbol), PossibleRegistrationMarker>
  : keyof T & (string | symbol)

type ReservedKeys<T> = T extends {
  readonly [P in PossibleRegistrationMarker]: {readonly keys: infer K extends string | symbol}
} ? K : never

type WithReservedKeys<T, K extends string | symbol> = [K] extends [never]
  ? T
  : T extends unknown
    ? PossibleRegistrationMarker extends keyof T
      ? Pick<T, KnownKeys<T>> & Container.KeyReservation<ReservedKeys<T> | K>
      : T & Container.KeyReservation<K>
    : never

type OccupiedKeys<T> = T extends unknown
  ? PossibleRegistrationMarker extends keyof T
    ? KnownKeys<T> | ReservedKeys<T>
    : KnownKeys<T>
  : never

type KeyChoices<K extends string | symbol> = { [P in K]: Record<P, never> }[K]

type NonFiniteKeys<K extends PropertyKey> = K extends string | symbol
  ? {} extends Record<K, never> ? K : never
  : K

/*
 * Distinct literal choices have no common property. Broad keys and patterns
 * produce index signatures, which accept an empty record.
 */
type AddRegistration<T, K extends string | symbol, S> =
  [keyof KeyChoices<K>] extends [never] ? WithReservedKeys<T, K>
    : {} extends KeyChoices<K> ? WithReservedKeys<T, K>
      : T & Record<K, S>

type AddRegistrationWithLazy<
  T,
  K extends string | symbol,
  S,
  LK extends string | symbol,
  LS
> = AddRegistration<AddRegistration<T, K, S>, LK, LS>

type HasVariantKeys<M> = Exclude<KeysOfUnion<M>, keyof M> extends never
  ? false
  : true

/**
 * Maps a finite record of externally provided scope values onto InferDI's
 * type-level graph. Prefer {@link Container.declareScopeInputs} for fluent
 * builders; use this helper when describing a named {@link Module}.
 *
 * Declaration keys must be required, finite string or symbol keys. Numeric
 * keys, index signatures (including patterns), optional keys, and
 * unions with different key sets are rejected. Unions with the same keys
 * describe alternative values for each key.
 *
 * @example
 * ```ts
 * type RequestInputs = ScopeInputMap<{
 *   request: RequestContext
 *   auth: AuthContext
 * }>
 * ```
 */
export type ScopeInputMap<M extends object> =
  HasVariantKeys<M> extends true
    ? never
    : Exclude<keyof M, string | symbol> extends never
      ? {} extends KeyChoices<Extract<keyof M, string | symbol>>
        ? never
        : [M] extends [Required<M>]
          ? ScopeInputEntries<M, keyof M>
          : never
      : never

type ScopeInputEntries<M, K extends keyof M> = {
  [P in K]: ScopeInputSpec<M[P], Extract<P, string | symbol>>
}

type RequirementsOf<S> = S extends RequiredInputs<infer K> ? K : never

type WithoutRequirements<S> = S extends RequiredInputs<string | symbol>
  ? Omit<S, typeof requiredInputs>
  : S

/**
 * Attaches a normalized union of required scope-input keys to a graph entry.
 * Supplying `never` removes an existing requirement while preserving the
 * identity of ordinary {@link Spec}, {@link LazySpec}, and
 * {@link AsyncLazySpec} entries.
 *
 * @example
 * ```ts
 * type RequestHandler = WithRequirements<
 *   Spec<Handler, 'scoped'>,
 *   'request'
 * >
 * ```
 */
export type WithRequirements<S, K extends string | symbol> = [K] extends [never]
  ? WithoutRequirements<S>
  : WithoutRequirements<S> & RequiredInputs<K>

/**
 * Upper bound for the type-level "registry" carried by a {@link Container} —
 * a string-or-symbol-keyed map of {@link Spec} or {@link AsyncSpec} entries.
 * Used as the constraint on `Container<T>` and on the requirements/provides
 * parameters of {@link Module}.
 *
 * The fluent `register*` methods accumulate the map for you, so you rarely
 * need to write this type by hand — `Container.Resolve<typeof builder>`
 * extracts a flat `{ key: ServiceType }` view after the chain.
 */
export type DependenciesMap = Record<
  string | symbol,
  Spec<unknown, Lifetime> | AsyncSpec<unknown, Lifetime>
>

/**
 * Convenience helper: maps a flat `{ key: ServiceType }` shape onto the
 * {@link Spec}-based {@link DependenciesMap} form, defaulting every entry to
 * the given lifetime (singleton by default). Lets users write
 * `Container<SpecMap<{ logger: Logger, db: Db }>>` instead of spelling out
 * each `Spec<...>` by hand.
 *
 * @template M - Flat record `{ key: ServiceType }`.
 * @template L - Lifetime applied to every entry (default `'singleton'`).
 *
 * @example
 * ```ts
 * import { Container, type SpecMap, type Spec } from '@inferdi/inferdi'
 *
 * // All singletons:
 * declare const c1: Container<SpecMap<{ logger: Logger, db: Db }>>
 *
 * // Mixed lifetimes — combine SpecMap with explicit Spec<...> entries:
 * type Deps = SpecMap<{ cfg: Config }> & { req: Spec<ReqCtx, 'scoped'> }
 * declare const c2: Container<Deps>
 * ```
 */
export type SpecMap<
  M extends Record<string | symbol, unknown>,
  L extends Lifetime = 'singleton'
> = { [P in keyof M]: Spec<M[P], L> }

/*
 * Filters T down to the keys that are legal to inject into a target with
 * the given TargetLifetime, per the runtime lifetime guard:
 *   - any target lifetime that may be singleton: only singleton entries and managed sync/async
 *     companions whose complete target-lifetime union is `'singleton'` are legal.
 *     Short-lived or possibly short-lived companions remain available to
 *     scoped/transient consumers but are blocked here — deferral preserves the
 *     target's lifetime, it does not lift short-lived services into singleton scope.
 *   - a target lifetime that excludes singleton: any entry is legal (matches
 *     runtime in get()).
 * Managed companions are identified by their branded {@link LazySpec} or
 * {@link AsyncLazySpec} shape. The whole entry is checked non-distributively so
 * mixed target lifetimes and managed/unmanaged unions are not singleton-safe
 */
type EntryLifetimes<T extends DependenciesMap> = T extends unknown
  ? T[keyof T]['lifetime']
  : never

type SingletonDeps<T extends DependenciesMap> =
  [EntryLifetimes<T>] extends ['singleton']
    ? T
    : {
        [K in keyof T as
            T[K]['lifetime'] extends 'singleton' ? K
          : [T[K]] extends [
              LazySpec<unknown, 'singleton'> |
              AsyncLazySpec<unknown, 'singleton'>
            ] ? K
          : never
        ]: T[K]
      }

type AllowedDeps<T extends DependenciesMap, TargetLifetime extends Lifetime> =
  'singleton' extends TargetLifetime ? SingletonDeps<T> : T

type DependencyTuple<T extends DependenciesMap> = readonly (keyof T | undefined)[]

type DependencyEntries<T extends DependenciesMap, D extends DependencyTuple<T>> =
  T[Extract<D[number], keyof T>]

interface ScopeRequired {
  readonly [scopeRequired]: true
}

/** Marks a transient service whose declarative dependencies require a child scope. */
export type WithScope<S> = S extends ServiceSpec<unknown, 'singleton'> ? S : S & ScopeRequired

type NeedsScope<S extends DependenciesMap[keyof DependenciesMap]> =
  'scoped' extends S['lifetime'] ? true
    : 'transient' extends S['lifetime']
      ? 'scoped' extends Extract<S, {readonly [lazyMode]: 'sync' | 'async'; readonly lazyOf: Lifetime}>['lazyOf']
        ? true
        : [Extract<S, ScopeRequired>] extends [never] ? false : true
      : false

type RequirementsOfDeps<
  T extends DependenciesMap,
  D extends DependencyTuple<T>
> = RequirementsOf<Extract<DependencyEntries<T, D>, RequiredInputs<string | symbol>>>

type WithRequirementsOfDeps<
  S,
  T extends DependenciesMap,
  D extends DependencyTuple<T>
> = [Extract<DependencyEntries<T, D>, RequiredInputs<string | symbol>>] extends [never]
  ? S
  : WithRequirements<S, RequirementsOfDeps<T, D>>

type WithDependencies<
  S extends DependenciesMap[keyof DependenciesMap],
  T extends DependenciesMap,
  D extends DependencyTuple<T>
> = NeedsScope<DependencyEntries<T, D>> extends true
  ? NeedsScope<S> extends true ? WithRequirementsOfDeps<S, T, D>
    : WithScope<WithRequirementsOfDeps<S, T, D>>
  : WithRequirementsOfDeps<S, T, D>

type InputReadyKeysOf<T extends DependenciesMap> =
  [Extract<T[keyof T], RequiredInputs<string | symbol>>] extends [never]
    ? KnownKeys<T>
    : {
        [K in KnownKeys<T>]: [RequirementsOf<T[K]>] extends [never] ? K : never
      }[KnownKeys<T>]

type ReadyKeysOf<T extends DependenciesMap, InScope extends boolean> =
  [InScope] extends [true] ? InputReadyKeysOf<T>
    : NeedsScope<T[keyof T]> extends false ? InputReadyKeysOf<T>
      : {
          [K in InputReadyKeysOf<T>]: NeedsScope<T[K]> extends true ? never : K
        }[InputReadyKeysOf<T>]

type RejectAsyncKey<
  T extends DependenciesMap,
  K extends keyof T
> = true extends T[K]['async'] ? never : unknown

type SyncReadyKeysOf<
  T extends DependenciesMap,
  InScope extends boolean,
  Ready extends keyof T = ReadyKeysOf<T, InScope>
> = true extends T[Ready]['async']
  ? {[K in Ready]: RejectAsyncKey<T, K> extends never ? never : K}[Ready]
  : Ready

// Do not instantiate an extracted resolver at a narrower key than a structural
// method promises to accept. Unsupported keys must never promise a value type.
type ResolvedValue<T extends DependenciesMap, K extends PropertyKey, Allowed extends keyof T> =
  {[P in K]: P extends Allowed ? T[P]['type'] : unknown}[K]

type AsyncReadError<T extends DependenciesMap, Scope extends boolean, K> =
  true extends T[keyof T]['async']
    ? true extends T[K & keyof T]['async']
      ? [K] extends [ReadyKeysOf<T, Scope>]
        ? K & {readonly 'Use getAsync() for asynchronous services': K}
        : never
      : never
    : never

type RequireReadonlyDeps<D extends readonly unknown[]> =
  [Extract<D, unknown[]>] extends [never] ? unknown : never

// Without exact optional properties an optional tuple can contain an explicit undefined
type RequirePresentDependencyKeys<D extends readonly unknown[]> =
  undefined extends string ? unknown
    : readonly [undefined] extends readonly [never?]
      ? undefined extends D[number] ? never : unknown
      : unknown

type ContainsAsyncDep<
  T extends DependenciesMap,
  D extends DependencyTuple<T>
> = true extends DependencyEntries<T, D>['async'] ? true : false

// Required positions can appear on either side of a variadic rest
type HasRequiredAsyncDep<
  T extends DependenciesMap,
  D extends DependencyTuple<T>
> = D extends readonly [infer Head extends keyof T, ...infer Tail extends DependencyTuple<T>]
  ? AsyncStateOf<T[Head]> extends 'async' ? true : HasRequiredAsyncDep<T, Tail>
  : D extends readonly [...infer Init extends DependencyTuple<T>, infer Last extends keyof T]
    ? AsyncStateOf<T[Last]> extends 'async' ? true : HasRequiredAsyncDep<T, Init>
    : false

type ClassSpec<
  T extends DependenciesMap,
  D extends DependencyTuple<T>,
  V,
  L extends Lifetime
> = ContainsAsyncDep<T, D> extends true
  ? [HasRequiredAsyncDep<T, D>] extends [true]
    ? AsyncSpec<Awaited<V>, L>
    : Spec<V, L> | AsyncSpec<Awaited<V>, L>
  : Spec<V, L>

type LazyCompanion<S> =
  S extends AsyncSpec<infer V, infer L>
    ? AsyncLazySpec<V, L>
    : S extends Spec<infer V, infer L>
      ? LazySpec<V, L>
      : never

type UnwrapSpec<S> =
  S extends AsyncLazySpec<infer V, infer _Lifetime>
    ? V
    : S extends LazySpec<infer V, infer _Lifetime>
      ? V
      : S extends ServiceSpec<infer V, infer _Lifetime>
        ? V
        : never

type MissingInputKeys<T extends DependenciesMap> = {
  [K in KnownKeys<T>]: T[K] extends ScopeInputSpec<unknown, K> ? K : never
}[KnownKeys<T>]

type InputValues<T extends DependenciesMap> = {
  [K in MissingInputKeys<T>]: WriteValue<VariantWriter<T[K]>>
}

type RequiredKeys<T> = {
  [K in KeysOfUnion<T>]: [T] extends [Record<K, unknown>] ? K : never
}[KeysOfUnion<T>]

// With inexact optional properties, a present optional key can carry undefined.
type ExactOptionalProperties = {key: undefined} extends {key?: never} ? false : true

type InvalidInputValues<Inputs, Values> = Inputs extends unknown
  ? {
      [K in keyof Inputs & keyof Values]-?: Inputs extends Record<K, unknown>
        ? Inputs[K] extends Values[K] ? never : K
        : ExactOptionalProperties extends true
          ? Required<Inputs>[K] extends Values[K] ? never : K
          : Inputs[K] extends Values[K] ? never : K
    }[keyof Inputs & keyof Values]
  : never

type NoExtraKeys<Inputs, Allowed extends PropertyKey> =
  Exclude<KeysOfUnion<Inputs>, Allowed> extends infer Extra
    ? [Extra] extends [never]
      ? Inputs
      : Inputs & {readonly 'Invalid scope input keys': Extra}
    : never

type ProvideEntry<S, Provided extends string | symbol> =
  S extends RequiredInputs<infer Required>
    ? WithRequirements<S, Exclude<Required, Provided>>
    : S

type Provide<
  T extends DependenciesMap,
  Provided extends string | symbol
> = [Provided] extends [never]
  ? T
  : {[K in keyof T]: ProvideEntry<T[K], Provided>}

// A possible input is still unready, but a descendant can no longer assume
// the slot is available for provision.
type ProvideScopeInputs<
  T extends DependenciesMap,
  Inputs,
  Provided extends string | symbol = Extract<RequiredKeys<Inputs>, string | symbol>,
  Possible extends string | symbol = Exclude<Extract<KeysOfUnion<Inputs>, string | symbol>, Provided>
> = [Possible] extends [never] ? Provide<T, Provided>
  : {
      [K in keyof T]: ProvideEntry<T[K], Provided> | (
        K extends Possible ? ProvideEntry<T[K], Provided | K> : never
      )
    }

type RegistrationKeys<T extends DependenciesMap> = {
  [K in KnownKeys<T>]: Extract<T[K], {readonly [scopeInputMarker]: true}> extends never
    ? K
    : never
}[KnownKeys<T>]

/*
 * Intersect write types across registrations, preserving unions within a
 * single service. Treat any as unconstrained so it cannot erase other variants.
 */
type VariantWriter<S> = S extends ServiceSpec<infer V, Lifetime>
  ? (value: 0 extends (1 & V) ? unknown : V) => void
  : never

type WriteValue<Writer> = [Writer] extends [(value: infer V) => void] ? V : never

type OverrideValue<T extends DependenciesMap, K extends keyof T> = WriteValue<VariantWriter<T[K]>>

type BlockedOverrideKeys<T extends DependenciesMap> =
  typeof erasedOverride extends KeysOfUnion<T[keyof T]>
    ? {
        [K in KnownKeys<T>]: typeof erasedOverride extends KeysOfUnion<T[K]> ? K : never
      }[KnownKeys<T>]
    : never

type NoKeyOverlap<
  Candidate extends PropertyKey,
  Existing extends PropertyKey
> = [Candidate & Existing] extends [never]
  ? unknown
  : {readonly 'Registration keys already in use': Candidate & Existing}

type DefaultLifetime<L extends Lifetime | undefined> = L extends Lifetime ? L : 'singleton'

type ScopeInputDeclarationCheck<T, Inputs extends object> =
  ScopeInputMap<Inputs> extends never
    ? {
        readonly 'Invalid scope input declaration: use required finite string or symbol keys': never
      }
    : [OccupiedKeys<T> & keyof Inputs] extends [never]
      ? unknown
      : {readonly 'Scope input key already exists': OccupiedKeys<T> & keyof Inputs}

interface FactoryResolver<T extends DependenciesMap> {
  get<const K extends PropertyKey>(
    ...args: [key: K] & [key: SyncReadyKeysOf<T, true>]
  ): ResolvedValue<T, K, SyncReadyKeysOf<T, true>>
  has(key: string | symbol): boolean
}

type FactoryDependencyKeys<
  T extends DependenciesMap,
  L extends Lifetime
> = KnownKeys<T> & keyof AllowedDeps<T, L>

// Checking a rest parameter keeps tuple inference independent of validation.
type FactoryDependenciesCheck<T extends DependenciesMap, D extends DependencyTuple<T>> =
  RequireReadonlyDeps<D> extends never ? [readonlyDependenciesRequired: never]
    : ContainsAsyncDep<T, D> extends true ? [syncDependenciesRequired: never] : []

// Required positions outside a variadic rest can guarantee a key.
type HasFixedKey<D extends readonly PropertyKey[], K extends PropertyKey> =
  D extends readonly [infer Head, ...infer Tail extends readonly PropertyKey[]]
    ? [Head] extends [K] ? true : HasFixedKey<Tail, K>
    : D extends readonly [...infer Init extends readonly PropertyKey[], infer Last]
      ? [Last] extends [K] ? true : HasFixedKey<Init, K>
      : false

type FactorySelection<
  T extends DependenciesMap,
  D extends readonly PropertyKey[]
> = {
  [K in Extract<D[number], keyof T> as [HasFixedKey<D, K>] extends [true] ? K : never]:
    WithRequirements<T[K], never>
}

type EqualTypes<A, B> = [A] extends [B]
  ? [B] extends [A] ? true : false
  : false

type AsyncStateOf<S> = [S] extends [{readonly async: infer Mode}]
  ? [Mode] extends [true] ? 'async' : true extends Mode ? 'mixed' : 'sync'
  : never

type ScopeInputStateOf<S> = [S] extends [
  {readonly [scopeInputMarker]: true}
] ? true : false

type LazyStateOf<S> = [S] extends [
  AsyncLazySpec<unknown, infer L>
] ? readonly ['async', L]
  : [S] extends [LazySpec<unknown, infer L>]
    ? readonly ['sync', L]
    : 'plain'

type ModuleEntryState<S> = S extends DependenciesMap[keyof DependenciesMap]
  ? readonly [S['lifetime'], AsyncStateOf<S>, LazyStateOf<S>, ScopeInputStateOf<S>, NeedsScope<S>]
  : never

type ModuleVariantCompatible<Actual, Requirement> =
  Actual extends ServiceSpec<unknown, Lifetime>
    ? Requirement extends ServiceSpec<unknown, Lifetime>
      ? EqualTypes<ModuleEntryState<Actual>, ModuleEntryState<Requirement>> extends true
        ? [Actual['type']] extends [Requirement['type']]
          ? Exclude<RequirementsOf<Actual>, RequirementsOf<Requirement>> extends never
            ? true
            : false
          : false
        : false
      : false
    : false

// Every actual variant needs one requirement variant matching its state, value and readiness
type UnmatchedModuleVariants<Actual, Requirement> = Actual extends unknown
  ? true extends ModuleVariantCompatible<Actual, Requirement> ? never : Actual
  : never

type ModuleEntryCompatible<Actual, Requirement> =
  EqualTypes<ModuleEntryState<Actual>, ModuleEntryState<Requirement>> extends true
    ? [UnmatchedModuleVariants<Actual, Requirement>] extends [never] ? true : false
    : false

type MissingModuleRequirements<
  Actual extends DependenciesMap,
  Requirements extends DependenciesMap
> = Exclude<KnownKeys<Requirements>, KnownKeys<Actual>>

type IncompatibleModuleRequirements<
  Actual extends DependenciesMap,
  Requirements extends DependenciesMap
> = {
  [K in KnownKeys<Requirements> & KnownKeys<Actual>]:
    ModuleEntryCompatible<Actual[K], Requirements[K]> extends true ? never : K
}[KnownKeys<Requirements> & KnownKeys<Actual>]

type DroppedModuleRequirements<
  Requirements extends DependenciesMap,
  Graph
> = Graph extends unknown
  ? {
      [K in KnownKeys<Requirements>]: K extends keyof Graph
        ? EqualTypes<Graph[K], Requirements[K]> extends true
          ? EqualTypes<ModuleEntryState<Graph[K]>, ModuleEntryState<Requirements[K]>> extends true
            ? never
            : K
          : K
        : K
    }[KnownKeys<Requirements>]
  : never

type ModuleUseCheck<
  Actual extends DependenciesMap,
  M,
  Errors extends ModuleUseErrors<Actual, M> = ModuleUseErrors<Actual, M>
> = [Errors['dropped']] extends [never]
  ? [Errors['missing']] extends [never]
    ? [Errors['incompatible']] extends [never]
      ? [Errors['collisions']] extends [never]
        ? [Errors['nonFinite']] extends [never]
          ? [BranchDependentModuleOutputs<M>] extends [never]
            ? unknown
            : {
                readonly 'Module output keys are not registered by every branch':
                  BranchDependentModuleOutputs<M>
              }
          : {
              readonly 'Use key reservations for dynamic module outputs': Errors['nonFinite']
            }
        : {
            readonly 'Module output keys collide with the container graph':
              Errors['collisions']
          }
      : {
          readonly 'Incompatible module requirements': Errors['incompatible']
        }
    : {
        readonly 'Missing module requirements': Errors['missing']
      }
  : {
      readonly 'Module result drops requirements': Errors['dropped']
    }

type ProvidedScopeInputKeys<
  T extends DependenciesMap,
  K extends keyof T & (string | symbol)
> = {
  [P in K]: T[P] extends {readonly [scopeInputMarker]: true}
    ? [RequirementsOf<T[P]>] extends [never] ? P : never
    : never
}[K]

// Inspect only scope inputs mentioned by this module's outputs.
type RefineModuleProvides<
  Actual extends DependenciesMap,
  Provides extends DependenciesMap,
  Provided extends string | symbol = ProvidedScopeInputKeys<
    Actual,
    RequirementsOf<Provides[keyof Provides]> & keyof Actual
  >
> = Provide<Provides, Provided>

// The type-only marker carries the graph without instantiating the fluent API
type ModuleResult<G = unknown> = {readonly [moduleGraph]: (graph: never) => G}

type ModuleViewGraph<C> = C extends ModuleResult<infer G>
  ? G
  : never

type GraphCarrier<T extends DependenciesMap> =
  {readonly [receiverGraph]: (graph: never) => T} | ModuleResult<T>

/*
 * Named callbacks can use their own requirement graph. Verify that their
 * parameter accepts its module view in the calling scope.
 */
type InvalidModuleParameter<C, InScope extends boolean> = unknown extends C
  ? never
  : C extends ModuleResult<infer G extends DependenciesMap>
    ? [InScope] extends [ScopeContextOf<C>]
      ? ModuleContainer<G, ScopeContextOf<C>> extends C ? never : C
      : C
    : C

type InvalidModuleParameters<M, InScope extends boolean> = M extends (c: infer C) => ModuleResult
  ? InvalidModuleParameter<C, InScope>
  : never

type ModuleParameterCheck<M, InScope extends boolean> = [InvalidModuleParameters<M, InScope>] extends [never]
  ? unknown
  : {readonly 'Modules must accept a ModuleContainer for this scope': InvalidModuleParameters<M, InScope>}

// Compare the visible signatures of each callback, including overloads that
// differ only in their result. A union of callbacks is still checked branchwise.
// A generic signature may exhaust the walk without revealing another contract.
type DistinctModuleSignature<S, Last> = S extends readonly unknown[]
  ? EqualTypes<S, Last> extends true ? never : S
  : never

type AmbiguousModuleSignatures<M> = M extends (this: infer Receiver, ...args: infer Args) => infer Result
  ? DistinctModuleSignature<FactorySignatures<M>, [Args, Result, Receiver]>
  : never

type ModuleSignatureCheck<M> = [AmbiguousModuleSignatures<M>] extends [never]
  ? unknown
  : {readonly 'Pass a module callback with one call signature': never}

/*
 * Infer outputs from the returned view minus the requirements rather than
 * matching the generic Module alias. Check each module and output branch
 * before computing the shared output keys.
 */
type ModuleRequirementsOf<M> =
  M extends (c: infer C) => unknown ? ModuleViewGraph<C> : never

type ModuleGraphOf<M> = M extends (c: never) => infer C
  ? ModuleViewGraph<C>
  : never

type ModuleProvidesOf<M> = Pick<
  ModuleGraphOf<M>,
  Exclude<KnownKeys<ModuleGraphOf<M>>, keyof ModuleRequirementsOf<M>>
>

type ModuleReservedOutputs<M> = M extends unknown
  ? Exclude<ReservedKeys<ModuleGraphOf<M>>, ReservedKeys<ModuleRequirementsOf<M>>>
  : never

// An erased output carries no graph evidence, including during contextual inference
type ErasedModuleOutput<M> = unknown extends ModuleGraphOf<M> ? true : false

type ApplyModule<Actual extends DependenciesMap, M> = ErasedModuleOutput<M> extends true
  ? Actual
  : WithReservedKeys<
      Actual & RefineModuleProvides<Actual, ModuleProvidesOf<M>>,
      ModuleReservedOutputs<M>
    >

/*
 * Blocks inference like the built-in `NoInfer`, which needs TypeScript 5.4.
 * It keeps the explicit `use<Requirements, Provides>` overload from applying
 * unless callers write both type arguments, so inferred calls keep the checks
 * and diagnostics of the `use<M>` overload.
 */
type NoInference<T> = [T][T extends unknown ? 0 : never]

type ModuleUseErrors<Actual extends DependenciesMap, M> = M extends unknown
  ? {
      dropped: ErasedModuleOutput<M> extends true ? never : DroppedModuleRequirements<
        ModuleRequirementsOf<M>,
        ModuleGraphOf<M>
      >
      missing: MissingModuleRequirements<Actual, ModuleRequirementsOf<M>>
      incompatible: IncompatibleModuleRequirements<
        Actual,
        ModuleRequirementsOf<M>
      >
      nonFinite: ErasedModuleOutput<M> extends true ? never : NonFiniteKeys<ModuleOutputKeysOf<M>>
      collisions: ErasedModuleOutput<M> extends true
        ? never
        : OccupiedKeys<Actual> & (ModuleOutputKeysOf<M> | ModuleReservedOutputs<M>)
    }
  : never

/** Known keys added by any graph of `M`, distributed over each module. */
type ModuleOutputKeysOf<M> = M extends unknown
  ? Exclude<
      KeysOfUnion<ModuleGraphOf<M>>,
      keyof ModuleRequirementsOf<M> | PossibleRegistrationMarker
    >
  : never

/*
 * Known outputs must be uniform across module branches. A dynamic registration
 * records its candidates separately, so collision checks cover those keys
 * even when only one branch makes that registration.
 */
type BranchDependentModuleOutputs<M> = Exclude<
  ModuleOutputKeysOf<M>,
  keyof ModuleGraphOf<M>
>

declare const moduleGraph: unique symbol
declare const receiverGraph: unique symbol

type Receiver<FullAccess extends boolean = true> = FullAccess extends true
  ? {readonly [receiverGraph]: unknown}
  : unknown

type GraphReceiver<T extends DependenciesMap, FullAccess extends boolean, InScope extends boolean, Testing extends boolean> =
  FullAccess extends true
    ? {readonly [scopeContext]: InScope; readonly [receiverGraph]: (graph: T) => T} &
      (Testing extends true ? OverrideRestrictions<T> : unknown)
    : unknown

type OverrideRestrictions<T extends DependenciesMap> = {readonly [blockedOverrides]: BlockedOverrideKeys<T>}

// The return type carries reads covariantly. The parameter checks write types
// in the opposite direction, including when a module view is assigned directly.
type ModuleGraphState<T extends DependenciesMap> = {
  [K in keyof T]: K extends PossibleRegistrationMarker
    ? T[K]
    : readonly [
        ModuleEntryState<T[K]>,
        RequirementsOf<T[K]>,
        typeof erasedOverride extends KeysOfUnion<T[K]> ? never : OverrideValue<T, K>
      ]
}

/**
 * The restricted view passed to a {@link Container.use} callback. Resolve services
 * and register new ones through this view. Registration and nested modules
 * preserve the view. Use the concrete container for overrides, scope creation
 * and disposal. Closure-style factories registered through this view receive
 * a read-only resolver.
 *
 * @example
 * ```ts
 * const addLabel = (c: ModuleContainer<{config: Spec<{name: string}>}>) =>
 *   c.registerFactory('label', (r) => r.get('config').name)
 * ```
 */
export type ModuleContainer<T extends DependenciesMap, InScope extends boolean = boolean> =
  Pick<Container<T, false, false, InScope>,
    'get' | 'getAsync' | 'has' | 'registerValue' | 'registerClass' |
    'registerFactory' | 'registerAsyncFactory' | 'use' | 'declareScopeInputs'
  > &
  {
    readonly [moduleGraph]: (state: ModuleGraphState<T>) => T
    readonly [scopeContext]: InScope
  } & OverrideRestrictions<T>

interface Overrides<T extends DependenciesMap, InScope extends boolean> extends OverrideRestrictions<T> {
  /**
   * Replaces a registration in this scope before resolving its consumers.
   *
   * @param key - The registration to override.
   * @param value - The externally owned replacement value.
   * @returns The same container.
   */
  override<K extends Exclude<RegistrationKeys<T>, BlockedOverrideKeys<T>>>(
    this: GraphReceiver<T, true, InScope, true>,
    key: K & ([InScope] extends [true] ? unknown : 'scoped' extends T[K]['lifetime'] ? never : unknown),
    value: OverrideValue<T, K>
  ): this
}

/**
 * A container with runtime DI diagnostics and test overrides.
 *
 * @template T - The registered dependency graph.
 * @template InScope - Whether this container is a child scope.
 */
export type DevelopmentContainer<
  T extends DependenciesMap = Record<never, never>,
  InScope extends boolean = boolean
> = Container<T, true, true, InScope> & Overrides<T, InScope>

type BuilderResult<
  T extends DependenciesMap,
  FullAccess extends boolean,
  Testing extends boolean,
  InScope extends boolean
> = FullAccess extends true
  ? Testing extends true ? DevelopmentContainer<T, InScope> : Container<T, true, false, InScope>
  : ModuleContainer<T, InScope>

type ScopeContextOf<C> = C extends {readonly [scopeContext]: infer InScope extends boolean} ? InScope : boolean

// The common keys of these records are ready in every container branch.
type ContainerReadyKeySets<C, Sync extends boolean> = C extends GraphCarrier<infer T>
  ? Record<Sync extends true ? SyncReadyKeysOf<T, ScopeContextOf<C>> : ReadyKeysOf<T, ScopeContextOf<C>>, true>
  : Record<never, never>

// Preserve the resolver and graph key bounds for generic callers.
type ContainerReadyKeys<C, InScope extends boolean, All = C> = C extends GraphCarrier<infer T>
  ? ReadyKeysOf<T, InScope> & (string | symbol) & keyof ContainerReadyKeySets<All, false>
  : never

type ContainerSyncReadyKeys<C, InScope extends boolean, All = C> = C extends GraphCarrier<infer T>
  ? SyncReadyKeysOf<T, InScope> & (string | symbol) & keyof ContainerReadyKeySets<All, true>
  : never

interface ReadonlyFactoryReader<T extends DependenciesMap, InScope extends boolean> {
  get<const K extends PropertyKey>(
    ...args: [key: K] & [key: SyncReadyKeysOf<T, InScope>]
  ): ResolvedValue<T, K, SyncReadyKeysOf<T, InScope>>
  getAsync<const K extends PropertyKey>(
    ...args: [key: K] & [key: ReadyKeysOf<T, InScope>]
  ): Promise<Awaited<ResolvedValue<T, K, ReadyKeysOf<T, InScope>>>>
  has(key: string | symbol): boolean
}

// The singleton dependency projection already contains only root-safe entries.
type FactoryReader<T extends DependenciesMap, L extends Lifetime, InScope extends boolean> =
  ReadonlyFactoryReader<AllowedDeps<T, L>, 'singleton' extends L ? true : L extends 'scoped' ? true : InScope>

// Named modules can publish wider read types. Preserve input write types and
// erase the override capability of service outputs whose exact types are hidden.
type PublishedModuleOutputs<T extends DependenciesMap> = {
  [K in keyof T]: typeof scopeInputMarker extends KeysOfUnion<T[K]>
    ? T[K]
    : T[K] & Container.ReadOnlyModuleOutput
}

/**
 * A reusable registration unit for {@link Container.use}. Takes a container
 * exposing only `TRequirements` and returns it widened by `TProvides`.
 *
 * The actual graph may contain additional registrations. Requirements must
 * match their actual entries by service type, exact lifetime, sync/async mode,
 * managed-lazy mode, scope-input identity, readiness, and whether a child
 * scope is required. The callback remains
 * restricted to `ModuleContainer<TRequirements>`, while the result of `.use()` keeps
 * the complete actual graph and adds `TProvides`. Use `TPossibleKeys` for
 * outputs registered under a union, broad, or template-literal pattern key.
 * These keys are reserved for collision checks. Outputs may expose an interface
 * implemented by the registered services. To keep test overrides available,
 * infer the module's return type. Scope input declarations retain their write types.
 *
 * Both `TRequirements` and `TProvides` use the {@link DependenciesMap} shape.
 * Wrap a flat `{ key: ServiceType }` map in {@link SpecMap} to default every
 * entry to singleton, or write `Spec<V, 'scoped' | 'transient'>` explicitly for
 * mixed-lifetime modules.
 *
 * @template TRequirements - Registrations required by the module.
 * @template TProvides - Guaranteed registrations added by the module.
 * @template TPossibleKeys - Keys the module may register.
 *
 * @example
 * ```ts
 * import { Container, type Module, type SpecMap } from '@inferdi/inferdi'
 *
 * const fixtureMailer: Module<SpecMap<{ config: { env: string } }>, SpecMap<{ mailer: Mailer }>> =
 *   (c) => {
 *     const { env } = c.get('config')
 *     return env === 'test'
 *       ? c.registerClass('mailer', MockMailer, [])
 *       : c.registerClass('mailer', RealMailer, [])
 *   }
 *
 * new Container()
 *   .registerValue('config', { env: 'test' })
 *   .use(fixtureMailer)
 * ```
 */
export type Module<
  TRequirements extends DependenciesMap,
  TProvides extends DependenciesMap,
  TPossibleKeys extends string | symbol = never
> = (
  this: void,
  c: ModuleContainer<TRequirements>
) => [NonFiniteKeys<KeysOfUnion<TProvides>>] extends [never]
  ? ModuleContainer<WithReservedKeys<TRequirements & PublishedModuleOutputs<TProvides>, TPossibleKeys>>
  : never

type PositionalDependencyKeys<T extends DependenciesMap, L extends Lifetime> =
  readonly (FactoryDependencyKeys<T, L> | undefined)[]

type DependencyValue<T extends DependenciesMap, K> = K extends keyof T ? T[K]['type'] : undefined

type DependencyValues<T extends DependenciesMap, D extends readonly unknown[]> = {
  -readonly [I in keyof D]: DependencyValue<T, D[I]>
}

type PresentDependencyKeys<D extends readonly unknown[]> = {
  [I in keyof D]: Exclude<D[I], undefined>
}

type DependencyPositions<A extends readonly unknown[]> = {readonly [I in keyof A]: unknown}

declare const factorySignatureEnd: unique symbol
type EndSignature = (this: typeof factorySignatureEnd, end: typeof factorySignatureEnd) => void
type SignatureLimit = {readonly [factorySignatureEnd]: true}

// TypeScript infers from the last overload. Rotate the inferred signature
// to the front until reaching the sentinel, including overlapping signatures.
type FactoryOverloads<F, Seen = unknown, Steps extends unknown[] = [], Signatures = never> =
  F extends (this: infer Receiver, ...args: infer Args) => infer Value
    ? [Receiver, Args] extends [typeof factorySignatureEnd, [typeof factorySignatureEnd]] ? Signatures
      : Steps['length'] extends 32 ? SignatureLimit | Signatures
        : FactoryOverloads<
            Seen & F,
            ((this: Receiver, ...args: Args) => Value) & Seen,
            [...Steps, unknown],
            Signatures | [Args, Value, Receiver]
          >
    : never

type FactorySignatures<F> = FactoryOverloads<EndSignature & F>

type MatchingFactorySignature<Signature, Args> =
  Signature extends [infer Params, unknown, infer Receiver]
    ? void extends Receiver ? Args extends Params ? Signature : never : never
    : never

type InvalidFactoryArgs<Signature, Args> =
  Args extends unknown ? [MatchingFactorySignature<Signature, Args>] extends [never] ? Args : never : never

type FactoryValues<F, Args> =
  F extends (...args: never[]) => unknown
    ? SignatureLimit extends FactorySignatures<F> ? unknown
      : MatchingFactorySignature<FactorySignatures<F>, Args>[1]
    : never

type SelectedReader<T extends DependenciesMap, L extends Lifetime, D extends readonly PropertyKey[]> =
  FactoryResolver<FactorySelection<AllowedDeps<T, L>, D>>

// With one call signature the preceding signature is the sentinel, even
// for generic functions. Only overloads need the full signature walk.
type Overloaded<F> = F extends unknown
  ? EndSignature & F extends {
      (this: infer Receiver, ...args: infer Args): unknown
      (...args: never[]): unknown
    }
    ? [Receiver, Args] extends [typeof factorySignatureEnd, [typeof factorySignatureEnd]] ? never : F
    : never
  : never

// A standalone callback may ignore the reader. Overloads must describe
// the actual one-argument call, including when a zero-argument overload exists.
type SyncFactory<R, V, F> = F & ((this: void, c: R) => V | (
  [Overloaded<F>] extends [never] ? never : unknown
)) & ([InvalidFactory<Overloaded<F>, [R]>] extends [never] ? unknown : never)

type SyncFactoryValue<R, V, F> = [Overloaded<F>] extends [never] ? V
  : F extends (...args: never[]) => infer Result
    ? [Overloaded<F>] extends [never] ? Result : FactoryValues<F, [R]>
    : V

type FactoryValue<T extends DependenciesMap, L extends Lifetime, InScope extends boolean, V, F> =
  SyncFactoryValue<FactoryReader<T, L, InScope>, V, F>

type SelectedValue<T extends DependenciesMap, L extends Lifetime, D extends readonly PropertyKey[], V, F> =
  SyncFactoryValue<SelectedReader<T, L, D>, V, F>

type InvalidFactory<F, Args> = F extends unknown ? InvalidFactoryArgs<FactorySignatures<F>, Args> : never

// Defer validation until the supplied tuple has contextually typed the callback.
type AsyncDependenciesCheck<D extends readonly unknown[], F, Args> =
  RequireReadonlyDeps<D> extends never ? [readonlyDependenciesRequired: never]
    : RequirePresentDependencyKeys<D> extends never ? [useTupleLengthsForOmittedDependencies: never]
      : [D] extends [PresentDependencyKeys<D>]
        ? [InvalidFactory<F, Args>] extends [never] ? [] : [dependenciesMustMatchParameters: never]
        : [dependencyKeysMustBePresent: never]

type AsyncFactoryValue<T extends DependenciesMap, D extends readonly unknown[], F> =
  Awaited<FactoryValues<F, DependencyValues<T, D>>>

/*
 * Projects the constructor parameter types onto the allowed DI-map keys.
 * Prevents passing a deps key whose value is not assignable to the corresponding argument.
 * Reads the service type from `T[K]['type']`.
 */
type DepsOf<
  T extends DependenciesMap,
  A extends readonly unknown[],
  Keys extends keyof T = KnownKeys<T>
> = {
  readonly [I in keyof A]: Keys & {
    [K in keyof T]: T[K]['type'] extends A[I] ? K : never
  }[keyof T]
}

// Inspect up to eight public signatures. TS 5.2 needs shorter probes
// when a constructor has fewer signatures with optional or variadic parameters.
type ConstructorOverloads<Ctor> = Ctor extends {
  new (...args: infer A): infer V1
  new (...args: infer B): infer V2
  new (...args: infer C): infer V3
  new (...args: infer D): infer V4
  new (...args: infer E): infer V5
  new (...args: infer F): infer V6
  new (...args: infer G): infer V7
  new (...args: infer H): infer V8
} ? [A, V1] | [B, V2] | [C, V3] | [D, V4] | [E, V5] | [F, V6] | [G, V7] | [H, V8] : Ctor extends {
  new (...args: infer A): infer V1
  new (...args: infer B): infer V2
  new (...args: infer C): infer V3
  new (...args: infer D): infer V4
  new (...args: infer E): infer V5
  new (...args: infer F): infer V6
  new (...args: infer G): infer V7
} ? [A, V1] | [B, V2] | [C, V3] | [D, V4] | [E, V5] | [F, V6] | [G, V7] : Ctor extends {
  new (...args: infer A): infer V1
  new (...args: infer B): infer V2
  new (...args: infer C): infer V3
  new (...args: infer D): infer V4
  new (...args: infer E): infer V5
  new (...args: infer F): infer V6
} ? [A, V1] | [B, V2] | [C, V3] | [D, V4] | [E, V5] | [F, V6] : Ctor extends {
  new (...args: infer A): infer V1
  new (...args: infer B): infer V2
  new (...args: infer C): infer V3
  new (...args: infer D): infer V4
  new (...args: infer E): infer V5
} ? [A, V1] | [B, V2] | [C, V3] | [D, V4] | [E, V5] : Ctor extends {
  new (...args: infer A): infer V1
  new (...args: infer B): infer V2
  new (...args: infer C): infer V3
  new (...args: infer D): infer V4
} ? [A, V1] | [B, V2] | [C, V3] | [D, V4] : Ctor extends {
  new (...args: infer A): infer V1
  new (...args: infer B): infer V2
  new (...args: infer C): infer V3
} ? [A, V1] | [B, V2] | [C, V3] : Ctor extends {
  new (...args: infer A): infer V1
  new (...args: infer B): infer V2
} ? [A, V1] | [B, V2] : never

// Older compilers may fill an unmatched signature with [unknown[], unknown].
type KnownConstructorOverload<S> = S extends [infer Args, infer Value]
  ? unknown[] extends Args ? unknown extends Value ? never : S : S
  : never

type ConstructorSignatures<C> =
  | KnownConstructorOverload<ConstructorOverloads<C>>
  | (C extends new (...args: infer Args) => infer Value ? [Args, Value] : never)

type InvalidClassDependencies<T extends DependenciesMap, C, D> =
  C extends new (...args: infer A) => unknown
    ? [D] extends [DepsOf<T, A>] ? never
      : [D] extends [DepsOf<T, ConstructorSignatures<C>[0]>] ? never : C
    : C

type ConstructorResult<T extends DependenciesMap, Signature, D> =
  Signature extends [infer Args extends readonly unknown[], infer Value]
    ? D extends DepsOf<T, Args> ? Value : never
    : never

type RegisteredClass<
  T extends DependenciesMap,
  C,
  D extends DependencyTuple<T>,
  L extends Lifetime
> = ClassSpec<T, D, ConstructorResult<AllowedDeps<T, L>, ConstructorSignatures<C>, D>, L>

type ClassDependenciesCheck<T extends DependenciesMap, C, D extends readonly unknown[]> =
  RequireReadonlyDeps<D> extends never ? [readonlyDependenciesRequired: never]
    : RequirePresentDependencyKeys<D> extends never ? [useTupleLengthsForOmittedDependencies: never]
      : [InvalidClassDependencies<T, C, D>] extends [never] ? [] : [dependenciesMustMatchConstructor: never]

// Named methods keep overloads lazy and allow scope-neutral container assignments.
interface ClassRegistration<
  T extends DependenciesMap,
  FullAccess extends boolean,
  Testing extends boolean,
  InScope extends boolean
> {
  register<
    const K extends string | symbol,
    V,
    A extends readonly unknown[],
    const D extends PositionalDependencyKeys<T, 'singleton'> = DepsOf<AllowedDeps<T, 'singleton'>, A, FactoryDependencyKeys<T, 'singleton'>>,
    C extends new (...args: never[]) => unknown = new (...args: A) => V
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    Ctor: C,
    deps: D,
    lifetime?: undefined,
    ...check: ClassDependenciesCheck<AllowedDeps<T, 'singleton'>, C, D>
  ): BuilderResult<
    AddRegistration<T, K, WithDependencies<RegisteredClass<T, C, D, 'singleton'>, T, D>>, FullAccess, Testing, InScope
  >

  register<
    const K extends string | symbol,
    V,
    A extends readonly unknown[],
    const L extends Lifetime | undefined,
    const D extends PositionalDependencyKeys<T, DefaultLifetime<L>> = DepsOf<AllowedDeps<T, DefaultLifetime<L>>, A, FactoryDependencyKeys<T, DefaultLifetime<L>>>,
    C extends new (...args: never[]) => unknown = new (...args: A) => V
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    Ctor: C,
    deps: D,
    lifetime: L,
    ...check: ClassDependenciesCheck<AllowedDeps<T, DefaultLifetime<L>>, C, D>
  ): BuilderResult<
    AddRegistration<T, K, WithDependencies<RegisteredClass<T, C, D, DefaultLifetime<L>>, T, D>>, FullAccess, Testing, InScope
  >

  register<
    const K extends string | symbol,
    V,
    A extends readonly unknown[],
    const LK extends string | symbol,
    const D extends PositionalDependencyKeys<T, 'singleton'> = DepsOf<AllowedDeps<T, 'singleton'>, A, FactoryDependencyKeys<T, 'singleton'>>,
    C extends new (...args: never[]) => unknown = new (...args: A) => V
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    Ctor: C,
    deps: D,
    lifetime: undefined,
    lazyKey: LK & NoKeyOverlap<LK, OccupiedKeys<T> | K>,
    ...check: ClassDependenciesCheck<AllowedDeps<T, 'singleton'>, C, D>
  ): BuilderResult<
    AddRegistrationWithLazy<
      T,
      K,
      WithDependencies<RegisteredClass<T, C, D, 'singleton'>, T, D>,
      LK,
      WithDependencies<
        LazyCompanion<RegisteredClass<T, C, D, 'singleton'>>,
        T,
        D
      >
    >,
    FullAccess, Testing, InScope
  >

  register<
    const K extends string | symbol,
    V,
    A extends readonly unknown[],
    const L extends Lifetime | undefined,
    const LK extends string | symbol,
    const D extends PositionalDependencyKeys<T, DefaultLifetime<L>> = DepsOf<AllowedDeps<T, DefaultLifetime<L>>, A, FactoryDependencyKeys<T, DefaultLifetime<L>>>,
    C extends new (...args: never[]) => unknown = new (...args: A) => V
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    Ctor: C,
    deps: D,
    lifetime: L,
    lazyKey: LK & NoKeyOverlap<LK, OccupiedKeys<T> | K>,
    ...check: ClassDependenciesCheck<AllowedDeps<T, DefaultLifetime<L>>, C, D>
  ): BuilderResult<
    AddRegistrationWithLazy<
      T,
      K,
      WithDependencies<RegisteredClass<T, C, D, DefaultLifetime<L>>, T, D>,
      LK,
      WithDependencies<LazyCompanion<RegisteredClass<T, C, D, DefaultLifetime<L>>>, T, D>
    >,
    FullAccess, Testing, InScope
  >
}

type AsyncFactoryOptions =
  | readonly [lifetime?: Lifetime | undefined]
  | readonly [lifetime: Lifetime | undefined, lazyKey: string | symbol]

type ExplicitAsyncOptions<L extends Lifetime | undefined, LK extends string | symbol> =
  [LK] extends [never]
    ? undefined extends L ? [lifetime?: L] : [lifetime: L]
    : [lifetime: L, lazyKey: LK]

type AsyncFactoryWithOptions<
  T extends DependenciesMap,
  D extends DependencyTuple<T>,
  F,
  K extends string | symbol,
  Options extends AsyncFactoryOptions
> = Options extends readonly [Lifetime | undefined, infer LK extends string | symbol]
  ? AddRegistrationWithLazy<
      T,
      K,
      WithDependencies<AsyncSpec<AsyncFactoryValue<T, D, F>, DefaultLifetime<Options[0]>>, T, D>,
      LK,
      WithDependencies<AsyncLazySpec<AsyncFactoryValue<T, D, F>, DefaultLifetime<Options[0]>>, T, D>
    >
  : AddRegistration<T, K, WithDependencies<AsyncSpec<AsyncFactoryValue<T, D, F>, DefaultLifetime<Options[0]>>, T, D>>

type AsyncOptionsDependenciesCheck<
  T extends DependenciesMap,
  D extends DependencyTuple<T>,
  F,
  Options extends AsyncFactoryOptions
> = [D] extends [PositionalDependencyKeys<T, DefaultLifetime<Options[0]>>]
  ? AsyncDependenciesCheck<D, F, DependencyValues<T, D>>
  : [dependenciesMustMatchLifetime: never]

interface AsyncFactoryRegistration<
  T extends DependenciesMap,
  FullAccess extends boolean,
  Testing extends boolean,
  InScope extends boolean
> {
  register<
    const K extends string | symbol,
    const D extends PositionalDependencyKeys<T, 'singleton'>,
    F extends (this: void, ...args: DependencyValues<T, D>) => unknown
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    factory: F,
    deps: D,
    lifetime?: undefined,
    ...check: AsyncDependenciesCheck<D, F, DependencyValues<T, D>>
  ): BuilderResult<
    AddRegistration<T, K, WithDependencies<AsyncSpec<AsyncFactoryValue<T, D, F>, 'singleton'>, T, D>>, FullAccess, Testing, InScope
  >

  register<
    const K extends string | symbol,
    const L extends Lifetime | undefined,
    const D extends PositionalDependencyKeys<T, DefaultLifetime<L>>,
    F extends (this: void, ...args: DependencyValues<T, D>) => unknown
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    factory: F,
    deps: D,
    lifetime: L,
    ...check: AsyncDependenciesCheck<D, F, DependencyValues<T, D>>
  ): BuilderResult<
    AddRegistration<T, K, WithDependencies<AsyncSpec<AsyncFactoryValue<T, D, F>, DefaultLifetime<L>>, T, D>>, FullAccess, Testing, InScope
  >

  register<
    const K extends string | symbol,
    const LK extends string | symbol,
    const D extends PositionalDependencyKeys<T, 'singleton'>,
    F extends (this: void, ...args: DependencyValues<T, D>) => unknown
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    factory: F,
    deps: D,
    lifetime: undefined,
    lazyKey: LK & NoKeyOverlap<LK, OccupiedKeys<T> | K>,
    ...check: AsyncDependenciesCheck<D, F, DependencyValues<T, D>>
  ): BuilderResult<
    AddRegistrationWithLazy<
      T,
      K,
      WithDependencies<AsyncSpec<AsyncFactoryValue<T, D, F>, 'singleton'>, T, D>,
      LK,
      WithDependencies<AsyncLazySpec<AsyncFactoryValue<T, D, F>, 'singleton'>, T, D>
    >,
    FullAccess, Testing, InScope
  >

  register<
    const K extends string | symbol,
    const L extends Lifetime | undefined,
    const LK extends string | symbol,
    const D extends PositionalDependencyKeys<T, DefaultLifetime<L>>,
    F extends (this: void, ...args: DependencyValues<T, D>) => unknown
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    factory: F,
    deps: D,
    lifetime: L,
    lazyKey: LK & NoKeyOverlap<LK, OccupiedKeys<T> | K>,
    ...check: AsyncDependenciesCheck<D, F, DependencyValues<T, D>>
  ): BuilderResult<
    AddRegistrationWithLazy<
      T,
      K,
      WithDependencies<AsyncSpec<AsyncFactoryValue<T, D, F>, DefaultLifetime<L>>, T, D>,
      LK,
      WithDependencies<AsyncLazySpec<AsyncFactoryValue<T, D, F>, DefaultLifetime<L>>, T, D>
    >,
    FullAccess, Testing, InScope
  >

  // Infer the trailing tuple. Explicit lifetime and lazy-key type arguments
  // default it to a tuple that requires the corresponding runtime arguments.
  register<
    const K extends string | symbol,
    const D extends PositionalDependencyKeys<T, 'transient'>,
    F extends (this: void, ...args: never[]) => unknown,
    const L extends Lifetime | undefined = undefined,
    const LK extends string | symbol = never,
    const Options extends AsyncFactoryOptions = ExplicitAsyncOptions<L, LK>
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    factory: F,
    deps: D,
    ...options: Options & NoInference<
      NoKeyOverlap<Extract<Options[1], string | symbol>, OccupiedKeys<T> | K> &
      (AsyncOptionsDependenciesCheck<T, D, F, Options> extends [] ? unknown : never)
    >
  ): BuilderResult<AsyncFactoryWithOptions<T, D, F, K, Options>, FullAccess, Testing, InScope>

}

/**
 * A type-safe, fluent dependency-injection container with scopes, lazy
 * injection, lifetime guards, and explicit resource management.
 *
 * Each `register*` call returns the same container with its type parameter `T`
 * widened by the new key — letting `.get(key)` return the precisely typed
 * service. A fresh container starts empty (`T = Record<never, never>`), so
 * `.get('anything')` is rejected at compile time until the key is registered.
 *
 * **Lifetimes**
 * - `singleton` (default) — one instance per owning container.
 * - `scoped` — one instance per `createScope()` child.
 * - `transient` — a new instance for every resolve. Caller-owned, never disposed.
 *
 * **Compile-time lifetime guard.** Each entry in `T` carries its lifetime via
 * {@link Spec}. The container passed to a `registerFactory((c) => ...)` body
 * is structurally narrowed via `AllowedDeps<T, L>` so that the only `.get(...)`
 * keys visible inside a singleton factory are singletons and singleton-target
 * `Lazy`/`AsyncLazy` companions.
 * `registerClass(_, _, deps, lifetime)` enforces the same constraint on its `deps`
 * tuple. The development runtime also reports observable lifetime violations.
 *
 * **Registration keys.** A literal or unique symbol adds a known entry. A
 * union, broad, or template-literal pattern key reserves all possible values
 * against later registrations. Only known entries can be used as dependencies
 * or resolved. A primary key and its lazy companion are classified separately.
 *
 * **Declarative async graph.** {@link Container.registerAsyncFactory} stores a
 * final service type in {@link AsyncSpec}; dependent classes inherit async
 * status and resolve through {@link Container.getAsync}. Sync registrations
 * keep using {@link Container.get} and its one-lookup cache-hit path.
 *
 * **Resource management.** `Container` itself implements `Symbol.dispose` and
 * `Symbol.asyncDispose`, so it composes with `using` / `await using`. Owned
 * instances are torn down in reverse-creation (LIFO) order; multiple disposer
 * failures are surfaced as a single `AggregateError`.
 *
 * @template T - The map of registered keys to {@link Spec} or {@link AsyncSpec}
 *               entries. Fluent `register*` methods accumulate it.
 *
 * @example
 * ```ts
 * import { Container } from '@inferdi/inferdi'
 *
 * class Logger { log(msg: string) { console.log(msg) } }
 * class UserRepo { constructor(private readonly logger: Logger) {} }
 *
 * const c = new Container()
 *   .registerClass('logger', Logger, [])
 *   .registerClass('userRepo', UserRepo, ['logger'])
 *
 * c.get('userRepo')  // ← typed as UserRepo
 * ```
 */
export declare class Container<
  T extends DependenciesMap = Record<never, never>,
  FullAccess extends boolean = true,
  Testing extends boolean = false,
  InScope extends boolean = boolean
> {
  /** Type marker indicating whether this container is a child scope. */
  readonly [scopeContext]: InScope
  /** Type marker preserving the exact graph on method receivers. */
  readonly [receiverGraph]: (graph: T) => T

  /** Type-only: keeps `T` invariant in published declarations. */
  protected readonly graphVariance?: (graph: T, fullAccess: FullAccess) => [T, FullAccess]

  /** Creates an empty root container. */
  public constructor(...args:
    [T] extends [never] ? [unavailable: never]
      : [KeysOfUnion<T>] extends [never]
        ? EqualTypes<FullAccess, true> extends true
          ? EqualTypes<Testing, false> extends true
            ? false extends InScope ? [] : [unavailable: never]
            : [unavailable: never]
          : [unavailable: never]
        : [unavailable: never]
  )

  /**
   * Declares external values that may be supplied when opening child scopes.
   * The declaration is type-only: it does not register values or mutate this
   * container. Call {@link Container.createScope} with any required subset to
   * make those inputs and their dependent services ready in the new child.
   *
   * @template Inputs - The keys and value types available for child scopes.
   * @returns The same container typed with the declared inputs.
   *
   * @example
   * ```ts
   * const root = new Container()
   *   .declareScopeInputs<{
   *     request: RequestContext
   *     auth: AuthContext
   *   }>()
   *
   * const publicScope = root.createScope({request})
   * const authenticatedScope = publicScope.createScope({auth})
   * ```
   */
  public declareScopeInputs<Inputs extends object>(
    this: BuilderResult<T, FullAccess, Testing, InScope> & ScopeInputDeclarationCheck<T, Inputs>
  ): BuilderResult<T & ScopeInputMap<Inputs>, FullAccess, Testing, InScope>

  /**
   * Registers a class constructor under a specific key.
   *
   * The container automatically infers the created type and adds it to the
   * container's registry. The compiler strictly checks that the readonly `deps` tuple
   * precisely matches the constructor's arguments by both type and position,
   * **and** that every dep is a legal lifetime for the target `lifetime` — a
   * singleton target only accepts singleton deps or singleton-target lazy companions.
   * Passing a `lazyKey` additionally registers a companion under that key. A
   * sync class gets `Lazy<V>`, an async-propagated class gets `AsyncLazy<V>`,
   * and a tuple that can select either mode produces
   * `Lazy<V> | AsyncLazy<V>`.
   * With `exactOptionalPropertyTypes` off, represent omitted dependencies
   * with a union of tuples of different lengths. Each present element must be a key.
   * Type checking considers up to the last eight public constructor overloads.
   *
   * @template K - The string-or-symbol key to register the class under. Must not be already registered.
   * @template V - The instance type created by the constructor.
   * @template A - The tuple of constructor argument types.
   * @template L - The literal {@link Lifetime} of this registration.
   * @template LK - The string-or-symbol key for the optional lazy companion.
   *
   * @param key - The unique string-or-symbol identifier for this dependency.
   * @param Ctor - The class constructor to instantiate.
   * @param deps - A tuple of dependency keys that map positionally to the constructor's parameters.
   * @param lifetime - The lifetime of the instance: `'singleton'` (default), `'scoped'`, or `'transient'`.
   * @param lazyKey - Optional companion key (string or symbol). When provided, registers a
   *                  mode-matched wrapper under that key. Must differ from `key` and
   *                  from any already-registered key.
   * @returns The same container with the newly registered keys in its type.
   * @throws If disposed or a registration key is already visible in development.
   *
   * @example
   * ```ts
   * class UserRepo { constructor(private readonly logger: Logger, private readonly dsn: string) {} }
   *
   * new Container()
   *   .registerValue('dsn', 'postgres://localhost')
   *   .registerClass('logger', Logger, [])
   *   .registerClass('userRepo', UserRepo, ['logger', 'dsn'])
   *
   * // Lazy companion under an explicit key:
   * const DB: unique symbol = Symbol('db') as unique symbol
   * const DB_LAZY: unique symbol = Symbol('dbLazy') as unique symbol
   * new Container().registerClass(DB, PgPool, [], 'singleton', DB_LAZY)
   * ```
   */
  public registerClass: ClassRegistration<T, FullAccess, Testing, InScope>['register']

  /**
   * Registers a factory function under a specific key.
   *
   * The type `V` is inferred from the factory's return value and is automatically
   * added to the container's map. The factory receives a read-only resolver
   * narrowed for the chosen lifetime and scope. Inside a
   * singleton factory only singleton keys and singleton-target `Lazy` / `AsyncLazy`
   * companions are visible to `.get(...)`, so a leak of scoped/transient state into
   * a singleton is a TypeScript error rather than a runtime exception.
   * Passing a `lazyKey` additionally registers a `Lazy<V>` wrapper under that
   * companion identifier, with the same lifetime-preserving behavior as
   * {@link Container.registerClass}.
   *
   * A factory that reads scope inputs must use the deps-aware overload:
   * `registerFactory(key, factory, deps, lifetime)`. The tuple declares type-level
   * edges and limits the callback to keys present in every possible tuple. InferDI
   * does not resolve the tuple into callback arguments at runtime.
   *
   * @template K - The string-or-symbol key to register the factory under. Must not be already registered.
   * @template V - The return type of the factory.
   * @template L - The literal {@link Lifetime} of this registration.
   * @template LK - The string-or-symbol companion key for the optional `Lazy<V>` wrapper.
   *
   * @param key - The unique string-or-symbol identifier for this dependency.
   * @param factory - A function that reads from the resolver and returns the instance.
   * @param deps - Optional dependency keys that declare type-level edges and narrow the resolver.
   * @param lifetime - The lifetime of the instance: `'singleton'` (default), `'scoped'`, or `'transient'`.
   * @param lazyKey - Optional companion key (string or symbol). When provided, registers a
   *                  `Lazy<V>` wrapper under that key. Must differ from `key` and from any
   *                  already-registered key.
   * @returns The same container with the newly registered keys in its type.
   * @throws If disposed or a registration key is already visible in development.
   *
   * @example
   * ```ts
   * import { Pool } from 'pg'
   *
   * new Container()
   *   .registerValue('config', { dsn: 'postgres://...', poolSize: 10 })
   *   .registerFactory('pgPool', (c) => {
   *     const { dsn, poolSize } = c.get('config')
   *     return new Pool({ connectionString: dsn, max: poolSize })
   *   })
   * ```
   *
   * @example
   * ```ts
   * // registerFactory keeps a returned Promise as the sync service value.
   * // Use registerAsyncFactory when dependent classes should receive the
   * // resolved service and the graph should expose its final type.
   * const c = new Container()
   *   .registerValue('dsn', 'postgres://localhost/app')
   *   .registerFactory('db', async (c) => {
   *     const pool = new Pool({ connectionString: c.get('dsn') })
   *     await pool.connect()
   *     return pool
   *   })
   * const db = await c.get('db')
   * ```
   *
   * @example
   * ```ts
   * const root = new Container()
   *   .declareScopeInputs<{auth: AuthContext}>()
   *   .registerFactory(
   *     'userId',
   *     (c) => c.get('auth').userId,
   *     ['auth'],
   *     'scoped'
   *   )
   * ```
   */
  public registerFactory<
    const K extends string | symbol,
    V,
    F = unknown
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    factory: SyncFactory<FactoryReader<T, 'singleton', InScope>, V, F>,
    lifetime?: undefined
  ): BuilderResult<
    AddRegistration<T, K, Spec<FactoryValue<T, 'singleton', InScope, V, F>, 'singleton'>>,
    FullAccess, Testing, InScope
  >

  /**
   * Registers a synchronous factory with an explicit lifetime.
   *
   * @param key - The registration key.
   * @param factory - The function that creates the service.
   * @param lifetime - The service lifetime, defaulting to singleton.
   * @returns The same container typed with the new registrations.
   */
  public registerFactory<
    const K extends string | symbol,
    V,
    const L extends Lifetime | undefined,
    F = unknown
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    factory: SyncFactory<FactoryReader<T, DefaultLifetime<L>, InScope>, V, F>,
    lifetime: L
  ): BuilderResult<
    AddRegistration<T, K, Spec<FactoryValue<T, DefaultLifetime<L>, InScope, V, F>, DefaultLifetime<L>>>,
    FullAccess, Testing, InScope
  >

  /**
   * Registers a synchronous factory and a managed lazy companion.
   *
   * @param key - The registration key.
   * @param factory - The function that creates the service.
   * @param lifetime - The service lifetime, defaulting to singleton.
   * @param lazyKey - The key for the managed lazy companion.
   * @returns The same container typed with the new registrations.
   */
  public registerFactory<
    const K extends string | symbol,
    V,
    const L extends Lifetime | undefined,
    const LK extends string | symbol,
    F = unknown
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    factory: SyncFactory<FactoryReader<T, DefaultLifetime<L>, InScope>, V, F>,
    lifetime: L,
    lazyKey: LK & NoKeyOverlap<LK, OccupiedKeys<T> | K>
  ): BuilderResult<
    AddRegistrationWithLazy<
      T, K, Spec<FactoryValue<T, DefaultLifetime<L>, InScope, V, F>, DefaultLifetime<L>>,
      LK, LazySpec<FactoryValue<T, DefaultLifetime<L>, InScope, V, F>, DefaultLifetime<L>>
    >,
    FullAccess, Testing, InScope
  >

  /**
   * Registers a singleton factory with declared dependency keys.
   *
   * @param key - The registration key.
   * @param factory - The function that creates the service.
   * @param deps - The dependency keys available to the factory.
   * @param lifetime - The service lifetime, defaulting to singleton.
   * @returns The same container typed with the new registrations.
   */
  public registerFactory<
    const K extends string | symbol,
    V,
    const D extends readonly FactoryDependencyKeys<T, 'singleton'>[],
    F = unknown
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    factory: SyncFactory<SelectedReader<T, 'singleton', D>, V, F>,
    deps: D,
    lifetime?: undefined,
    ...check: FactoryDependenciesCheck<T, D>
  ): BuilderResult<
    AddRegistration<T, K, WithDependencies<Spec<SelectedValue<T, 'singleton', D, V, F>, 'singleton'>, T, D>>,
    FullAccess, Testing, InScope
  >

  /**
   * Registers a synchronous factory with declared dependencies and an explicit lifetime.
   *
   * @param key - The registration key.
   * @param factory - The function that creates the service.
   * @param deps - The dependency keys available to the factory.
   * @param lifetime - The service lifetime, defaulting to singleton.
   * @returns The same container typed with the new registrations.
   */
  public registerFactory<
    const K extends string | symbol,
    V,
    const L extends Lifetime | undefined,
    const D extends readonly FactoryDependencyKeys<T, DefaultLifetime<L>>[],
    F = unknown
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    factory: SyncFactory<SelectedReader<T, DefaultLifetime<L>, D>, V, F>,
    deps: D,
    lifetime: L,
    ...check: FactoryDependenciesCheck<T, D>
  ): BuilderResult<
    AddRegistration<T, K, WithDependencies<Spec<SelectedValue<T, DefaultLifetime<L>, D, V, F>, DefaultLifetime<L>>, T, D>>,
    FullAccess, Testing, InScope
  >

  /**
   * Registers a synchronous factory with declared dependencies and a managed lazy companion.
   *
   * @param key - The registration key.
   * @param factory - The function that creates the service.
   * @param deps - The dependency keys available to the factory.
   * @param lifetime - The service lifetime, defaulting to singleton.
   * @param lazyKey - The key for the managed lazy companion.
   * @returns The same container typed with the new registrations.
   */
  public registerFactory<
    const K extends string | symbol,
    V,
    const L extends Lifetime | undefined,
    const LK extends string | symbol,
    const D extends readonly FactoryDependencyKeys<T, DefaultLifetime<L>>[],
    F = unknown
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    factory: SyncFactory<SelectedReader<T, DefaultLifetime<L>, D>, V, F>,
    deps: D,
    lifetime: L,
    lazyKey: LK & NoKeyOverlap<LK, OccupiedKeys<T> | K>,
    ...check: FactoryDependenciesCheck<T, D>
  ): BuilderResult<
    AddRegistrationWithLazy<
      T,
      K,
      WithDependencies<Spec<SelectedValue<T, DefaultLifetime<L>, D, V, F>, DefaultLifetime<L>>, T, D>,
      LK,
      WithDependencies<LazySpec<SelectedValue<T, DefaultLifetime<L>, D, V, F>, DefaultLifetime<L>>, T, D>
    >,
    FullAccess, Testing, InScope
  >

  /**
   * Registers a declarative async factory with positional dependencies. The
   * type-level graph stores the final service type, while singleton and scoped
   * registrations cache one native Promise for single-flight initialization.
   * Async dependencies are awaited before the factory runs; ordinary
   * Promise-valued sync registrations are passed through unchanged.
   * Passing a fifth `lazyKey` registers an {@link AsyncLazy} companion whose
   * `.get()` resolves through the container and therefore preserves target
   * lifetime, single-flight, overrides, and captured-scope behavior.
   *
   * The readonly `deps` tuple supplies the types of inline callback parameters.
   * The container snapshots the tuple and classifies its async positions at
   * registration. With `exactOptionalPropertyTypes` off,
   * use a union of tuple lengths for optional dependencies.
   *
   * @example
   * ```ts
   * const c = new Container()
   *   .registerValue('config', {url: 'postgres://localhost/app'})
   *   .registerAsyncFactory(
   *     'db',
   *     async config => Database.connect(config.url),
   *     ['config']
   *   )
   *
   * const db = await c.getAsync('db')
   * ```
   */
  public registerAsyncFactory: AsyncFactoryRegistration<T, FullAccess, Testing, InScope>['register']

  /**
   * Registers a ready-made static value under a specific key.
   *
   * The container treats this value as **externally owned** — it does not enter
   * the teardown queue and `dispose()` will not be called on it during shutdown.
   * Use this for primitives, configs, and pre-constructed objects whose lifecycle
   * you manage outside the container.
   *
   * Values are recorded with `lifetime: 'singleton'` in the type-level registry,
   * which means they are legal dependencies of singletons, scopeds, and
   * transients alike.
   *
   * @template K - The string-or-symbol key to register the value under. Must not be already registered.
   * @template V - The type of the value being registered (inferred).
   *
   * @param key - The unique string-or-symbol identifier for this dependency.
   * @param value - The static value to register.
   * @returns The same container with the new key in its type.
   * @throws If disposed or a registration key is already visible in development.
   *
   * @example
   * ```ts
   * new Container()
   *   .registerValue('config', { port: 8080, env: 'production' as const })
   *   .registerValue('startedAt', Date.now())
   * ```
   */
  public registerValue<const K extends string | symbol, const V>(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    key: K & NoKeyOverlap<K, OccupiedKeys<T>>,
    value: V
  ): BuilderResult<AddRegistration<T, K, Spec<V, 'singleton'>>, FullAccess, Testing, InScope>

  /**
   * Applies a registration module (or inline configuration function) on top of
   * the current container.
   *
   * Returns a container extended with the module's newly registered keys. Useful
   * for grouping registrations into reusable chunks or reading already-registered
   * values to decide what to register next. Every branch must contribute the
   * same known output keys. Possible registration keys are reserved for
   * collision checks across all branches.
   * Pass a callback with a single graph contract. Inferred calls and calls
   * with the callback type supplied explicitly reject visible signatures with
   * different contracts. Supplying requirements and outputs directly checks
   * assignability to that signature. Use an unambiguous callback in that form.
   *
   * @param fn - A module function that registers on and returns its module view.
   * @returns The same container typed with the previous and new registrations.
   * @throws If the module returns a different container. Prior registrations remain in place.
   * @throws On overrides or input provision in the tree during the callback.
   *
   * @example
   * ```ts
   * const c = new Container()
   *   .registerValue('config', { port: 8080 })
   *   .use((c) => {
   *     const port = c.get('config').port
   *     return port === 8080
   *       ? c.registerClass('server', HttpServer, [])
   *       : c.registerClass('server', HttpsServer, [])
   *   })
   * ```
   */
  public use<M extends (this: void, c: ModuleContainer<T, InScope>) => ModuleResult>(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    fn: M & ModuleSignatureCheck<M> & ModuleParameterCheck<M, InScope> & ModuleUseCheck<T, M>
  ): BuilderResult<ApplyModule<T, M>, FullAccess, Testing, InScope>
  /**
   * Applies a module with an explicitly typed view.
   *
   * @param fn - The module callback.
   * @returns The same container typed with the module outputs.
   */
  public use<M extends (this: void, c: never) => ModuleResult>(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    fn: M & ModuleSignatureCheck<M> & ModuleParameterCheck<M, InScope> & ModuleUseCheck<T, M>
  ): BuilderResult<ApplyModule<T, M>, FullAccess, Testing, InScope>
  /**
   * Applies a module with explicit requirements and output types.
   *
   * @param fn - The module matching the specified graph contract.
   * @returns The same container typed with the module outputs.
   */
  public use<
    Requirements extends DependenciesMap,
    Provides extends DependenciesMap,
    PossibleKeys extends string | symbol = never
  >(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    fn: Module<NoInference<Requirements>, NoInference<Provides>, NoInference<PossibleKeys>> &
      ModuleUseCheck<T, Module<Requirements, Provides, PossibleKeys>>
  ): BuilderResult<ApplyModule<T, Module<Requirements, Provides, PossibleKeys>>, FullAccess, Testing, InScope>

  /**
   * Creates a child scope that inherits every registration from this container.
   * Resolutions through the child cache `scoped` services per-scope; singletons
   * remain on their owning container; transients stay caller-owned.
   * Declared scope inputs may be supplied as a partial record. A nested child
   * inherits inputs already supplied to its parent and may add missing inputs.
   * Pass own enumerable input properties. They are shallow-snapshotted into
   * the child cache and remain application-owned.
   *
   * Each scope owns the instances it creates and disposes them when the scope
   * itself is disposed (`using` / `await using` / explicit `.dispose()`).
   *
   * @throws {Error} If this container has already been disposed.
   * @throws {Error} If a supplied key is already registered.
   * @param inputs - Missing scope inputs to provide on the new child.
   * @returns A new child container with an isolated cache and the provided
   *          input requirements removed from its type-state.
   *
   * @example
   * ```ts
   * async function handle(req: Request) {
   *   await using scope = root.createScope()
   *   const ctx = scope.get('reqCtx')   // cached on this scope only
   * }
   * ```
   */
  public createScope<const K extends MissingInputKeys<T>, const Inputs extends object>(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    inputs: Inputs & NoExtraKeys<NoInference<Inputs>, K> & {
      [P in K]: InputValues<T>[P]
    }
  ): BuilderResult<ProvideScopeInputs<T, Inputs & Record<K, unknown>>, FullAccess, Testing, true>
  /**
   * Opens a child scope and supplies a subset of its missing inputs.
   *
   * @param inputs - The externally owned input values to supply.
   * @returns The new child scope with the supplied inputs available.
   */
  public createScope<const Inputs extends object & Partial<InputValues<T>>>(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    inputs: Inputs & NoExtraKeys<NoInference<Inputs>, MissingInputKeys<T>>,
    ...check: [InvalidInputValues<NoInference<Inputs>, InputValues<T>>] extends [never]
      ? []
      : [invalidInputValues: never]
  ): BuilderResult<ProvideScopeInputs<T, Inputs>, FullAccess, Testing, true>
  /**
   * Opens a child scope with the parent's registrations and inputs.
   *
   * @returns The new child scope.
   */
  public createScope(this: GraphReceiver<T, FullAccess, InScope, Testing>): BuilderResult<T, FullAccess, Testing, true>

  /**
   * Resolves a ready synchronous registration. Services that require a scope
   * become available on a child created with `createScope()`.
   *
   * @template K - A synchronous key ready in this container.
   * @param key - The registration key to resolve.
   * @returns The resolved service. Each call returns a fresh instance for
   *          `transient`; the cached instance for `singleton` and `scoped`.
   * @throws {Error} If the container is disposed.
   * @throws {Error} If the key is not registered (`Key "..." not found`).
   * @throws {Error} In development on a circular dependency
   *                 (`Circular dependency detected: a -> b -> a ...`).
   * @throws {Error} In development on a lifetime violation
   *                 (`Singleton "..." cannot depend on scoped "..."`).
   */
  public get<const K extends PropertyKey>(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    ...args: [key: K] & [key: SyncReadyKeysOf<T, InScope> | AsyncReadError<T, InScope, K>]
  ): ResolvedValue<T, K, SyncReadyKeysOf<T, InScope>>

  /**
   * Resolves a ready sync or declarative async registration and always returns
   * a Promise. Synchronous lookup, cycle, lifetime, and disposal failures are
   * converted into rejections. Promise-valued sync services follow ordinary
   * JavaScript await semantics at this top-level boundary.
   *
   * @param key - The ready registration key to resolve.
   * @returns A Promise for the resolved service.
   *
   * @example
   * ```ts
   * const c = new Container()
   *   .registerAsyncFactory('db', loadDatabase, [])
   *
   * const db = await c.getAsync('db')
   * ```
   */
  public getAsync<const K extends PropertyKey>(
    this: GraphReceiver<T, FullAccess, InScope, Testing>,
    ...args: [key: K] & [key: ReadyKeysOf<T, InScope>]
  ): Promise<Awaited<ResolvedValue<T, K, ReadyKeysOf<T, InScope>>>>

  /**
   * Reports whether a runtime registration is visible in this container or an
   * ancestor. A disposed container reports false for every key. TypeScript keys,
   * readiness and async mode follow the container's declared graph.
   *
   * @param key - The registration key to check.
   * @returns Whether the key has a visible registration.
   */
  public has(this: Receiver<FullAccess>, key: string | symbol): boolean

  /** Whether this container has been disposed. */
  public get disposed(): boolean

  /**
   * Disposes cached instances owned by this container in reverse creation order.
   *
   * @returns A Promise that settles when teardown finishes.
   */
  public dispose(this: Receiver): Promise<void>

  /**
   * Disposes this container through the asynchronous disposal protocol.
   *
   * @returns A Promise that settles when teardown finishes.
   */
  public [Symbol.asyncDispose](this: Receiver): Promise<void>

  /** Disposes this container through the synchronous disposal protocol. */
  public [Symbol.dispose](this: Receiver): void
}

/**
 * Declaration merging — attaches helper types to the class as a namespace.
 * Contains utility types for extracting and unwrapping the dependency map
 * from a fully-built container.
 */
export namespace Container {
  /** Type metadata for a published service whose override type was erased. */
  export interface ReadOnlyModuleOutput {
    /** Type marker for an output with erased override capabilities. */
    readonly [erasedOverride]?: never
  }

  /**
   * Type metadata carried by inferred declarations for dynamic registrations.
   * Candidate keys are stored as a union to preserve their exact domains.
   */
  export type KeyReservation<K extends string | symbol> = {
    readonly [possibleRegistrationMarker]: Spec<never> & {readonly keys: K}
  }

  /**
   * Extracts the keys currently resolvable through {@link Container.getAsync}.
   * For a union of containers, each key must be ready in every branch.
   * Use it when writing generic resolver helpers for graphs that may contain
   * scope inputs that have not been provided yet.
   *
   * @example
   * ```ts
   * function resolve<
   *   T extends DependenciesMap,
 *   InScope extends boolean,
 *   K extends Container.ReadyKeys<Container<T, true, false, InScope>>
 * >(container: Container<T, true, false, InScope>, key: K) {
   *   return container.getAsync(key)
   * }
   * ```
   */
  export type ReadyKeys<C> = ContainerReadyKeys<C, ScopeContextOf<C>>

  /**
   * Extracts ready synchronous keys accepted by {@link Container.get}. Async
   * registrations and entries unavailable in this container's scope are excluded.
   * For a union of containers, each key must be ready and synchronous in every branch.
   *
   * @example
   * ```ts
   * function resolveSync<
   *   T extends DependenciesMap,
 *   InScope extends boolean,
 *   K extends Container.SyncReadyKeys<Container<T, true, false, InScope>>
 * >(container: Container<T, true, false, InScope>, key: K) {
   *   return container.get(key)
   * }
   * ```
   */
  export type SyncReadyKeys<C> = ContainerSyncReadyKeys<C, ScopeContextOf<C>>

  /**
   * Extracts the registered key map from a fully-built container type as a
   * **flat** `{ key: ServiceType }` view — the lifetime from each {@link Spec}
   * is unwrapped so downstream consumers (handlers, mocks, test fixtures) see
   * the same shape they always did.
   *
   * @template C - A `Container<T>` type, typically obtained as
   *               `ReturnType<typeof buildContainer>`.
   *
   * @example
   * ```ts
   * function buildContainer() {
   *   return new Container()
   *     .registerClass('logger', Logger, [])
   *     .registerClass('db', Db, [])
   * }
   *
   * type AppContainer = ReturnType<typeof buildContainer>
   * type AppDeps      = Container.Resolve<AppContainer>
   * //   ^? { logger: Logger; db: Db }
   * ```
   */
  export type Resolve<C> = C extends GraphCarrier<infer U>
    ? Pick<{ [K in keyof U]: U[K]['type'] }, KnownKeys<U>>
    : never

  /**
   * Like {@link Resolve}, but distributively unwraps managed {@link Lazy} and
   * {@link AsyncLazy} companion entries back to their target type. Ordinary
   * manually registered wrapper values remain wrapped.
   *
   * @template C - A `Container<T>` type.
   *
   * @example
   * ```ts
   * const builder = new Container()
   *   .registerClass('clock', Clock, [], 'transient', 'clockLazy')
   * type Flat = Container.ResolveUnwrapped<typeof builder>
   * //   ^? { clock: Clock; clockLazy: Clock }   // Lazy<Clock> → Clock
   * ```
   */
  export type ResolveUnwrapped<C> = C extends GraphCarrier<infer U>
    ? Pick<{ [K in keyof U]: UnwrapSpec<U[K]> }, KnownKeys<U>>
    : never

  /**
   * Gets the **unwrapped** service type (without the `Lazy<>` envelope) by key.
   * For non-lazy keys this equals `Resolve<C>[K]`; for keys registered as
   * managed `Lazy<T>` or `AsyncLazy<T>` it returns `T`.
   *
   * Designed for typing the inner mock value when you intend to override a
   * `Lazy<T>`-registered key in a test — write the mock as the unwrapped
   * service type, then wrap it once in `{ get: () => mock }` at the call site.
   *
   * @template C - A `Container<T>` type.
   * @template K - The registered key to look up.
   *
   * @example
   * ```ts
   * import { Container } from '@inferdi/inferdi/testing'
   * const builder = new Container()
   *   .registerClass('clock', Clock, [], 'transient', 'clockLazy')
   * const clockMock: Container.UnwrappedValue<typeof builder, 'clockLazy'> = {
   *   now: () => 0
   * }
   * builder.override('clockLazy', { get: () => clockMock })
   * ```
   */
  export type UnwrappedValue<C, K extends keyof Resolve<C>> = ResolveUnwrapped<C>[K]

  /**
   * Flattens a built container into a record of zero-argument **provider**
   * functions, one per registered key. Each provider returns the service type
   * as exposed by {@link Resolve} — for keys registered with a `lazyKey`
   * companion the corresponding entry returns the `Lazy<V>` wrapper shape
   * (`{ get: () => V }`), not the unwrapped service.
   *
   * Designed for typing mock-factory fixtures in tests: write the fixture as
   * `Container.Providers<typeof builder>` and the compiler enforces that every
   * registered key is covered with a thunk returning the correct shape.
   *
   * @template C - A `Container<T>` type, typically obtained as
   *               `ReturnType<typeof buildContainer>`.
   *
   * @example
   * ```ts
   * function buildContainer() {
   *   return new Container()
   *     .registerClass('logger', Logger, [])
   *     .registerClass('clock', Clock, [], 'transient', 'clockLazy')
   * }
   *
   * const mocks: Container.Providers<ReturnType<typeof buildContainer>> = {
   *   logger:    () => mockLogger,
   *   clock:     () => mockClock,
   *   clockLazy: () => ({ get: () => mockClock }),  // Lazy<Clock> shape
   * }
   * ```
   */
  export type Providers<C> = C extends GraphCarrier<infer U>
    ? { [K in RegistrationKeys<U>]: () => U[K]['type'] }
    : never
}
