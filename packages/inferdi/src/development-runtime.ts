import {snapshotDependencyKeys} from './dependency-keys.ts'
import {disposalPromise} from './disposal-promise.ts'
import {asyncDispose, dispose} from './disposal-symbols.ts'
import {
  markExternalPreflightValue, nativeThen, abortPreflight, observePromiseRejection, type PreflightValues
} from './promise-observation.ts'
import {claimOwnership, inheritOwnership, keepExternal, ownershipOf} from './resource-ownership.ts'
import {ScopeClaims, type ConsumerInfo, type DependencyReads} from './scope-claims.ts'
import {
  asyncOrigin, callbackName, diagnostic, moduleLines, nearKeys,
  resolutionSections, scopeText, stepPath,
  type AccessEdge, type DiagnosticDetails, type DiagnosticLabels, type DiagnosticSection,
  type DiagnosticText, type ErrorCode, type Key, type ModuleInfo,
  type RegistrationForm, type ScopeInfo, type ServiceInfo, type Step
} from './development-diagnostics.ts'
import type {Lifetime} from './Contract.ts'

type AsyncDependencyPlan = number | readonly number[] | undefined
type Resolver = {
  get(key: Key): unknown
  has(key: Key): boolean
}
type AsyncResolver = Resolver & {getAsync(key: Key): Promise<unknown>}

interface Registration {
  readonly kind: Lifetime
  readonly fn: ((container: Container) => unknown) | undefined
  readonly async?: true
  readonly safeLazy?: true
  readonly external?: true
  readonly info: ServiceInfo
}

interface Resolution {
  readonly key: Key
  readonly owner: Container
  readonly requester: Container
  readonly registration: Registration
  readonly step: Step
  reads?: DependencyReads | undefined
  wait?: {node: Wait; details: WaitDetails} | undefined
}

interface Tree {
  module: ModuleInfo | undefined
}

interface WaitDetails {
  readonly step: Step
  readonly requests: Step[]
  readonly incoming: WeakRef<Wait>[]
  omitted: boolean
  failedDependency?: Wait | undefined
}

interface WaitEdge {
  readonly target: Wait
  readonly kind: string
}

interface Wait {
  readonly key?: Key
  readonly scope: ScopeInfo
  readonly details?: WeakRef<WaitDetails>
  readonly dependencies: WaitEdge[]
  origin: ReturnType<typeof ownershipOf>
}

const resolving: Resolution[] = []
const waits = new WeakMap<object, Wait>()

function initializationOrigin(value: unknown): ReturnType<typeof ownershipOf> {
  return waits.get(value as object)?.origin ?? ownershipOf(value)
}

// Only actual Promise adoption creates an edge. A getAsync() call can merely
// inspect a pending Promise or hand it to another caller without awaiting it.
function followWait(wait: Wait, result: unknown, kind: string, resource?: ServiceInfo): void {
  const target = waits.get(result as object)
  if (target === undefined) return
  const paths: WaitPath[] = [{entry: target, previous: undefined, kind}]
  const seen = new Set<Wait>()
  while (paths.length !== 0) {
    const path = paths.pop()!
    const {entry} = path
    if (entry === wait) {
      const entries: WaitPath[] = []
      for (let cursor: WaitPath | undefined = path; cursor !== undefined; cursor = cursor.previous) {
        entries.push(cursor)
      }
      entries.reverse()
      throw diagnostic('PROMISE_WAIT_CYCLE',
        labels => 'Circular dependency detected: ' + [wait, ...entries.map(({entry}) => entry)]
          .map(node => waitName(node, labels)).join(' -> ') + '.', [
        'Remove the Promise wait shown on the closing edge.',
        'Move shared initialization or teardown to a lifecycle boundary that can finish independently.'
      ], labels => {
        const label = (node: Wait): string => waitLabel(node, labels)
        return [
          ...describeWait(wait, labels),
          {heading: 'Promise wait path', lines: [
            label(wait), ...entries.map(node => '→ ' + label(node.entry) + ' [' + node.kind + ']')
          ]},
          {heading: 'Closing wait edge', lines: [label(wait) + ' → ' + label(target) + ' [' + kind + ']']},
          {heading: 'Resource being closed', lines: resource === undefined ? [] : [labels.service(resource)]}
        ]
      })
    }
    if (seen.has(entry)) continue
    seen.add(entry)
    for (const dependency of entry.dependencies) paths.push({entry: dependency.target, previous: path, kind: dependency.kind})
  }
  wait.dependencies.push({target, kind})
  const details = target.details?.deref()
  if (details !== undefined) {
    const incoming = details.incoming
    for (let i = incoming.length - 1; i >= 0; i--) {
      const source = incoming[i]!.deref()
      if (source === wait) return
      if (source === undefined || !source.dependencies.some(edge => edge.target === target)) incoming.splice(i, 1)
    }
    if (incoming.length < 16) incoming.push(new WeakRef(wait))
    else details.omitted = true
  }
}

interface WaitPath {
  readonly entry: Wait
  readonly previous: WaitPath | undefined
  readonly kind: string
}

function waitName(wait: Wait, labels: DiagnosticLabels): string {
  return wait.key === undefined ? 'container disposal' : labels.key(wait.key)
}

function waitLabel(wait: Wait, labels: DiagnosticLabels): string {
  return waitName(wait, labels) + ' in ' + scopeText(wait.scope)
}

function describeWait(wait: Wait, labels: DiagnosticLabels, withPath = true, details = wait.details?.deref()): DiagnosticSection[] {
  if (details === undefined) return []
  const sections = withPath ? resolutionSections(details.step, labels, 'INITIALIZATION') : []
  const prefix = stepPath(details.step)
  const requests = details.requests.map(request => {
    const path = stepPath(request)
    let shared = 0
    while (shared < path.length - 1 && path[shared] === prefix[shared]) shared++
    return (shared === 0 ? '' : '… → ') + path.slice(shared).map(step =>
      labels.key(step.key) + ' in ' + scopeText(step.lookup)).join(' → ')
  })
  if (details.omitted) requests.push('Additional requests or waiters omitted')
  sections.push({heading: 'Other requests for this Promise', lines: requests})
  const waiting: string[] = []
  const pending = [wait]
  const seen = new Set(pending)
  while (pending.length !== 0) {
    const target = pending.pop()!
    for (const reference of target.details?.deref()?.incoming ?? []) {
      const consumer = reference.deref()
      if (consumer === undefined || seen.has(consumer)) continue
      const edge = consumer.dependencies.find(candidate => candidate.target === target)
      if (edge === undefined) continue
      seen.add(consumer)
      waiting.push(waitLabel(consumer, labels) + ' → ' + waitLabel(target, labels) + ' [' + edge.kind + ']')
      pending.push(consumer)
    }
  }
  sections.push({heading: 'Confirmed Promise waits', lines: waiting})
  return sections
}

interface DisposableLike {
  [dispose]?: () => void | PromiseLike<void>
  [asyncDispose]?: () => PromiseLike<void>
  dispose?: () => void | PromiseLike<void>
}

interface Owned {
  value: unknown
  readonly service: ServiceInfo
  readonly details: WaitDetails | undefined
}

interface TeardownFailure {
  readonly error: unknown
  readonly service: ServiceInfo
  readonly phase: string
  readonly wait?: Wait | undefined
}

const UNDEFINED_MARKER = Symbol()
const CREATION_DISPOSAL_ERROR = 'Cannot dispose during cached service creation'
const REENTRANT_DISPOSAL_ERROR = 'Cannot await container disposal from its own disposer'
// Reflect.construct checks the new target's constructibility before invoking
// this trap. The trap avoids touching its prototype or calling its constructor.
const constructible = {}
const constructibilityProbe = new Proxy(Object, {construct: () => constructible})
const noArguments: readonly [] = []
let nextScope = 0

export class Container {
  private readonly regs = new Map<Key, Registration>()
  private readonly cache = new Map<Key, unknown>()
  private scopeInputs: ReadonlyMap<Key, {service: ServiceInfo; value: unknown}> | undefined
  private owned: Owned[] = []
  readonly #scope: ScopeInfo
  private _disposed = false
  #blockingDisposal: boolean | 'disposer' = false
  private disposePromise: Promise<void> | undefined
  private moduleView: object | undefined
  private asyncReader: AsyncResolver | undefined
  #claims: ScopeClaims | undefined
  #access: {key: Key; edge: AccessEdge; operation: string; index: number | undefined; reader: ServiceInfo | undefined} | undefined
  #disposalEntry: {service: ServiceInfo; state: {phase: string}} | undefined

  private readonly tree: Tree
  private cachedScopedInfo: Map<Key, ServiceInfo> | undefined

  constructor(private parent?: Container | undefined) {
    this.tree = parent?.tree ?? {module: undefined}
    const id = ++nextScope
    this.#scope = {id, root: parent === undefined ? id : parent.#scope.root, depth: parent === undefined ? 0 : parent.#scope.depth + 1}
  }

  declareScopeInputs(): this {
    return this
  }

  registerValue(key: Key, value: unknown): this {
    const info = this.#service(key, 'singleton', 'value')
    this.#checkRegistration(info, 'registerValue()')
    if (this.parent !== undefined) this.#branchClaims().add(info)
    keepExternal(value, info)
    this.regs.set(key, {kind: 'singleton', fn: undefined, external: true, info})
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
    const operation = 'registerClass()'
    this.#validateLifetime(key, kind, operation)
    try {
      Reflect.construct(constructibilityProbe, noArguments, Ctor)
    } catch {
      throw this.#invalid(operation, labels => 'Invalid constructor for key ' + labels.key(key) + ': expected a constructible function',
        'constructor', ['Pass the class or a constructible function.'], key)
    }
    this.#checkDependencyTuple(key, keys, operation)
    // Classify and capture the same tuple even if reading a key runs user code.
    const length = keys.length
    keys = length === 0 ? noArguments : snapshotDependencyKeys(keys, length)
    const {plan, firstAsync} = this.#asyncDependencyPlan(key, keys, operation)
    const info: ServiceInfo = {
      ...this.#service(key, kind, 'class', Ctor),
      deps: keys,
      companion: lazyKey,
      async: plan !== undefined,
      asyncSource: firstAsync,
      asyncPositions: typeof plan === 'number' ? 1 : plan?.length
    }
    if (plan !== undefined) {
      return this.#registerAsync(info, operation, keys, plan, args => Reflect.construct(Ctor, args))
    }

    const len = keys.length
    let fn: (c: Container) => unknown

    /*
     * Non-null assertions on keys[N] are safe: each branch is guarded by `len === N`,
     * and `keys` is a tuple of length `len`. The `!` is there to satisfy the compiler
     * under noUncheckedIndexedAccess without paying for runtime checks the JIT cannot
     */
    if (len === 0) {
      fn = () => new Ctor()
    } else if (len === 1) {
      const k0 = keys[0]!
      fn = (c) => new Ctor(c.#classDependency(k0, 0))
    } else if (len === 2) {
      const k0 = keys[0]!, k1 = keys[1]!
      fn = (c) => new Ctor(
        c.#classDependency(k0, 0), c.#classDependency(k1, 1)
      )
    } else if (len === 3) {
      const k0 = keys[0]!, k1 = keys[1]!, k2 = keys[2]!
      fn = (c) => new Ctor(
        c.#classDependency(k0, 0), c.#classDependency(k1, 1),
        c.#classDependency(k2, 2)
      )
    } else if (len === 4) {
      const k0 = keys[0]!, k1 = keys[1]!, k2 = keys[2]!, k3 = keys[3]!
      fn = (c) => new Ctor(
        c.#classDependency(k0, 0), c.#classDependency(k1, 1),
        c.#classDependency(k2, 2), c.#classDependency(k3, 3)
      )
    } else if (len === 5) {
      const k0 = keys[0]!, k1 = keys[1]!, k2 = keys[2]!, k3 = keys[3]!, k4 = keys[4]!
      fn = (c) => new Ctor(
        c.#classDependency(k0, 0), c.#classDependency(k1, 1),
        c.#classDependency(k2, 2), c.#classDependency(k3, 3),
        c.#classDependency(k4, 4)
      )
    } else if (len === 6) {
      const k0 = keys[0]!, k1 = keys[1]!, k2 = keys[2]!, k3 = keys[3]!, k4 = keys[4]!, k5 = keys[5]!
      fn = (c) => new Ctor(
        c.#classDependency(k0, 0), c.#classDependency(k1, 1),
        c.#classDependency(k2, 2), c.#classDependency(k3, 3),
        c.#classDependency(k4, 4), c.#classDependency(k5, 5)
      )
    } else if (len === 7) {
      const k0 = keys[0]!, k1 = keys[1]!, k2 = keys[2]!, k3 = keys[3]!, k4 = keys[4]!, k5 = keys[5]!, k6 = keys[6]!
      fn = (c) => new Ctor(
        c.#classDependency(k0, 0), c.#classDependency(k1, 1),
        c.#classDependency(k2, 2), c.#classDependency(k3, 3),
        c.#classDependency(k4, 4), c.#classDependency(k5, 5),
        c.#classDependency(k6, 6)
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
          args.push(c.#classDependency(keys[i]!, i))
        }

        return Reflect.construct(Ctor, args)
      }
    }

    return this.#commitRegistration(info, operation, fn)
  }

  registerFactory(
    key: Key,
    factory: (container: any) => unknown,
    depsOrLifetime?: readonly Key[] | Lifetime,
    lifetimeOrLazyKey?: Key,
    depsLazyKey?: Key
  ): this {
    const depsAware = Array.isArray(depsOrLifetime)
    const lifetime = depsAware ? lifetimeOrLazyKey : depsOrLifetime
    const kind = lifetime === undefined ? 'singleton' : lifetime as Lifetime
    const lazyKey = depsAware ? depsLazyKey : lifetimeOrLazyKey
    const operation = 'registerFactory()'
    this.#validateLifetime(key, kind, operation)
    this.#checkCallable(key, factory, 'factory', operation)
    const deps = depsAware ? snapshotDependencyKeys<Key>(depsOrLifetime, depsOrLifetime.length) : undefined
    if (deps !== undefined) {
      for (let i = 0; i < deps.length; i++) {
        this.#validateKey(deps[i]!, operation, 'dependency #' + (i + 1), key)
      }
    }
    const info: ServiceInfo = {
      ...this.#service(key, kind, depsAware ? 'selected factory' : 'factory', factory),
      companion: lazyKey,
      deps
    }
    const fn = deps === undefined
      ? (c: Container) => factory(c.#asyncReader())
      : this.#selectedFactory(info, factory, deps)
    return this.#commitRegistration(info, operation, fn)
  }

  registerAsyncFactory(
    key: Key,
    factory: (...args: any[]) => unknown,
    deps: readonly Key[],
    kind: Lifetime = 'singleton',
    lazyKey?: Key
  ): this {
    const operation = 'registerAsyncFactory()'
    this.#validateLifetime(key, kind, operation)
    this.#checkCallable(key, factory, 'async factory', operation)
    this.#checkDependencyTuple(key, deps, operation)
    const length = deps.length
    const keys = length === 0 ? noArguments : snapshotDependencyKeys(deps, length)
    const {plan} = this.#asyncDependencyPlan(key, keys, operation)
    const info: ServiceInfo = {
      ...this.#service(key, kind, 'async factory', factory),
      companion: lazyKey,
      deps: keys,
      async: true
    }
    return this.#registerAsync(info, operation, keys, plan, args => factory(...args))
  }

  #registerAsync(
    info: ServiceInfo,
    operation: string,
    keys: readonly Key[],
    asyncPlan: AsyncDependencyPlan,
    invoke: (args: unknown[]) => unknown
  ): this {
    const fn = (c: Container) => c.#resolveAsyncDependencies(keys, asyncPlan, invoke, resolving[resolving.length - 1]!)
    return this.#commitRegistration(info, operation, fn)
  }

  #commitRegistration(info: ServiceInfo, operation: string, fn: (container: Container) => unknown): this {
    const companion = this.#checkRegistration(info, operation)
    if (this.parent !== undefined) {
      const claims = this.#branchClaims()
      claims.add(info)
      if (companion !== undefined) claims.add(companion)
    }
    this.regs.set(info.key, {kind: info.lifetime, fn, info, ...(info.async ? {async: true} : undefined)})
    if (companion !== undefined) this.#registerLazy(companion, info)
    return this
  }

  #registerLazy(info: ServiceInfo, target: ServiceInfo): void {
    this.regs.set(info.key, {
      kind: 'transient',
      info,
      ...(target.lifetime === 'singleton' ? {safeLazy: true} : undefined),
      fn: target.async
        ? (c) => ({get: () => c.#withAccess(target.key, info, 'lazy.get()', () => c.getAsync(target.key))})
        : (c) => ({get: () => c.#withAccess(target.key, info, 'lazy.get()', () => c.get(target.key))})
    })
  }

  #service(key: Key, lifetime: Lifetime, form: RegistrationForm, callback?: unknown): ServiceInfo {
    return {key, scope: this.#scope, lifetime, form, async: false, name: callbackName(callback), module: this.tree.module}
  }

  #checkRegistration(info: ServiceInfo, operation: string): ServiceInfo | undefined {
    const key = info.key
    if (this._disposed) {
      throw this.#closed(operation, this, labels => 'Cannot register on a disposed container (key: ' + labels.key(key) + ')')
    }
    this.#validateKey(key, operation, 'key')
    this.#checkNewKey(info, operation)
    if (info.companion === undefined) return undefined

    this.#validateKey(info.companion, operation, 'lazy key', key)
    const companion: ServiceInfo = {
      key: info.companion, scope: this.#scope, lifetime: 'transient', form: 'lazy companion',
      async: false, target: info, module: info.module
    }
    if (companion.key === key) {
      throw this.#collision(operation, labels => 'Registration key and lazy key both use ' + labels.key(key), companion, [info])
    }
    this.#checkNewKey(companion, operation)
    return companion
  }

  #invalid(operation: string, summary: DiagnosticText, position: string, fixes: readonly string[], key?: Key): Error {
    return this.#operationError('INVALID_ARGUMENT', operation, summary, fixes, labels => [
      {heading: 'Invalid argument', lines: [position + (key === undefined ? '' : ' for ' + labels.key(key))]}
    ])
  }

  #validateKey(key: Key, operation: string, position: string, service?: Key): void {
    if (typeof key !== 'string' && typeof key !== 'symbol') {
      throw this.#invalid(operation, labels => 'Invalid registration key: ' + labels.key(key), position,
        ['Pass a string or symbol key.'], service)
    }
  }

  #checkCallable(key: Key, callback: unknown, kind: string, operation: string): void {
    if (typeof callback !== 'function') {
      throw this.#invalid(operation, labels => 'Invalid ' + kind + ' for key ' + labels.key(key) + ': expected a function',
        kind, ['Pass a factory function.'], key)
    }
  }

  #checkDependencyTuple(key: Key, deps: unknown, operation: string): void {
    if (!Array.isArray(deps)) {
      throw this.#invalid(operation, labels => 'Invalid dependencies for key ' + labels.key(key) + ': expected an array of keys',
        'dependencies', ['Pass dependency keys in parameter order, or [] when there are no dependencies.'], key)
    }
  }

  #validateLifetime(key: Key, kind: Lifetime, operation: string): void {
    if (kind !== 'singleton' && kind !== 'scoped' && kind !== 'transient') {
      throw this.#invalid(operation, 'Invalid registration lifetime: expected singleton, scoped, or transient', 'lifetime',
        ['Choose singleton, scoped, or transient to match the service dependencies and ownership.'], key)
    }
  }

  #collision(operation: string, summary: DiagnosticText, attempted: ServiceInfo, existing: readonly ServiceInfo[]): Error {
    const fixes = [attempted.form === 'lazy companion'
      ? 'Choose a different lazy key or omit the companion.'
      : 'Choose a key that is free throughout the affected branch, or reuse the existing registration.']
    if (attempted.form === 'scope input' || existing.some(entry => entry.form === 'scope input')) {
      fixes.push('Supply the input once on a scope path, or use distinct keys for the input and service.')
    }
    if (attempted.module !== undefined || existing.some(entry => entry.module !== undefined)) {
      fixes.push('Apply each module that provides this key once per branch.')
    }
    return this.#operationError('KEY_COLLISION', operation, summary, fixes, labels => {
      const describe = (entry: ServiceInfo): string => labels.service(entry) +
        (entry.target === undefined ? '' : ' for ' + labels.service(entry.target))
      return [
        {heading: 'Attempted registration', lines: [describe(attempted)]},
        {heading: 'Conflicting registrations', lines: existing.map(describe)},
        {heading: 'Registration modules', lines: labels.registrations([attempted, ...existing])}
      ]
    })
  }

  #checkVisibleKey(info: ServiceInfo, operation: string): void {
    const key = info.key
    const summary = (labels: DiagnosticLabels): string => 'Key ' + labels.key(key) + ' is already registered or supplied as a scope input'
    if (this.scopeInputs !== undefined && this.cache.has(key)) {
      // Input snapshots and every cached registration have a description.
      const existing = this.#input(key) ?? this.regs.get(key)?.info ?? this.cachedScopedInfo!.get(key)!
      throw this.#collision(operation, summary, info, [existing])
    }
    for (let scope: Container | undefined = this; scope !== undefined; scope = scope.parent) {
      if (scope._disposed) {
        throw this.#closed(operation, scope, labels => 'Ancestor container is disposed (key: ' + labels.key(key) + ')')
      }
      const existing = scope.regs.get(key)
      if (existing !== undefined) throw this.#collision(operation, summary, info, [existing.info])
    }
  }

  #checkNewKey(info: ServiceInfo, operation: string): void {
    this.#checkVisibleKey(info, operation)
    if (this.#claims?.has(info.key)) {
      throw this.#collision(operation, labels => 'Key ' + labels.key(info.key) + ' conflicts with a descendant registration or scope input',
        info, this.#claims.descendantRegistrations(info.key))
    }
  }

  #branchClaims(): ScopeClaims {
    if (this.#claims !== undefined) return this.#claims
    const parent = this.parent
    if (parent === undefined || parent._disposed) return this.#claims = new ScopeClaims(undefined, this)
    const direct = parent.#claims
    if (direct !== undefined) return this.#claims = new ScopeClaims(direct, this)

    const pending: Container[] = []
    let scope: Container = this
    while (scope.#claims === undefined && scope.parent !== undefined && !scope.parent._disposed) {
      pending.push(scope)
      scope = scope.parent
    }
    let claims = scope.#claims ??= new ScopeClaims(undefined, scope)
    while (pending.length !== 0) {
      scope = pending.pop()!
      claims = scope.#claims = new ScopeClaims(claims, scope)
    }
    return claims
  }

  #asyncDependencyPlan(service: Key, keys: readonly Key[], operation: string): {
    plan: AsyncDependencyPlan
    firstAsync: ServiceInfo | undefined
  } {
    let plan: AsyncDependencyPlan
    let firstAsync: ServiceInfo | undefined
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!
      if (typeof key !== 'string' && typeof key !== 'symbol') {
        throw this.#invalid(operation, labels => 'Invalid dependency key at position ' + i + ': ' + labels.key(key),
          'dependency #' + (i + 1), ['Pass a string or symbol for every dependency position.'], service)
      }
      let scope: Container | undefined = this
      while (scope !== undefined) {
        const reg = scope.regs.get(key)
        if (reg !== undefined) {
          if (reg.async) {
            if (plan === undefined) {
              plan = i
              firstAsync = reg.info
            }
            else if (typeof plan === 'number') plan = [plan, i]
            else (plan as number[]).push(i)
          }
          break
        }
        scope = scope.parent
      }
    }
    return {plan, firstAsync}
  }

  #resolveAsyncDependencies(
    keys: readonly Key[],
    asyncPlan: AsyncDependencyPlan,
    invoke: (args: unknown[]) => unknown,
    resolution: Resolution
  ): Promise<unknown> {
    const values: PreflightValues = []

    let nextAsync = 0
    try {
      for (let i = 0; i < keys.length; i++) {
        const plannedAsync = typeof asyncPlan === 'number' ? i === asyncPlan : i === asyncPlan?.[nextAsync]
        if (plannedAsync) nextAsync++
        values.push(this.#get(keys[i]!, true, 'dependency #' + (i + 1), 'async dependency preflight', i, plannedAsync, values))
      }
    } catch (error) {
      return abortPreflight(error, values, keys)
    }

    const details: WaitDetails = {step: resolution.step, requests: [], incoming: [], omitted: false}
    const wait: Wait = {
      key: resolution.key, scope: this.#scope, details: new WeakRef(details),
      dependencies: [], origin: undefined
    }
    const assign = (index: number, value: unknown): void => {
      inheritOwnership(value, initializationOrigin(values[index]))
      values[index] = value
    }
    const run = () => {
      wait.dependencies.length = 0
      const result = this.#invokeDeferred(invoke, values, resolution, wait, details)
      // The engine rejects an exact self-return before consulting then.
      if (result === promise) followWait(wait, result, 'returned initialization Promise')
      if (waits.get(result as object) === undefined) return result
      return this.#adoptInitialization(result, wait, resolution.registration.kind !== 'transient')
    }
    const noteFailure = (index: number): void => {
      details.failedDependency ??= waits.get(values[index] as object)
      wait.dependencies.length = 0
    }
    const fail = (error: unknown): never => {
      wait.dependencies.length = 0
      return abortPreflight(error, values, keys, undefined, undefined, asyncPlan)
    }
    const join = (
      index: number, fulfilled: (value: unknown) => void, rejected: (error: unknown) => void
    ): Promise<void> => {
      const dependency = values[index]
      const normalized = Promise.resolve(dependency)
      const then = normalized.then
      const reaction: Promise<void> = Reflect.apply(then, normalized, [fulfilled, rejected])
      if (normalized === dependency && then === nativeThen) {
        followWait(wait, dependency, 'declared async dependency #' + (index + 1))
      }
      return reaction
    }

    let promise: Promise<unknown>
    if (asyncPlan === undefined) {
      promise = Promise.resolve().then(run)
    } else if (typeof asyncPlan === 'number') {
      const index = asyncPlan
      // Keep assignment and invocation in separate reactions.
      promise = join(index, value => assign(index, value), error => {
        noteFailure(index)
        throw error
      }).then(run, fail)
    } else {
      // Preserve Promise.all(...).then(...) scheduling and join every input.
      promise = new Promise<void>((resolve, reject) => {
        let remaining = asyncPlan.length
        let failed = false
        const rejectJoin = (index: number | undefined, error: unknown): void => {
          // This join no longer waits for the remaining inputs.
          if (!failed && index !== undefined) noteFailure(index)
          else wait.dependencies.length = 0
          failed = true
          reject(error)
        }
        for (const index of asyncPlan) {
          void join(index,
            (value) => {
              try {
                assign(index, value)
                if (--remaining === 0) resolve()
              } catch (error) {
                rejectJoin(undefined, error)
              }
            },
            error => rejectJoin(index, error)
          )
        }
      }).then(run, fail)
    }

    waits.set(promise, wait)
    return promise
  }

  #adoptInitialization(result: unknown, wait: Wait, owns: boolean): unknown {
    // The result is a Promise from this runtime. Leave custom then
    // implementations to the engine.
    if (Object.getPrototypeOf(result) !== Promise.prototype ||
        Object.prototype.hasOwnProperty.call(result, 'then') ||
        Object.getOwnPropertyDescriptor(Promise.prototype, 'then')?.value !== nativeThen) return result
    // Use the adoption job the native Promise already schedules. An
    // additional .then on the cached Promise changes its rejection tracking.
    return {
      then(resolve: (value: unknown) => void, reject: (error: unknown) => void): void {
        const fulfilled = owns ? (value: unknown) => {
          try {
            inheritOwnership(value, initializationOrigin(result))
            resolve(value)
          } catch (error) {
            reject(error)
          }
        } : resolve
        Reflect.apply(nativeThen, result, [fulfilled, reject])
        followWait(wait, result, 'returned initialization Promise')
      }
    }
  }

  #invokeDeferred<A>(invoke: (args: A) => unknown, args: A, resolution: Resolution, wait: Wait, details: WaitDetails): unknown {
    const previous = this.#blockingDisposal
    if (resolution.registration.kind !== 'transient') this.#blockingDisposal = true
    resolution.wait = {node: wait, details}
    resolving.push(resolution)
    try {
      const result = invoke(args)
      if (result !== undefined && result === this.disposePromise &&
          resolution.registration.kind !== 'transient') {
        throw this.#disposalBlocked('async factory result', false)
      }
      if (result !== this && resolution.registration.kind !== 'transient') {
        const origin = claimOwnership(result, this.#scope, resolution.registration.info)
        if (origin !== undefined) wait.origin = origin
      }
      return result
    } finally {
      // The initialization Promise stays cached after a synchronous throw.
      this.#keepReads(resolution)
      resolution.wait = undefined
      resolving.pop()
      this.#blockingDisposal = previous
    }
  }

  use(fn: (view: never) => unknown): this {
    const view = this.#moduleView()
    const parent = this.tree.module
    this.tree.module = {parent, name: callbackName(fn), scope: this.#scope}
    try {
      if (typeof fn !== 'function') {
        throw this.#operationError('INVALID_ARGUMENT', 'use()', 'Invalid module: expected a function',
          ['Pass a synchronous module callback that returns the restricted view.'], undefined, TypeError)
      }
      const result = fn(view as never)
      if (result !== view) {
        observePromiseRejection(result)
        throw this.#operationError('MODULE_RESULT', 'use()', 'Module must return the same container', [
          'Return the view passed to the module, or the result of a fluent registration on that view.',
          'Complete the module synchronously.'
        ])
      }
    } finally {
      this.tree.module = parent
    }
    return this
  }

  #selectedFactory(info: ServiceInfo, factory: (reader: Resolver) => unknown, deps: readonly Key[]) {
    const readable = new Set(deps)
    let readers: WeakMap<Container, Resolver> | undefined
    return (c: Container): unknown => {
      let position = 0
      for (const dep of readable) c.#checkSelectedDependency(info, dep, position++)
      readers ??= new WeakMap()
      let existing = readers.get(c)
      if (existing === undefined) {
        const reader: Resolver = Object.freeze({
          get(dep: Key) {
            if (!c._disposed && !readable.has(dep)) {
              const operation = 'factory resolver.get()'
              const step = c.#step(dep, operation, 'attempted resolver read')
              throw diagnostic('UNDECLARED_DEPENDENCY',
                labels => 'Factory resolver for ' + labels.key(info.key) + ' has no declared dependency ' + labels.key(dep), [
                  labels => 'Declare ' + labels.key(dep) + ' in the factory dependency tuple if it is a ready synchronous dependency.',
                  'Use registerAsyncFactory() with positional dependencies if the factory needs asynchronous services.'
                ], labels => [
                  ...c.#sections(step, labels, 'UNDECLARED'),
                  {heading: 'Resolver issued for', lines: [labels.service(info)]},
                  {heading: 'Declared dependencies', lines: info.deps!.map(labels.key)},
                  {heading: 'Resolver registration', lines: labels.registrations([info])}
                ])
            }
            // A primitive already settled synchronously. A resolver returned
            // as the service is itself an explicitly exported capability.
            const value = resolving.length === 0 && info.lifetime !== 'transient' ? c.cache.get(info.key) : undefined
            // An opaque reference gives no information about settlement.
            // The read can be attributed only to the resolver and its cache.
            const cachedConsumer = value !== reader && ((value !== null && typeof value === 'object') || typeof value === 'function')
              ? info : undefined
            return c.#withAccess(dep, 'factory resolver read', 'factory resolver.get()', () => c.get(dep), undefined, cachedConsumer)
          },
          has: c.has.bind(c)
        })
        existing = reader
        readers.set(c, reader)
      }
      return factory(existing)
    }
  }

  #checkSelectedDependency(factory: ServiceInfo, key: Key, position: number): void {
    const operation = 'factory resolver preflight'
    const edge = 'declared dependency'
    for (let owner: Container | undefined = this; owner !== undefined; owner = owner.parent) {
      const registration = owner.regs.get(key)
      if (registration !== undefined) {
        this.#checkLookup(key, registration, false, operation, edge)
        return
      }
      if (owner === this && this.cache.has(key)) {
        const service = (this.cachedScopedInfo?.get(key) ?? this.#input(key))!
        this.#checkLifetime(key, 'scoped', undefined, operation, edge, service, this.#scope)
        if (service.async) this.#syncAccessError(this.#step(key, operation, edge, service, this.#scope))
        return
      }
    }
    throw this.#missing(this.#step(key, operation, edge),
      labels => 'Declared dependency ' + labels.key(key) + ' for factory ' + labels.key(factory.key) + ' not found', position)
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
    const operation = 'createScope()'
    if (inputs !== undefined) {
      if (inputs === null || (typeof inputs !== 'object' && typeof inputs !== 'function')) {
        throw this.#invalid(operation, 'Invalid scope inputs: createScope() expects an object',
          'inputs', ['Pass an object with own enumerable properties, or omit the input argument.'])
      }
      this.#checkModuleWrite(operation)
    }
    if (this.tree.module !== undefined) throw this.#moduleRestricted(operation, 'Create scopes outside modules')
    this.#checkScopeParent()
    const child = new Container(this)
    let snapshot = this.scopeInputs

    if (inputs !== undefined) {
      const provided = {...inputs}
      const keys = Reflect.ownKeys(provided)
      this.#checkScopeParent()
      if (keys.length !== 0) {
        const entries: ServiceInfo[] = keys.map(key => ({
          key, scope: child.#scope, lifetime: 'scoped', form: 'scope input', async: false
        }))
        for (const entry of entries) this.#checkVisibleKey(entry, operation)
        const values = keys.map(key => provided[key])
        const provision = new Map(snapshot)
        const claims = child.#branchClaims()
        for (let i = 0; i < entries.length; i++) {
          const entry = entries[i]!
          const value = values[i]
          keepExternal(value, entry)
          claims.add(entry)
          provision.set(entry.key, {service: entry, value})
        }
        snapshot = provision
      }
    }

    if (snapshot !== undefined) {
      child.scopeInputs = snapshot
      for (const [key, {value}] of snapshot) {
        child.cache.set(key, value === undefined ? UNDEFINED_MARKER : value)
      }
    }
    return child
  }

  #input(key: Key): ServiceInfo | undefined {
    return this.scopeInputs?.get(key)?.service
  }

  #checkScopeParent(): void {
    if (this._disposed) throw this.#closed('createScope()', this, 'Cannot create scope from a disposed container')
    for (let ancestor = this.parent; ancestor !== undefined; ancestor = ancestor.parent) {
      if (ancestor._disposed) {
        throw this.#closed('createScope()', ancestor, 'Cannot create scope: ancestor container is disposed')
      }
    }
  }

  override(key: Key, value: unknown): this {
    const operation = 'override()'
    let existing = this.#overridable(key, operation)
    const replacement = existing.async ? Promise.resolve(value) : value
    if (existing.async) {
      try {
        // Promise.resolve can synchronously run a getter on the supplied value.
        existing = this.#overridable(key, operation)
      } catch (error) {
        if (replacement !== value) void (replacement as Promise<unknown>).catch(() => {})
        throw error
      }
    }
    const info: ServiceInfo = {
      ...existing.info, form: 'override', scope: this.#scope,
      original: existing.info, name: undefined, module: undefined
    }
    keepExternal(value, info)
    keepExternal(replacement, info)
    this.regs.set(key, {...existing, fn: () => replacement, external: true, info})
    this.cache.set(key, replacement === undefined ? UNDEFINED_MARKER : replacement)
    return this
  }

  #overridable(key: Key, operation: string): Registration {
    this.#checkModuleWrite(operation)
    if (this._disposed) {
      throw this.#closed(operation, this, labels => 'Cannot override on a disposed container (key: ' + labels.key(key) + ')')
    }
    if (this.cache.has(key) || this.#claims?.hasRead(key) || this.#hasActiveRead(key)) {
      throw this.#operationError('LATE_OVERRIDE', operation,
        labels => 'Cannot override ' + labels.key(key) + ' because it has already been resolved. Override before resolving the graph.', [
          'Apply the override before starting any resolution that can read this key.',
          'Build a fresh graph or scope if the existing cache still depends on this key.'
        ], labels => this.#overrideContext(key, labels))
    }
    for (let ancestor = this.parent; ancestor !== undefined; ancestor = ancestor.parent) {
      if (ancestor._disposed) {
        throw this.#closed(operation, ancestor, labels => 'Cannot override ' + labels.key(key) + ': ancestor container is disposed')
      }
    }
    let owner: Container | undefined = this
    while (owner !== undefined) {
      const existing = owner.regs.get(key)
      if (existing !== undefined) {
        if (existing.kind === 'scoped' && this.parent === undefined) {
          throw this.#operationError('SCOPE_REQUIRED', operation,
            labels => 'Cannot override scoped ' + labels.key(key) + ' from the root container. Use createScope().',
            ['Create a child scope and apply the override there before resolving the service.'], labels => [
              {heading: 'Registration', lines: [labels.service(existing.info)]},
              {heading: 'Registration modules', lines: labels.registrations([existing.info])}
            ])
        }
        return existing
      }
      owner = owner.parent
    }
    throw this.#operationError('OVERRIDE_NOT_FOUND', operation,
      labels => 'Cannot override ' + labels.key(key) + ': key is not registered', [
        'Register the service or apply its module before overriding it.',
        'Apply the override in the scope that can see the registration.'
    ], () => [{heading: 'Lookup path', lines: this.#lookupLines()}])
  }

  #overrideContext(key: Key, labels: DiagnosticLabels): DiagnosticSection[] {
    const cached = this.cache.has(key) ? this.#visibleInfo(key) : undefined
    const active = resolving.filter(entry => this.#activeRead(entry, key))
    const cachedReaders = this.#claims?.readers(key) ?? []
    const describeReader = ({service, cache, access}: ConsumerInfo): string =>
      labels.service(service) + '; cache owner ' + scopeText(cache) +
      (access === 'resolver' ? '; observed through its resolver outside a resolution frame' :
        access === 'scoped cache' ? '; inherited registration already cached in a descendant' : '')
    return [
      {heading: 'Local cached entry', lines: cached === undefined ? [] : [labels.service(cached)]},
      {heading: 'Active blockers', lines: active.map(entry => describeReader({service: entry.registration.info, cache: entry.owner.#scope}))},
      {heading: 'Cached blockers', lines: cachedReaders.map(describeReader)},
      {heading: 'Registration modules', lines: labels.registrations([
        this.#visibleInfo(key), ...active.map(entry => entry.registration.info), ...cachedReaders.map(entry => entry.service)
      ])}
    ]
  }

  #hasActiveRead(key: Key): boolean {
    return resolving.some(entry => this.#activeRead(entry, key))
  }

  #activeRead(entry: Resolution, key: Key): boolean {
    if (this.#claims !== undefined && entry.reads?.get(this.#claims)?.has(key)) return true
    if (entry.key !== key) return false
    for (let scope: Container | undefined = entry.requester; scope !== undefined; scope = scope.parent) {
      if (scope === this) return true
      if (scope.regs.has(key)) break
    }
    return false
  }

  #recordConsumption(key: Key, owner: Container, reader: ServiceInfo | undefined): void {
    if (this._disposed || owner._disposed) return
    for (let i = resolving.length - 1; i >= 0; i--) {
      const consumer = resolving[i]!
      if (consumer.registration.kind === 'transient') continue
      this.#collectRead(consumer.reads ??= new Map(), key, owner)
      return
    }

    // The resolver identifies its issuing cache, not the continuation using
    // it. Synchronous frames above take precedence over this attribution.
    if (reader !== undefined &&
        this.cache.has(reader.key) && (this.regs.get(reader.key)?.info ?? this.cachedScopedInfo?.get(reader.key)) === reader) {
      this.#keepOwnRead(this, owner, key, {service: reader, cache: this.#scope, access: 'resolver'})
    }
  }

  #keepOwnRead(from: Container | undefined, source: Container, key: Key, consumer: ConsumerInfo): void {
    const claims = this.#branchClaims()
    for (let scope = from; scope !== undefined && !scope._disposed; scope = scope.parent) {
      claims.keepRead(scope.#branchClaims(), key, consumer)
      if (scope === source) break
    }
  }

  #collectRead(reads: DependencyReads, key: Key, owner: Container): void {
    // Only a scope on this lookup path could have changed the value read.
    for (let scope: Container | undefined = this; scope !== undefined; scope = scope.parent) {
      if (scope._disposed) break
      const claims = scope.#branchClaims()
      let keys = reads.get(claims)
      if (keys === undefined) reads.set(claims, keys = new Set())
      keys.add(key)
      if (scope === owner) break
    }
  }

  #keepReads(resolution: Resolution): void {
    if (resolution.reads !== undefined) {
      if (!resolution.owner._disposed) {
        resolution.owner.#branchClaims().keepReads(resolution.reads, {
          service: resolution.registration.info, cache: resolution.owner.#scope
        })
      }
      resolution.reads = undefined
    }
  }

  #operationError(
    code: ErrorCode, operation: string, summary: DiagnosticText, fixes: readonly DiagnosticText[],
    details?: DiagnosticDetails, Type?: typeof Error
  ): Error {
    return diagnostic(code, summary, fixes, labels => {
      return [
        {heading: 'Operation', lines: [operation + ' in ' + scopeText(this.#scope)]},
        {heading: 'Module path', lines: moduleLines(this.tree.module)},
        ...(details?.(labels) ?? [])
      ]
    }, undefined, Type)
  }

  #checkModuleWrite(operation: string): void {
    if (this.tree.module !== undefined) throw this.#moduleRestricted(operation, 'Override and supply inputs outside modules')
  }

  #moduleRestricted(operation: string, summary: string): Error {
    return this.#operationError('MODULE_RESTRICTED_OPERATION', operation, summary, [
      'Return the restricted view from the module, then perform this operation outside use().'
    ])
  }

  #closed(operation: string, scope: Container, summary: DiagnosticText, step?: Step): Error {
    const fixes = ['Resolve or modify the graph before teardown starts.', 'Create a new, open branch for later work.']
    const details = () => [{heading: 'Closed scope', lines: [scopeText(scope.#scope)]}]
    return step === undefined
      ? this.#operationError('CONTAINER_DISPOSED', operation, summary, fixes, details)
      : diagnostic('CONTAINER_DISPOSED', summary, fixes, labels => [...this.#sections(step, labels, 'BRANCH CLOSED'), ...details()])
  }

  #step(key: Key, operation: string, edge?: AccessEdge, service?: ServiceInfo, cache?: ScopeInfo): Step {
    return {key, lookup: this.#scope, cache, service, operation, edge, previous: resolving[resolving.length - 1]?.step}
  }

  #sections(step: Step, labels: DiagnosticLabels, status?: string): DiagnosticSection[] {
    const sections = resolutionSections(step, labels, status)
    sections.push({
      heading: 'Known cached consumers',
      lines: this.#knownDependents(step).map(({service, cache}) => labels.service(service) + '; cache owner ' + scopeText(cache))
    })
    for (let i = resolving.length - 1; i >= 0; i--) {
      const wait = resolving[i]!.wait
      if (wait !== undefined) {
        sections.push(...describeWait(wait.node, labels, false, wait.details))
        break
      }
    }
    return sections
  }

  #visibleInfo(key: Key): ServiceInfo | undefined {
    if (this._disposed) return undefined
    const local = this.regs.get(key)?.info ?? this.cachedScopedInfo?.get(key) ?? this.#input(key)
    if (local !== undefined) return local
    for (let scope = this.parent; scope !== undefined && !scope._disposed; scope = scope.parent) {
      const service = scope.regs.get(key)?.info
      if (service !== undefined) return service
    }
    return undefined
  }

  #lookupLines(): string[] {
    const lines: string[] = []
    for (let scope: Container | undefined = this; scope !== undefined; scope = scope.parent) {
      lines.push(scopeText(scope.#scope) + ': not registered or provided')
    }
    return lines
  }

  #declaredDependents(step: Step, labels: DiagnosticLabels): DiagnosticSection {
    interface Binding {
      readonly service: ServiceInfo
      readonly scope: ScopeInfo
    }
    const bindings = new Map<ServiceInfo, Map<ScopeInfo, Binding>>()
    const bind = (service: ServiceInfo, lookup: ScopeInfo): Binding => {
      const scope = service.lifetime === 'singleton' || service.form === 'scope input' ? service.scope : lookup
      let scopes = bindings.get(service)
      if (scopes === undefined) bindings.set(service, scopes = new Map())
      let entry = scopes.get(scope)
      if (entry === undefined) scopes.set(scope, entry = {service, scope})
      return entry
    }

    const contexts = new Set([this, resolving[0]?.requester ?? this])
    const reverse = new Map<Binding | Key, Set<Binding>>()
    for (const context of contexts) {
      const visible = new Set<Key>()
      for (let owner: Container | undefined = context; owner !== undefined && !owner._disposed; owner = owner.parent) {
        for (const {info} of owner.regs.values()) {
          if (visible.has(info.key)) continue
          visible.add(info.key)
          if (info.deps === undefined || info.form === 'override') continue
          const lookup = info.lifetime === 'singleton' ? owner : context
          for (const dependency of info.deps) {
            const service = lookup.#visibleInfo(dependency)
            if (service === undefined && (lookup !== this || dependency !== step.key)) continue
            const source = service === undefined ? dependency : bind(service, lookup.#scope)
            let consumers = reverse.get(source)
            if (consumers === undefined) reverse.set(source, consumers = new Set())
            consumers.add(bind(info, lookup.#scope))
          }
        }
      }
    }

    const observed = new Set<Binding>()
    for (const entry of stepPath(step)) {
      if (entry.service !== undefined) observed.add(bind(entry.service, entry.cache ?? entry.lookup))
    }
    for (const {service, cache} of this.#knownDependents(step)) observed.add(bind(service, cache))

    const pending = [step.service === undefined ? step.key : bind(step.service, step.cache ?? step.lookup)]
    const seen = new Set(pending)
    let omitted = 0
    const lines: string[] = []
    for (let i = 0; i < pending.length; i++) {
      for (const consumer of reverse.get(pending[i]!) ?? []) {
        if (seen.has(consumer)) continue
        seen.add(consumer)
        pending.push(consumer)
        if (observed.has(consumer)) continue
        if (lines.length < 8) {
          const {service, scope} = consumer
          lines.push(labels.service(service) + (scope === service.scope ? '' : '; lookup from ' + scopeText(scope)))
        } else omitted++
      }
    }
    if (omitted !== 0) lines.push('… and ' + omitted + ' more')
    return {heading: 'Other declared dependents (potential)', lines}
  }

  #knownDependents(step: Step): ConsumerInfo[] {
    if (step.service === undefined || this.#visibleInfo(step.key) !== step.service) return []
    return this.#claims?.observedDependents(step.key) ?? []
  }

  #otherMissing(step: Step, position: number | undefined, labels: DiagnosticLabels): string[] {
    const deps = step.previous?.service?.deps
    if (position === undefined || deps === undefined) return []
    const keys = new Set<Key>([step.key])
    const lines: string[] = []
    for (let i = position + 1; i < deps.length && lines.length < 3; i++) {
      const key = deps[i]!
      if (keys.has(key)) continue
      keys.add(key)
      if (this.#visibleInfo(key) === undefined) lines.push(labels.key(key) + ' (dependency #' + (i + 1) + ')')
    }
    return lines
  }

  #missing(step: Step, summary: (labels: DiagnosticLabels) => string, position?: number): Error {
    const key = step.key
    let root: Container = this
    while (root.parent !== undefined) root = root.parent
    const elsewhere = root.#claims?.descendantRegistrations(key).filter(entry => entry.form === 'scope input') ?? []
    const code = elsewhere.length === 0 ? 'DEPENDENCY_NOT_FOUND' : 'SCOPE_INPUT_UNAVAILABLE'
    const fixes: DiagnosticText[] = elsewhere.length === 0
      ? [labels => 'Register ' + labels.key(key) + ' in a visible container or apply its module before resolving.',
          'Check the key for a typo. If this key is a scope input, provide it when creating the requesting scope.']
      : ['Resolve from an open scope that inherits the input, or provide it when creating the requesting branch.',
          'If a singleton is requesting the input, move the request-specific dependency out of that singleton.']
    return diagnostic(code, labels => summary(labels) + '. No registration or supplied input is visible from the lookup scope.', fixes, labels => {
      const visible = new Set<Key>()
      for (const key of this.scopeInputs?.keys() ?? []) visible.add(key)
      for (let scope: Container | undefined = this; scope !== undefined && !scope._disposed; scope = scope.parent) {
        for (const candidate of scope.regs.keys()) visible.add(candidate)
      }
      return [
        ...this.#sections(step, labels, 'NOT FOUND'),
        {heading: 'Lookup path', lines: this.#lookupLines()},
        {heading: 'Known input provisions outside the lookup branch', lines: elsewhere.map(labels.service)},
        {heading: 'Similar visible keys', lines: nearKeys(key, visible)},
        {heading: 'Other declared keys not found', lines: this.#otherMissing(step, position, labels)},
        this.#declaredDependents(step, labels)
      ]
    })
  }

  #classDependency(key: Key, index: number): unknown {
    return this.#withAccess(key, 'dependency #' + (index + 1), 'class dependency lookup', () => this.get(key), index)
  }

  #withAccess<T>(key: Key, edge: AccessEdge, operation: string, read: () => T, index?: number, reader?: ServiceInfo): T {
    const previous = this.#access
    this.#access = {key, edge, operation, index, reader}
    try {
      return read()
    } finally {
      this.#access = previous
    }
  }

  get(key: Key): unknown {
    return this.#get(key, false)
  }

  #recordRequest(value: unknown, key: Key, operation: string, edge: AccessEdge | undefined, info: ServiceInfo, cache: ScopeInfo): void {
    const details = waits.get(value as object)?.details?.deref()
    if (details === undefined) return
    const previous = resolving[resolving.length - 1]?.step
    const same = (step: Step): boolean => step.key === key && step.lookup === this.#scope &&
      step.operation === operation && step.previous === previous
    if (same(details.step) || details.requests.some(same)) return
    if (details.requests.length === 16) {
      details.omitted = true
      return
    }
    details.requests.push(this.#step(key, operation, edge, info, cache))
  }

  #get(
    key: Key, allowAsync: boolean, edge?: AccessEdge, operation = allowAsync ? 'getAsync()' : 'get()',
    position?: number, plannedAsync?: boolean, preflight?: PreflightValues
  ): unknown {
    const access = this.#access
    let reader: ServiceInfo | undefined
    if (access !== undefined) {
      this.#access = undefined
      if (access.key === key) {
        edge = access.edge
        operation = access.operation
        position = access.index
        reader = access.reader
      }
    }
    for (let ancestor = this.parent; ancestor !== undefined; ancestor = ancestor.parent) {
      if (ancestor._disposed) {
        const info = this.regs.get(key)?.info ?? this.cachedScopedInfo?.get(key) ?? this.#input(key)
        throw this.#closed(operation, ancestor, labels => 'Ancestor container is disposed (key: ' + labels.key(key) + ')',
          this.#step(key, operation, edge, info))
      }
    }
    const local = this.cache.get(key)
    let owner: Container | undefined = this
    do {
      const reg = owner.regs.get(key)
      if (reg !== undefined) {
        const target = reg.kind === 'singleton' ? owner : this
        this.#checkLookup(key, reg, allowAsync, operation, edge, target.#scope)
        const cached = target === this ? local : target.cache.get(key)
        const modeChanged = plannedAsync !== undefined && plannedAsync !== (reg.async === true)
        if (cached !== undefined) {
          if (modeChanged) this.#asyncPlanError(this.#step(key, operation, edge, reg.info, target.#scope), plannedAsync)
          this.#recordConsumption(key, owner, reader)
          if (reg.external) markExternalPreflightValue(preflight, cached)
          if (cached !== null && typeof cached === 'object') {
            this.#recordRequest(cached, key, operation, edge, reg.info, target.#scope)
          }
          return cached === UNDEFINED_MARKER ? undefined : cached
        }

        const step = this.#step(key, operation, edge, reg.info, reg.kind === 'transient' ? undefined : target.#scope)
        // Deferred producers still track lifetime and reads. Only preflight
        // recurses synchronously. Promise adoption is checked by followWait.
        const cycle = resolving.find(entry => entry.key === key && entry.owner === target && entry.wait === undefined)
        if (cycle !== undefined) {
          const cyclePath = stepPath(step)
          throw diagnostic('SYNC_CYCLE',
            labels => 'Circular dependency detected: ' + cyclePath.map(entry => labels.key(entry.key)).join(' -> ') + '.', [
            'Remove the dependency on the closing edge or extract the shared dependency.',
            'If the target can be read after initialization, inject its managed Lazy<T> companion through a compatible lifetime.'
          ], labels => [
            ...this.#sections(step, labels, 'CYCLE'),
            {heading: 'Closing dependency edge', lines: [
              labels.service(step.previous!.service!) + ' → ' + labels.service(reg.info)
            ]}
          ])
        }
        if (modeChanged) this.#asyncPlanError(step, plannedAsync)

        const resolution = {key, owner: target, requester: this, registration: reg, step}
        let value: unknown
        resolving.push(resolution)
        try {
          value = reg.kind === 'transient' ? reg.fn!(this) : target.#createCachedService(reg)
          this.#keepReads(resolution)
        } finally {
          resolving.pop()
        }
        if (reg.kind === 'scoped' && owner !== this) {
          this.#keepOwnRead(this.parent, owner, key, {service: reg.info, cache: this.#scope, access: 'scoped cache'})
        }
        this.#recordConsumption(key, owner, reader)
        if (reg.external) markExternalPreflightValue(preflight, value)
        return value
      }

      // Inputs and instances of inherited scoped registrations have no local row.
      if (owner === this && local !== undefined) {
        const info = (this.cachedScopedInfo?.get(key) ?? this.#input(key))!
        this.#checkLifetime(key, 'scoped', undefined, operation, edge, info, this.#scope)
        if (!allowAsync && info.async) this.#syncAccessError(this.#step(key, operation, edge, info, this.#scope))
        if (plannedAsync !== undefined && plannedAsync !== info.async) {
          this.#asyncPlanError(this.#step(key, operation, edge, info, this.#scope), plannedAsync)
        }
        // The requesting scope owns the cache. Read tracking still covers the
        // path to the registration or scope that originally provided the input.
        let source: Container = this
        while (source.#scope !== info.scope) source = source.parent!
        this.#recordConsumption(key, source, reader)
        if (info.form === 'scope input' || info.form === 'override') markExternalPreflightValue(preflight, local)
        if (local !== null && typeof local === 'object') {
          this.#recordRequest(local, key, operation, edge, info, this.#scope)
        }
        return local === UNDEFINED_MARKER ? undefined : local
      }
      if (owner._disposed) {
        throw this.#closed(operation, owner, labels => 'Container is disposed (key: ' + labels.key(key) + ')', this.#step(key, operation, edge))
      }
      owner = owner.parent
    } while (owner !== undefined)
    if (typeof key !== 'string' && typeof key !== 'symbol') {
      throw diagnostic('INVALID_ARGUMENT', labels => 'Invalid lookup key: ' + labels.key(key), ['Pass a string or symbol key.'],
        labels => this.#sections(this.#step(key, operation, edge), labels, 'INVALID KEY'))
    }
    throw this.#missing(this.#step(key, operation, edge), labels => 'Key ' + labels.key(key) + ' not found', position)
  }

  #checkLookup(
    key: Key, reg: Registration, allowAsync: boolean, operation: string, edge?: AccessEdge, cache?: ScopeInfo
  ): void {
    if (reg.kind === 'scoped' && this.parent === undefined) {
      const step = this.#step(key, operation, edge, reg.info)
      const delegated = resolving.some(entry => entry.owner === this && entry.registration.kind === 'singleton')
      const reason = delegated
        ? ' A cached singleton is resolving its dependencies from the root.'
        : ' Use createScope().'
      throw diagnostic('SCOPE_REQUIRED',
        labels => 'Scoped ' + labels.key(key) + ' cannot be resolved from the root container.' + reason,
        delegated
          ? ['Resolve request-dependent consumers as scoped services so they read from the requesting scope.',
              'Pass request-specific data to singleton methods explicitly.']
          : ['Create an open child scope and resolve the service through that scope.'],
        labels => this.#sections(step, labels, 'SCOPE REQUIRED'))
    }
    this.#checkLifetime(key, reg.kind, reg.safeLazy, operation, edge, reg.info, cache)
    if (this.parent === undefined && reg.info.target !== undefined) {
      const path = this.#lazyScopeRequirement(reg.info.target)
      if (path !== undefined) {
        const step = this.#step(key, operation, edge, reg.info)
        throw diagnostic('SCOPE_REQUIRED',
          labels => 'Lazy companion ' + labels.key(key) + ' cannot be resolved from the root container. Use createScope().',
          ['Acquire the lazy companion through an open child scope.'], labels => [
            ...this.#sections(step, labels, 'SCOPE REQUIRED'),
            {heading: 'Scope requirement', lines: path.map(labels.service)}
          ])
      }
    }
    if (!allowAsync && reg.async === true) this.#syncAccessError(this.#step(key, operation, edge, reg.info, cache))
  }

  #lazyScopeRequirement(target: ServiceInfo): readonly ServiceInfo[] | undefined {
    const pending = [[target]]
    const seen = new Set<ServiceInfo>()
    while (pending.length !== 0) {
      const path = pending.pop()!
      const service = path[path.length - 1]!
      if (service.lifetime === 'scoped') return path
      if (service.lifetime === 'singleton' || seen.has(service)) continue
      seen.add(service)

      // Only visible, declared edges establish a scope requirement before construction.
      if (service.target !== undefined) pending.push([...path, service.target])
      for (const key of service.deps ?? []) {
        const dependency = this.#visibleInfo(key)
        if (dependency !== undefined) pending.push([...path, dependency])
      }
    }
    return undefined
  }

  #syncAccessError(step: Step): never {
    const service = step.service!
    const fixes = step.operation === 'factory resolver preflight' || step.operation === 'factory resolver.get()'
      ? ['Use registerAsyncFactory() and pass this service in the positional dependency tuple.']
      : step.operation === 'class dependency lookup'
        ? ['Register the asynchronous dependency before the class so the class registration can infer async mode.']
        : ['Use getAsync() on the requesting container at this read boundary.']
    throw diagnostic('ASYNC_ACCESS', labels => 'Async service ' + labels.key(step.key) + ' requires getAsync()', fixes, labels => [
      ...this.#sections(step, labels, 'SYNC READ REJECTED'),
      {heading: 'Async dependency origin', lines: asyncOrigin(service, labels)},
      this.#declaredDependents(step, labels)
    ])
  }

  #asyncPlanError(step: Step, plannedAsync: boolean): never {
    const service = step.service!
    const mode = (async: boolean): string => async ? 'asynchronous' : 'synchronous'
    throw diagnostic('ASYNC_DEPENDENCY_PLAN', labels =>
      'Dependency ' + labels.key(step.key) + ' was planned as ' + mode(plannedAsync) +
      ' at registration and resolves as ' + mode(service.async) + '.', [
      'Register declarative asynchronous dependencies before registering the factory or class that consumes them.',
      'Use a scope input for a late value that should be passed through synchronously, including a Promise-valued input.'
    ], labels => [
      ...this.#sections(step, labels, 'DEPENDENCY MODE CHANGED'),
      {heading: 'Async dependency origin', lines: asyncOrigin(service, labels)}
    ])
  }

  #checkLifetime(
    key: Key, kind: Lifetime, safeLazy: true | undefined, operation: string,
    edge: AccessEdge | undefined, service: ServiceInfo, cache: ScopeInfo | undefined
  ): void {
    if (kind === 'singleton' || safeLazy) return
    for (let i = resolving.length - 1; i >= 0; i--) {
      const entry = resolving[i]!
      if (entry.registration.kind === 'singleton') {
        const lazyTarget = service.target
        throw diagnostic('LIFETIME_VIOLATION', labels => {
          const subject = lazyTarget === undefined
            ? kind + ' ' + labels.key(key)
            : 'lazy companion ' + labels.key(key) + ' for ' + lazyTarget.lifetime + ' ' + labels.key(lazyTarget.key)
          return 'Singleton ' + labels.key(entry.key) + ' cannot depend on ' + subject + '.'
        }, [
          'Give request-dependent consumers a lifetime compatible with the dependency.',
          'Pass short-lived data to singleton methods explicitly, or extract the singleton-safe part of the dependency.'
        ], labels => [
            ...this.#sections(this.#step(key, operation, edge, service, cache), labels),
            {heading: 'Invalid dependency', lines: [
              'Singleton consumer: ' + labels.service(entry.registration.info),
              'Dependency: ' + labels.service(service),
              ...(lazyTarget === undefined ? [] : ['Lazy target: ' + labels.service(lazyTarget)])
            ]},
            this.#declaredDependents(entry.step, labels)
          ])
      }
    }
  }

  getAsync(key: Key): Promise<unknown> {
    try {
      return Promise.resolve(this.#get(key, true))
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

  #checkOwnership(value: unknown, info: ServiceInfo): void {
    const previous = claimOwnership(value, this.#scope, info)
    if (previous === undefined || previous.owner === this.#scope) return
    const summary = (labels: DiagnosticLabels): string => {
      const source = previous.owner === undefined ? 'externally owned' :
        'owned by another container as ' + labels.key(previous.service.key)
      return 'Disposable resource for ' + labels.key(info.key) + ' is already ' + source + '.'
    }
    const fixes = previous.owner === undefined
      ? ['Use the externally managed value directly and leave its teardown to its owner.',
          'Return a fresh resource if this container should own cleanup.']
      : ['Use the original service as a dependency or return a fresh resource for this cache owner.']
    const details = (labels: DiagnosticLabels): DiagnosticSection[] => [
      {heading: 'Attempted cache owner', lines: [labels.service(info) + '; cache owner ' + scopeText(this.#scope)]},
      {heading: 'Original owner', lines: [
        labels.service(previous.service) + (previous.owner === undefined ? '; externally owned' : '; cache owner ' + scopeText(previous.owner))
      ]},
      {heading: 'Registration modules', lines: labels.registrations([info, previous.service])}
    ]
    throw this.#operationError('RESOURCE_OWNERSHIP', 'container teardown', summary, fixes, details)
  }

  #createCachedService(reg: Registration): unknown {
    const previous = this.#blockingDisposal
    this.#blockingDisposal = true
    try {
      const value = reg.fn!(this)
      const info = reg.info
      if (!reg.external && value !== this) claimOwnership(value, this.#scope, info)
      this.cache.set(info.key, value === undefined ? UNDEFINED_MARKER : value)
      if (reg.kind === 'scoped') (this.cachedScopedInfo ??= new Map()).set(info.key, info)
      if (!reg.external) this.owned.push({value, service: info, details: waits.get(value as object)?.details?.deref()})
      return value
    } finally {
      this.#blockingDisposal = previous
    }
  }

  get disposed(): boolean {
    return this._disposed
  }

  #disposalBlocked(operation: string, reentrant: boolean, entry = this.#disposalEntry): Error {
    let active: Resolution | undefined
    for (let i = resolving.length - 1; i >= 0; i--) {
      const entry = resolving[i]!
      if (entry.owner === this && entry.registration.kind !== 'transient') {
        active = entry
        break
      }
    }
    return this.#operationError(reentrant ? 'REENTRANT_DISPOSAL' : 'DISPOSAL_DURING_INITIALIZATION', operation,
      reentrant ? REENTRANT_DISPOSAL_ERROR : CREATION_DISPOSAL_ERROR,
      reentrant
        ? ['Let this disposer finish without calling or returning its own container disposal Promise.',
            'Coordinate additional cleanup from the outer lifecycle boundary.']
        : ['Move teardown outside the cached factory or constructor, after initialization can finish.'],
      labels => [
        ...(active === undefined ? [] : this.#sections(active.step, labels, 'INITIALIZING')),
        {heading: 'Disposer in progress', lines: entry === undefined ? [] : [labels.service(entry.service) + ' — ' + entry.state.phase]}
      ])
  }

  #takeOwnedInstances(): Owned[] {
    const instances = this.owned
    this.owned = []
    if (instances.length < 2) return instances

    // Keep the first creation record for every alias.
    const seen = new Set<unknown>()
    let write = 0
    for (const entry of instances) {
      if (seen.has(entry.value)) continue
      seen.add(entry.value)
      instances[write++] = entry
    }
    instances.length = write
    return instances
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
    const operation = 'dispose()'
    if (this.tree.module !== undefined) return Promise.reject(this.#moduleRestricted(operation, 'Dispose containers outside modules'))
    if (this.#blockingDisposal) {
      return Promise.reject(this.#disposalBlocked(operation, this.#blockingDisposal === 'disposer'))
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
    const wait: Wait = {scope: this.#scope, dependencies: [], origin: undefined}
    waits.set(promise, wait)

    void this.#disposeInstances(instances, wait).then(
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

  async #disposeInstances(instances: Owned[], wait: Wait): Promise<void> {
    let pending: Promise<void>[] | undefined
    let failures: Map<number, TeardownFailure> | undefined

    // Observe every pending initialization before the first await.
    for (let i = 0; i < instances.length; i++) {
      const entry = instances[i]!
      const inst = entry.value
      if (inst == null) continue

      let phase = 'reading initialization then'
      let initialization: Wait | undefined
      const recordFailure = (error: unknown): void => {
        (failures ??= new Map()).set(i, {error, service: entry.service, phase, wait: initialization})
      }
      this.#blockingDisposal = 'disposer'
      const state = {phase}
      this.#disposalEntry = {service: entry.service, state}
      try {
        const then = (inst as {then?: unknown}).then
        if (typeof then === 'function') {
          phase = 'awaiting cached initialization'
          state.phase = phase
          initialization = waits.get(inst as object)
          const normalized = this.#awaitCleanup<unknown>(inst, then, entry.service, state)
          const continuation = normalized.then
          pending ??= []
          const observed: Promise<void> = Reflect.apply(continuation, normalized, [
            (value: unknown) => {
              try {
                // Initialization may discover its source after teardown starts.
                inheritOwnership(value, initializationOrigin(inst))
                entry.value = value
              } catch (error) {
                phase = 'recording ownership of the initialized resource'
                recordFailure(error)
              }
            },
            recordFailure
          ])
          if (normalized === inst && continuation === nativeThen) {
            followWait(wait, inst, 'teardown awaits cached initialization', entry.service)
          }
          pending.push(observed)
        }
      } catch (error) {
        recordFailure(error)
      } finally {
        this.#blockingDisposal = false
        this.#disposalEntry = undefined
      }
    }

    if (pending !== undefined) {
      await Promise.all(pending)
      wait.dependencies.length = 0

      // Keep the earliest cache creation for each resource, including async aliases.
      const seen = new Set<unknown>()
      for (let i = 0; i < instances.length; i++) {
        const entry = instances[i]!
        if (entry.value == null || failures?.has(i)) continue
        if (seen.has(entry.value)) entry.value = undefined
        else seen.add(entry.value)
      }
    }

    const errors: TeardownFailure[][] = []
    const failedInitializations = new Map<unknown, TeardownFailure[]>()
    for (let i = instances.length - 1; i >= 0; i--) {
      const failure = failures?.get(i)
      if (failure !== undefined) {
        const previous = failedInitializations.get(failure.error)
        if (previous === undefined) {
          const sources = [failure]
          failedInitializations.set(failure.error, sources)
          errors.push(sources)
        } else {
          previous.push(failure)
        }
        continue
      }

      const entry = instances[i]!
      const inst = entry.value as DisposableLike | null | undefined
      if (inst == null || inst === this) continue
      const state = {phase: 'reading Symbol.asyncDispose'}
      try {
        const result = this.#invokeDisposer(inst, entry.service, wait, state)
        if (result !== undefined) await result
      } catch (error) {
        errors.push([{error, service: entry.service, phase: state.phase}])
      } finally {
        wait.dependencies.length = 0
      }
    }
    this.#throwTeardownFailures('dispose()', errors)
  }

  #invokeDisposer(
    inst: DisposableLike, service: ServiceInfo, wait: Wait, state: {phase: string}
  ): Promise<void> | undefined {
    this.#blockingDisposal = 'disposer'
    this.#disposalEntry = {service, state}
    try {
      let protocol = '[Symbol.asyncDispose]()'
      let method: (() => void | PromiseLike<void>) | undefined = inst[asyncDispose]
      if (typeof method !== 'function') {
        protocol = '[Symbol.dispose]()'
        state.phase = 'reading Symbol.dispose'
        method = inst[dispose]
      }
      if (typeof method !== 'function') {
        protocol = '.dispose()'
        state.phase = 'reading dispose'
        method = inst.dispose
      }
      if (typeof method !== 'function') return undefined
      state.phase = 'checking ownership for ' + protocol
      this.#checkOwnership(inst, service)
      state.phase = 'invoking ' + protocol
      const result = Reflect.apply(method, inst, [])

      if (result === this.disposePromise) {
        throw this.#disposalBlocked('result of ' + protocol, true)
      }
      state.phase = 'reading the result of ' + protocol
      const then = result?.then
      if (typeof then !== 'function') return undefined
      state.phase = 'awaiting the result of ' + protocol
      const completion = this.#awaitCleanup<void>(result, then, service, state)
      // The next await uses the internal Promise reaction when its constructor
      // is the native one. A constructor accessor can change that path.
      if (completion === result &&
          (Object.getOwnPropertyDescriptor(result, 'constructor') ??
            Object.getOwnPropertyDescriptor(Promise.prototype, 'constructor'))?.value === Promise) {
        followWait(wait, result, protocol + ' returned a Promise for teardown to await', service)
      }
      return completion
    } finally {
      this.#blockingDisposal = false
      this.#disposalEntry = undefined
    }
  }

  #awaitCleanup<T>(value: unknown, then: Function, service: ServiceInfo, state: {phase: string}): Promise<T> {
    const activeDisposal = this.disposePromise!
    const entry = {service, state}
    return disposalPromise<T>(value, then, (invoke) => {
      const previous = this.#blockingDisposal
      const previousEntry = this.#disposalEntry
      this.#blockingDisposal = 'disposer'
      this.#disposalEntry = entry
      try {
        invoke()
      } finally {
        this.#blockingDisposal = previous
        this.#disposalEntry = previousEntry
      }
    }, result => result === activeDisposal
      ? this.#disposalBlocked(state.phase, true, entry)
      : undefined)
  }

  #throwTeardownFailures(operation: string, errors: readonly (readonly TeardownFailure[])[]): void {
    if (errors.length === 0) return
    if (errors.length === 1) throw errors[0]![0]!.error
    const causes = errors.map(group => group[0]!.error)
    const prefix = operation === 'dispose()' ? 'Container.dispose' : 'Container[Symbol.dispose]'
    throw diagnostic('TEARDOWN_FAILED', prefix + ': multiple teardown errors', [
      'Inspect the original causes in AggregateError.errors and fix the listed initialization or disposal phases.'
    ], labels => {
      const lines: string[] = []
      const services: ServiceInfo[] = []
      for (let i = 0; i < errors.length; i++) {
        for (const failure of errors[i]!) {
          const {service, phase, wait} = failure
          services.push(service)
          lines.push('#' + (i + 1) + ' ' + labels.service(service) + ' — ' + phase)
          const details = wait?.details?.deref()
          if (details === undefined) continue
          const path = stepPath(details.step).map(step => labels.key(step.key) + ' in ' + scopeText(step.lookup))
          lines.push('    Original request: ' + path.join(' → '))
          const failed = details.failedDependency ?? wait?.dependencies.find(edge => edge.kind === 'returned initialization Promise')?.target
          if (failed !== undefined) lines.push('    Rejected dependency: ' + waitLabel(failed, labels))
          for (const section of describeWait(wait!, labels, false)) {
            for (const line of section.lines) lines.push('    ' + section.heading + ': ' + line)
          }
        }
      }
      return [
        {heading: 'Operation', lines: [operation + ' in ' + scopeText(this.#scope)]},
        {heading: 'Failures in .errors order', lines},
        {heading: 'Registration modules', lines: labels.registrations(services)}
      ]
    }, causes)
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

  #beginDisposal(): Owned[] {
    this._disposed = true
    const instances = this.#takeOwnedInstances()

    // Release live graph state before calling any user cleanup.
    this.cache.clear()
    this.regs.clear()
    this.scopeInputs = undefined
    this.cachedScopedInfo = undefined
    this.#claims?.close()
    this.#claims = undefined
    this.parent = undefined

    return instances
  }

  #asyncTeardownRequired(summary: string, service: ServiceInfo, phase: string): Error {
    return this.#operationError('ASYNC_TEARDOWN_REQUIRED', '[Symbol.dispose]()', summary,
      ['Use `await using` or await container.dispose() for async teardown.'], labels => [
        {heading: 'Resource', lines: [labels.service(service) + '; cache owner ' + scopeText(this.#scope)]},
        {heading: 'Phase', lines: [phase]},
        {heading: 'Registration modules', lines: labels.registrations([service])}
      ])
  }

  public [dispose](): void {
    const operation = '[Symbol.dispose]()'
    if (this.tree.module !== undefined) throw this.#moduleRestricted(operation, 'Dispose containers outside modules')
    if (this._disposed) return
    if (this.#blockingDisposal) throw this.#disposalBlocked(operation, false)

    const instances = this.#beginDisposal()
    const errors: TeardownFailure[][] = []
    for (let i = instances.length - 1; i >= 0; i--) {
      const {value, service} = instances[i]!
      const inst = value as DisposableLike | null | undefined
      if (inst == null || inst === this) continue
      const state = {phase: 'reading initialization then'}
      this.#blockingDisposal = 'disposer'
      this.#disposalEntry = {service, state}
      try {
        const initialized = (inst as {then?: unknown}).then
        if (typeof initialized === 'function') {
          observePromiseRejection(inst)
          state.phase = 'checking for pending or Promise-valued initialization'
          const origin = service.async ? 'a Promise from an async factory' : 'a thenable service value'
          throw this.#asyncTeardownRequired('Sync [Symbol.dispose] called on a container that cached ' + origin + '.',
            service, state.phase)
        }

        state.phase = 'reading Symbol.dispose'
        const sync = inst[dispose]
        if (typeof sync !== 'function') state.phase = 'reading dispose'
        const method = typeof sync === 'function' ? sync : inst.dispose
        if (typeof method !== 'function') continue

        const name = method === sync ? '[Symbol.dispose]()' : '.dispose()'
        state.phase = 'checking ownership for ' + name
        this.#checkOwnership(inst, service)
        state.phase = 'invoking ' + name
        const result = Reflect.apply(method, inst, [])
        state.phase = 'reading the result of ' + name
        const then = result?.then
        if (typeof then === 'function') {
          observePromiseRejection(result)
          throw this.#asyncTeardownRequired('Sync [Symbol.dispose] called on a resource whose ' + name + ' returned a Promise.',
            service, state.phase)
        }
      } catch (error) {
        errors.push([{error, service, phase: state.phase}])
      } finally {
        this.#blockingDisposal = false
        this.#disposalEntry = undefined
      }
    }
    this.#throwTeardownFailures(operation, errors)
  }
}
