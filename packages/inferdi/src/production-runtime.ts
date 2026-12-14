import {snapshotDependencyKeys} from './dependency-keys.ts'
import {disposalPromise} from './disposal-promise.ts'
import {asyncDispose, dispose} from './disposal-symbols.ts'
import {
  markExternalPreflightValue, abortPreflight, observePromiseRejection, type PreflightValues
} from './promise-observation.ts'
import type {Lifetime} from './Contract.ts'

type Key = string | symbol
type DependencyPositions = number | number[] | undefined
type Resolver = {
  get(key: Key): unknown
  has(key: Key): boolean
}
type AsyncResolver = Resolver & {getAsync(key: Key): Promise<unknown>}

/*
 * Use one constructor shape for sync records. V8 can pretenure the registration
 * object literal when a batch of freshly built graphs survives a young GC
 */
class SyncRegistration {
  constructor(
    readonly kind: Lifetime,
    readonly fn: ((container: Container) => unknown) | undefined
  ) {}
}

interface Registration extends SyncRegistration {
  readonly async?: true
}

interface DisposableLike {
  [dispose]?: () => void | PromiseLike<void>
  [asyncDispose]?: () => PromiseLike<void>
  dispose?: () => void | PromiseLike<void>
}

const UNDEFINED_MARKER = Symbol()
const VALUE = new SyncRegistration('singleton', undefined)
const CREATION_DISPOSAL_ERROR = 'Cannot dispose during cached service creation'
const REENTRANT_DISPOSAL_ERROR = 'Cannot await container disposal from its own disposer'

function addPosition(positions: DependencyPositions, index: number): number | number[] {
  if (positions === undefined) return index
  if (typeof positions === 'number') return [positions, index]
  positions.push(index)
  return positions
}

export class Container {
  private readonly regs = new Map<Key, Registration>()
  private readonly cache = new Map<Key, unknown>()
  private scopeInputs: {values: readonly unknown[]; keys: readonly Key[]} | undefined
  private owned: unknown[] = []
  private _disposed = false
  #blockingDisposal: boolean | 'disposer' = false
  private disposePromise: Promise<void> | undefined
  private moduleView: object | undefined
  private asyncReader: AsyncResolver | undefined

  constructor(private parent?: Container | undefined) {}

  declareScopeInputs(): this {
    return this
  }

  registerValue(key: Key, value: unknown): this {
    this.regs.set(key, VALUE)
    this.cache.set(key, value === undefined ? UNDEFINED_MARKER : value)
    return this
  }

  registerClass(
    key: Key,
    Ctor: new (...args: any[]) => unknown,
    keys: readonly Key[],
    kind: Lifetime = 'singleton',
    lazyKey?: Key
  ): this {
    const len = keys.length
    let single: Key | undefined
    let asyncPlan: DependencyPositions
    // Keep the one-dependency lane allocation-free and classify the stored key.
    if (len === 1) {
      single = keys[0]!
      if (this.#isAsyncDependency(single)) asyncPlan = 0
    } else if (len > 1) {
      keys = snapshotDependencyKeys(keys, len)
      asyncPlan = this.#asyncDependencyPlan(keys)
    }
    if (asyncPlan !== undefined) {
      const invoke = (args: unknown[]) => Reflect.construct(Ctor, args)
      return this.#registerAsync(key, kind, lazyKey, len === 1 ? [single!] : keys, asyncPlan, invoke)
    }

    let fn: (c: Container) => unknown

    /*
     * Non-null assertions on keys[N] are safe: each branch is guarded by `len === N`,
     * and `keys` is a tuple of length `len`. The `!` is there to satisfy the compiler
     * under noUncheckedIndexedAccess without paying for runtime checks the JIT cannot
     */
    if (len === 0) {
      fn = () => new Ctor()
    } else if (len === 1) {
      const k0 = single!
      fn = (c) => new Ctor(c.get(k0))
    } else if (len === 2) {
      const k0 = keys[0]!, k1 = keys[1]!
      fn = (c) => new Ctor(
        c.get(k0), c.get(k1)
      )
    } else if (len === 3) {
      const k0 = keys[0]!, k1 = keys[1]!, k2 = keys[2]!
      fn = (c) => new Ctor(
        c.get(k0), c.get(k1),
        c.get(k2)
      )
    } else if (len === 4) {
      const k0 = keys[0]!, k1 = keys[1]!, k2 = keys[2]!, k3 = keys[3]!
      fn = (c) => new Ctor(
        c.get(k0), c.get(k1),
        c.get(k2), c.get(k3)
      )
    } else if (len === 5) {
      const k0 = keys[0]!, k1 = keys[1]!, k2 = keys[2]!, k3 = keys[3]!, k4 = keys[4]!
      fn = (c) => new Ctor(
        c.get(k0), c.get(k1),
        c.get(k2), c.get(k3),
        c.get(k4)
      )
    } else if (len === 6) {
      const k0 = keys[0]!, k1 = keys[1]!, k2 = keys[2]!, k3 = keys[3]!, k4 = keys[4]!, k5 = keys[5]!
      fn = (c) => new Ctor(
        c.get(k0), c.get(k1),
        c.get(k2), c.get(k3),
        c.get(k4), c.get(k5)
      )
    } else if (len === 7) {
      const k0 = keys[0]!, k1 = keys[1]!, k2 = keys[2]!, k3 = keys[3]!, k4 = keys[4]!, k5 = keys[5]!, k6 = keys[6]!
      fn = (c) => new Ctor(
        c.get(k0), c.get(k1),
        c.get(k2), c.get(k3),
        c.get(k4), c.get(k5),
        c.get(k6)
      )
    } else {
      /*
       * Tail: 8+ deps. Start from an empty array and push — V8 keeps the array as
       * PACKED_ELEMENTS kind. `new Array(len)` + `args[i] = ...` would create a HOLEY
       * array, which V8 only transitions to PACKED after full filling, and Reflect.construct
       * on the intermediate HOLEY runs slightly slower
       */
      fn = (c) => {
        const args: unknown[] = []

        for (let i = 0; i < len; i++) {
          args.push(c.get(keys[i]!))
        }

        return Reflect.construct(Ctor, args)
      }
    }

    this.regs.set(key, new SyncRegistration(kind, fn))
    if (lazyKey !== undefined) this.#registerLazy(key, lazyKey)
    return this
  }

  registerFactory(
    key: Key,
    factory: (container: any) => unknown,
    depsOrLifetime?: readonly Key[] | Lifetime,
    lifetimeOrLazyKey?: Key,
    depsLazyKey?: Key
  ): this {
    const depsAware = Array.isArray(depsOrLifetime)
    const kind = ((depsAware ? lifetimeOrLazyKey : depsOrLifetime) ?? 'singleton') as Lifetime
    const lazyKey = depsAware ? depsLazyKey : lifetimeOrLazyKey
    const fn = depsAware ? this.#selectedFactory(factory) : (c: Container) => factory(c.#asyncReader())
    this.regs.set(key, new SyncRegistration(kind, fn))
    if (lazyKey !== undefined) this.#registerLazy(key, lazyKey)
    return this
  }

  registerAsyncFactory(
    key: Key,
    factory: (...args: any[]) => unknown,
    deps: readonly Key[],
    kind: Lifetime = 'singleton',
    lazyKey?: Key
  ): this {
    const len = deps.length
    if (len === 0) {
      const invoke = () => factory()
      const fn = kind === 'transient'
        ? () => Promise.resolve().then(invoke)
        : (c: Container) => Promise.resolve().then(() => c.#invokeDeferred(invoke, undefined))
      this.regs.set(key, {kind, fn, async: true})
      if (lazyKey !== undefined) this.#registerLazy(key, lazyKey, true)
      return this
    }
    const keys = snapshotDependencyKeys(deps, len)
    return this.#registerAsync(
      key, kind, lazyKey, keys, undefined, (args) => factory(...args)
    )
  }

  #registerAsync(
    key: Key,
    kind: Lifetime,
    lazyKey: Key | undefined,
    keys: readonly Key[],
    asyncPlan: DependencyPositions,
    invoke: (args: unknown[]) => unknown
  ): this {
    // Visible registrations keep their origin. Only unbound positions can
    // acquire an input or a late registration in the requesting scope.
    const classifyAsync = asyncPlan === undefined
    let registeredValues: DependencyPositions
    let unbound: DependencyPositions
    for (let i = 0; i < keys.length; i++) {
      const registration = this.#visibleRegistration(keys[i]!)
      if (registration === VALUE) registeredValues = addPosition(registeredValues, i)
      else if (registration === undefined) unbound = addPosition(unbound, i)
      else if (classifyAsync && registration.async) asyncPlan = addPosition(asyncPlan, i)
    }
    const fn = this.#asyncResolver(keys, asyncPlan, invoke, kind, registeredValues, unbound)
    this.regs.set(key, {kind, fn, async: true})
    if (lazyKey !== undefined) this.#registerLazy(key, lazyKey, true)
    return this
  }

  #registerLazy(key: Key, lazyKey: Key, async?: true): void {
    const fn = async
      ? (c: Container) => ({get: () => c.getAsync(key)})
      : (c: Container) => ({get: () => c.get(key)})
    this.regs.set(lazyKey, new SyncRegistration('transient', fn))
  }

  #visibleRegistration(key: Key): Registration | undefined {
    for (let scope: Container | undefined = this; scope !== undefined; scope = scope.parent) {
      const reg = scope.regs.get(key)
      if (reg !== undefined) return reg
    }
    return undefined
  }

  #isAsyncDependency(key: Key): boolean {
    return this.#visibleRegistration(key)?.async === true
  }

  #asyncDependencyPlan(keys: readonly Key[]): DependencyPositions {
    let plan: DependencyPositions
    for (let i = 0; i < keys.length; i++) {
      if (this.#isAsyncDependency(keys[i]!)) plan = addPosition(plan, i)
    }
    return plan
  }

  #asyncResolver(
    keys: readonly Key[],
    asyncPlan: DependencyPositions,
    invoke: (args: unknown[]) => unknown,
    lifetime: Lifetime,
    registeredValues: DependencyPositions,
    unbound: DependencyPositions
  ): (c: Container) => Promise<unknown> {
    const allAsync = (typeof asyncPlan === 'number' ? 1 : asyncPlan?.length) === keys.length
    return c => {
      const values: PreflightValues = []
      // Inputs are immutable until teardown. Keep the keys for the failure path.
      const inputs = unbound === undefined ? undefined : c.scopeInputs?.keys
      try {
        if (unbound !== undefined && c.#hasLateDependencies(keys, unbound, inputs)) {
          c.#readLateDependencies(values, keys, unbound, inputs)
        } else {
          for (let i = 0; i < keys.length; i++) {
            values.push(c.get(keys[i]!))
          }
        }
      } catch (error) {
        return abortPreflight(error, values, keys, registeredValues, inputs)
      }

      const run = lifetime === 'transient'
        ? () => invoke(values)
        : () => c.#invokeDeferred(invoke, values)
      if (asyncPlan === undefined) return Promise.resolve().then(run)

      // Only mixed tuples can strand sync Promise values on a failed join.
      const fail = allAsync
        ? undefined
        : (error: unknown): never => abortPreflight(error, values, keys, registeredValues, inputs, asyncPlan)
      if (typeof asyncPlan === 'number') {
        /* Keep two reactions: combining assignment and invoke changes observable microtask order */
        return Promise.resolve(values[asyncPlan])
          .then((value) => {
            values[asyncPlan] = value
          })
          .then(run, fail)
      }

      /* Keep invocation in a separate reaction to preserve Promise.all(...).then(...) ordering */
      return new Promise<void>((resolve, reject) => {
        let remaining = asyncPlan.length

        for (const index of asyncPlan) {
          void Promise.resolve(values[index]).then(
            (value) => {
              values[index] = value

              if (--remaining === 0) {
                resolve()
              }
            },
            reject
          )
        }
      }).then(run, fail)
    }
  }

  #hasLateDependencies(keys: readonly Key[], unbound: number | readonly number[], inputs: readonly Key[] | undefined): boolean {
    if (inputs === undefined) return true
    if (typeof unbound === 'number') return !inputs.includes(keys[unbound]!)
    for (const index of unbound) {
      if (!inputs.includes(keys[index]!)) return true
    }
    return false
  }

  #readLateDependencies(
    values: PreflightValues, keys: readonly Key[], unbound: number | readonly number[], inputs: readonly Key[] | undefined
  ): void {
    let next = 0
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!
      const value = this.get(key)
      if (i === (typeof unbound === 'number' ? unbound : unbound[next])) {
        next++
        if (value !== null && typeof value === 'object' &&
            !inputs?.includes(key) && this.#visibleRegistration(key) === VALUE) {
          markExternalPreflightValue(values, value)
        }
      }
      values.push(value)
    }
  }

  #invokeDeferred<A>(invoke: (args: A) => unknown, args: A): unknown {
    // The Promise is cached, but its producer can run user code before its first await
    const previous = this.#blockingDisposal
    this.#blockingDisposal = true
    try {
      const result = invoke(args)
      if (result !== undefined && result === this.disposePromise) {
        throw new Error(CREATION_DISPOSAL_ERROR)
      }
      return result
    } finally {
      this.#blockingDisposal = previous
    }
  }

  use(fn: (view: never) => unknown): this {
    fn(this.#moduleView() as never)
    return this
  }

  #selectedFactory(factory: (reader: Resolver) => unknown) {
    // Match the lifetime and identity of the scoped resolver capability.
    let readers: WeakMap<Container, Resolver> | undefined
    return (c: Container): unknown => {
      readers ??= new WeakMap()
      let reader = readers.get(c)
      if (reader === undefined) {
        reader = Object.freeze({get: c.get.bind(c), has: c.has.bind(c)})
        readers.set(c, reader)
      }
      return factory(reader)
    }
  }

  #asyncReader(): AsyncResolver {
    // Keep method identity tied to the reader capability in both runtimes.
    return this.asyncReader ??= Object.freeze({
      get: this.get.bind(this),
      getAsync: this.getAsync.bind(this),
      has: this.has.bind(this)
    })
  }

  #moduleView(): object {
    const existing = this.moduleView
    if (existing !== undefined) return existing

    // Every fluent operation returns the capability it received
    const chain = (method: (...args: never[]) => unknown) => (...args: never[]): object => {
      Reflect.apply(method, this, args)
      return view
    }
    const view = Object.freeze({
      get: this.get.bind(this),
      getAsync: this.getAsync.bind(this),
      has: this.has.bind(this),
      registerValue: chain(this.registerValue),
      registerClass: chain(this.registerClass),
      registerAsyncFactory: chain(this.registerAsyncFactory),
      declareScopeInputs: chain(this.declareScopeInputs),
      use: chain(this.use),
      registerFactory: chain(this.registerFactory)
    })

    this.moduleView = view
    return view
  }

  createScope(inputs?: Record<Key, unknown>): Container {
    const child = new Container(this)
    let snapshot = this.scopeInputs

    if (inputs !== undefined) {
      const provided = {...inputs}
      const keys = Reflect.ownKeys(provided)
      if (keys.length !== 0) {
        const values = keys.map((key) => provided[key])
        snapshot = snapshot === undefined ? {keys, values} : {
          keys: [...snapshot.keys, ...keys],
          values: [...snapshot.values, ...values]
        }
      }
    }

    if (snapshot !== undefined) {
      child.scopeInputs = snapshot
      for (let i = 0; i < snapshot.keys.length; i++) {
        const value = snapshot.values[i]
        child.cache.set(snapshot.keys[i]!, value === undefined ? UNDEFINED_MARKER : value)
      }
    }
    return child
  }

  get(key: Key): unknown {
    const value = this.cache.get(key)
    if (value !== undefined) return value === UNDEFINED_MARKER ? undefined : value
    let owner: Container | undefined = this
    do {
      const reg = owner.regs.get(key)
      if (reg !== undefined) {
        if (reg.kind === 'transient') return reg.fn!(this)
        if (reg.kind === 'singleton' && owner !== this) {
          const cached = owner.cache.get(key)
          if (cached !== undefined) return cached === UNDEFINED_MARKER ? undefined : cached
          return owner.#createCachedService(key, reg)
        }
        return this.#createCachedService(key, reg)
      }
      owner = owner.parent
    } while (owner !== undefined)

    throw new Error(`Key "${String(key)}" not found`)
  }

  getAsync(key: Key): Promise<unknown> {
    try {
      return Promise.resolve(this.get(key))
    } catch (error) {
      return Promise.reject(error)
    }
  }

  has(key: Key): boolean {
    for (let scope: Container | undefined = this; scope !== undefined; scope = scope.parent) {
      if (scope.regs.has(key)) return true
    }
    return false
  }

  #createCachedService(key: Key, reg: Registration): unknown {
    const previous = this.#blockingDisposal
    this.#blockingDisposal = true
    try {
      const value = reg.fn!(this)
      this.cache.set(key, value === undefined ? UNDEFINED_MARKER : value)
      this.owned.push(value)
      return value
    } finally {
      this.#blockingDisposal = previous
    }
  }

  get disposed(): boolean {
    return this._disposed
  }

  /*
   * Preserve exactly-once teardown and first-creation LIFO order without an O(n)
   * identity scan on every owned-instance creation. Replace the live queue before
   * compaction so re-entrant work observes an already-empty container-owned list
   */
  #takeOwnedInstances(): (DisposableLike | null | undefined)[] {
    const instances = this.owned
    this.owned = []

    if (instances.length < 2) {
      return instances as (DisposableLike | null | undefined)[]
    }

    const seen = new Set<unknown>()
    let write = 0

    for (let read = 0; read < instances.length; read++) {
      const instance = instances[read]

      /* Avoid hashing repeated aliases of the last distinct instance */
      if ((write !== 0 && instance === instances[write - 1]) || seen.has(instance)) {
        continue
      }

      seen.add(instance)
      instances[write++] = instance
    }

    instances.length = write
    return instances as (DisposableLike | null | undefined)[]
  }

  /**
   * Async teardown. Observes all cached initializations before awaiting them,
   * then walks unique resources in reverse order of first ownership, trying
   * Symbol.asyncDispose → Symbol.dispose → plain .dispose().
   * Errors do not break the chain — they are collected and re-thrown as an
   * AggregateError at the end, so a single failing resource does not leave the
   * rest unclosed. Concurrent calls while teardown is active share the same
   * completion Promise; repeated calls after teardown are a no-op.
   * Rejects in the synchronous part of cached service creation or an owned
   * disposer. Start teardown at the lifecycle boundary.
   */
  public dispose(): Promise<void> {
    if (this.#blockingDisposal) {
      return Promise.reject(new Error(this.#blockingDisposal === 'disposer'
        ? REENTRANT_DISPOSAL_ERROR
        : CREATION_DISPOSAL_ERROR))
    }

    if (this.disposePromise !== undefined) {
      return this.disposePromise
    }

    if (this._disposed) {
      return Promise.resolve()
    }

    const instances = this.#beginDisposal()

    if (instances.length === 0) {
      return Promise.resolve()
    }

    let resolveDisposal!: () => void
    let rejectDisposal!: (reason: unknown) => void
    const promise = new Promise<void>((resolve, reject) => {
      resolveDisposal = resolve
      rejectDisposal = reject
    })
    this.disposePromise = promise

    void this.#disposeInstances(instances).then(
      () => {
        this.disposePromise = undefined
        resolveDisposal()
      },
      (reason) => {
        this.disposePromise = undefined
        rejectDisposal(reason)
      }
    )
    return promise
  }

  async #disposeInstances(
    instances: (DisposableLike | null | undefined)[]
  ): Promise<void> {
    let pending: Promise<void>[] | undefined
    let failures: Map<number, unknown> | undefined
    const guard = (invoke: () => void) => this.#runDisposer(invoke)
    const checkResolution = (value: unknown) =>
      value === this.disposePromise ? new Error(REENTRANT_DISPOSAL_ERROR) : undefined

    // Observe every pending initialization before the first await
    for (let i = 0; i < instances.length; i++) {
      const inst = instances[i]
      if (inst == null) continue

      this.#blockingDisposal = 'disposer'
      try {
        const then = (inst as {then?: unknown}).then
        if (typeof then === 'function') {
          (pending ??= []).push(
            disposalPromise<DisposableLike | null | undefined>(inst, then, guard, checkResolution).then(
              (value) => { instances[i] = value },
              (error) => { (failures ??= new Map()).set(i, error) }
            )
          )
        }
      } catch (error) {
        (failures ??= new Map()).set(i, error)
      } finally {
        this.#blockingDisposal = false
      }
    }

    if (pending !== undefined) {
      await Promise.all(pending)

      // Keep the earliest cache creation for each resource, including async aliases
      const seen = new Set<unknown>()
      for (let i = 0; i < instances.length; i++) {
        const inst = instances[i]
        if (inst == null || failures?.has(i)) continue
        if (seen.has(inst)) instances[i] = undefined
        else seen.add(inst)
      }
    }

    let errors: unknown[] | undefined
    const failedInitializations = failures === undefined ? undefined : new Set<unknown>()
    for (let i = instances.length - 1; i >= 0; i--) {
      if (failures?.has(i)) {
        const error = failures.get(i)
        if (!failedInitializations!.has(error)) {
          (errors ??= []).push(error)
          failedInitializations!.add(error)
        }
        continue
      }

      const inst = instances[i]
      if (inst == null || inst === this) continue

      try {
        const result = this.#invokeDisposer(inst, guard, checkResolution)
        if (result !== undefined) await result
      } catch (error) {
        (errors ??= []).push(error)
      }
    }

    if (errors === undefined) {
      return
    }

    if (errors.length === 1) {
      throw errors[0]
    }

    throw new AggregateError(errors, 'Container.dispose: multiple teardown errors')
  }

  #runDisposer(invoke: () => void): void {
    const previous = this.#blockingDisposal
    this.#blockingDisposal = 'disposer'
    try {
      invoke()
    } finally {
      this.#blockingDisposal = previous
    }
  }

  #invokeDisposer(
    inst: DisposableLike, guard: (invoke: () => void) => void,
    checkResolution: (value: unknown) => Error | undefined
  ): Promise<void> | undefined {
    this.#blockingDisposal = 'disposer'
    try {
      const preferred = inst[asyncDispose]
      const sync = typeof preferred === 'function' ? preferred : inst[dispose]
      const method = typeof sync === 'function' ? sync : inst.dispose
      const result = typeof method === 'function' ? Reflect.apply(method, inst, []) : undefined

      if (result === this.disposePromise) {
        throw new Error(REENTRANT_DISPOSAL_ERROR)
      }
      const then = result?.then
      return typeof then === 'function' ? disposalPromise<void>(result, then, guard, checkResolution) : undefined
    } finally {
      this.#blockingDisposal = false
    }
  }

  /**
   * `Symbol.asyncDispose` integration — invoked automatically by `await using`.
   * Equivalent to `await container.dispose()`.
   *
   * @example
   * ```ts
   * async function handle() {
   *   await using scope = root.createScope()
   *   // scope is asyncDispose'd here when the function exits
   * }
   * ```
   */
  public [asyncDispose](): Promise<void> {
    return this.dispose()
  }

  #beginDisposal(): (DisposableLike | null | undefined)[] {
    this._disposed = true
    const instances = this.#takeOwnedInstances()

    /*
     * Clear state before invoking disposers so reentrant resolution fails.
     * Detach the parent to release the ancestor graph from this scope's reach
     */
    this.cache.clear()
    this.regs.clear()
    this.scopeInputs = undefined
    this.parent = undefined

    return instances
  }

  public [dispose](): void {
    if (this._disposed) {
      return
    }

    if (this.#blockingDisposal) {
      throw new Error(CREATION_DISPOSAL_ERROR)
    }

    const instances = this.#beginDisposal()

    if (instances.length === 0) {
      return
    }

    let errors: unknown[] | undefined

    for (let i = instances.length - 1; i >= 0; i--) {
      const inst = instances[i]

      // Factories may intentionally return null or undefined
      if (inst == null || inst === this) continue

      this.#blockingDisposal = 'disposer'
      try {
        // A synchronous teardown can observe a started Promise without awaiting it.
        const initialized = (inst as {then?: unknown}).then
        if (typeof initialized === 'function') {
          observePromiseRejection(inst)
          continue
        }

        const sync = inst[dispose]
        const method = typeof sync === 'function' ? sync : inst.dispose
        if (typeof method !== 'function') continue

        const result = Reflect.apply(method, inst, [])
        if (result != null) {
          const then = result.then
          if (typeof then === 'function') {
            observePromiseRejection(result)
          }
        }
      } catch (err) {
        (errors ??= []).push(err)
      } finally {
        this.#blockingDisposal = false
      }
    }

    if (errors === undefined) {
      return
    }

    if (errors.length === 1) {
      throw errors[0]
    }

    throw new AggregateError(
      errors,
      'Container[Symbol.dispose]: multiple teardown errors'
    )
  }

}
