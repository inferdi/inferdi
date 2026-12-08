import {expectTypeOf, it} from 'vitest'
import {
  Container as Production,
  type AsyncLazy,
  type AsyncSpec,
  type DependenciesMap,
  type Lazy,
  type Module,
  type ModuleContainer,
  type Spec,
  type WithScope
} from '../src/production'
import {Container as Development} from '../src/development'
import {Container as Testing} from '../src/testing'

declare const Contract: typeof import('../src/Contract').Container

type Configuration = {port: number}
type Graph = {config: Spec<Configuration>; address: Spec<string, 'scoped'>}

const application: Module<{config: Spec<Configuration>}, {address: Spec<string, 'scoped'>}> =
  (c) => c.registerFactory('address', (r) => `:${r.get('config').port}`, 'scoped')

it('requires a scope input object in both constructor signatures', () => {
  const production = new Production().declareScopeInputs<{request: number}>()
  const development = new Development().declareScopeInputs<{request: number}>()
  const input = Object.assign(() => {}, {request: 1})
  expectTypeOf(production.createScope(input).get('request')).toEqualTypeOf<number>()
  expectTypeOf(development.createScope(input).get('request')).toEqualTypeOf<number>()
  expectTypeOf(production.createScope().has('request')).toEqualTypeOf<boolean>()
  // @ts-expect-error — null is not a scope input record
  production.createScope(null)
  // @ts-expect-error — a primitive is not a scope input record
  development.createScope('text')
})

it('keeps only keys ready in every container or module view in a union', () => {
  const root = new Production()
    .declareScopeInputs<{request: number}>()
    .registerValue('common', 1)
    .registerValue('rootOnly', 2)
    .registerValue('mixedMode', 3)
    .registerFactory('mixedLifetime', () => 4, 'transient')
    .registerFactory('requestValue', r => r.get('request'), ['request'], 'scoped')
  const alternate = new Production()
    .declareScopeInputs<{request: number}>()
    .registerValue('common', 1)
    .registerValue('alternateOnly', 2)
    .registerAsyncFactory('mixedMode', () => 3, [])
    .registerFactory('mixedLifetime', () => 4, 'scoped')
    .registerFactory('requestValue', r => r.get('request'), ['request'], 'scoped')
  const supplied = root.createScope({request: 8})
  const alternateSupplied = alternate.createScope({request: 9})
  const alternateMissing = alternate.createScope()

  expectTypeOf<Production.ReadyKeys<typeof root | typeof alternate>>().toEqualTypeOf<'common' | 'mixedMode'>()
  expectTypeOf<Production.ReadyKeys<typeof root | typeof alternateSupplied>>()
    .toEqualTypeOf<'common' | 'mixedMode' | 'mixedLifetime'>()
  expectTypeOf<Production.SyncReadyKeys<typeof root | typeof alternateSupplied>>().toEqualTypeOf<'common' | 'mixedLifetime'>()
  expectTypeOf<Production.ReadyKeys<typeof supplied | typeof alternateSupplied>>()
    .toEqualTypeOf<'common' | 'mixedMode' | 'mixedLifetime' | 'request' | 'requestValue'>()
  expectTypeOf<Development.SyncReadyKeys<typeof supplied | typeof alternateMissing>>().toEqualTypeOf<'common' | 'mixedLifetime'>()

  type RootView = ModuleContainer<{common: Spec<number>; remote: AsyncSpec<number>; rootOnly: Spec<number>}, false>
  type ScopedView = ModuleContainer<{common: Spec<number>; remote: Spec<number>; scopedOnly: Spec<number, 'scoped'>}, true>
  expectTypeOf<Production.ReadyKeys<RootView | ScopedView>>().toEqualTypeOf<'common' | 'remote'>()
  expectTypeOf<Testing.SyncReadyKeys<RootView | ScopedView>>().toEqualTypeOf<'common'>()

  function resolveSync<T extends DependenciesMap, Scope extends boolean,
    K extends Production.SyncReadyKeys<Production<T, true, Scope>>>(c: Production<T, true, Scope>, key: K) {
    return c.get(key)
  }
  function resolveAsync<T extends DependenciesMap, Scope extends boolean,
    K extends Production.ReadyKeys<Production<T, true, Scope>>>(c: Production<T, true, Scope>, key: K) {
    return c.getAsync(key)
  }
  expectTypeOf(resolveSync(supplied, 'request')).toEqualTypeOf<number>()
  expectTypeOf(resolveAsync(alternate, 'mixedMode')).toEqualTypeOf<Promise<number>>()
  // @ts-expect-error — a generic sync resolver must reject a declarative async key
  resolveSync(alternate, 'mixedMode')
  // @ts-expect-error — the scope exists but its input is still absent
  resolveAsync(alternateMissing, 'requestValue')
})

it('shares module requirements, graph inference and readiness across entry points', () => {
  const create = () => ({port: 80})
  const production = new Production().registerFactory('config', create).use(application)
  const development = new Development().registerFactory('config', create).use(application)
  const testing = new Testing().registerFactory('config', create).use(application)
  const accepts = (_: Production<Graph>) => {}
  accepts(production)
  accepts(development)
  accepts(testing)
  expectTypeOf<Production.Resolve<typeof testing>>().toEqualTypeOf<{config: Configuration; address: string}>()
  expectTypeOf<Testing.Resolve<typeof production>>().toEqualTypeOf<{config: Configuration; address: string}>()
  expectTypeOf(development.createScope().get('address')).toEqualTypeOf<string>()

  testing.override('config', {port: 81})
  const tagged = Object.assign(testing, {fixture: true as const})
  expectTypeOf(tagged.override('config', {port: 80})).toEqualTypeOf<typeof tagged>()
  development.createScope().override('config', {port: 82})
  // @ts-expect-error — the application entry has no override capability
  production.override('config', {port: 82})
  // @ts-expect-error — overrides must supply the complete inferred service
  testing.override('config', {})
  // @ts-expect-error — tests construct graphs using the same fluent API
  new Testing<Graph>()
  // @ts-expect-error — runtime selection cannot be asserted through a type argument
  new Production<{}, true, true>()
  // @ts-expect-error — select the runtime through module resolution
  new Production({fast: true})
  // @ts-expect-error — the development entry likewise takes no options
  new Development({fast: false})
})

it('permits scoped keys only on a child and carries that restriction through declarative edges', () => {
  class Result {
    constructor(readonly value: number) {}
  }
  const root = new Production()
    .registerValue('seed', 1)
    .registerFactory('scoped', () => 2, 'scoped', 'scopedLazy')
    .registerClass('class', Result, ['scoped'], 'transient')
    .registerFactory('reader', (r) => r.get('scoped'), ['scoped'], 'transient', 'readerLazy')
    .registerAsyncFactory('remote', (value) => value * 2, ['reader'], 'transient', 'remoteLazy')
    .registerClass('downstream', Result, ['remote'], 'transient')
    .registerFactory('independent', (r) => r.get('seed'), 'transient')

  expectTypeOf<Production.ReadyKeys<typeof root>>().toEqualTypeOf<'seed' | 'independent'>()
  // @ts-expect-error — cold scoped resolution needs a child
  root.get('scoped')
  // @ts-expect-error — the wrapper would capture the root
  root.get('scopedLazy')
  // @ts-expect-error — the transient constructor depends on a scoped service
  root.get('class')
  // @ts-expect-error — deps-aware factories propagate scope state to the lazy companion
  root.get('readerLazy')
  // @ts-expect-error — scope state propagates across sync and async edges
  root.getAsync('downstream')
  // @ts-expect-error — the async wrapper would capture the root
  root.get('remoteLazy')

  const child = root.createScope()
  expectTypeOf(child.get('scopedLazy')).toEqualTypeOf<Lazy<number>>()
  expectTypeOf(child.get('readerLazy')).toEqualTypeOf<Lazy<number>>()
  expectTypeOf(child.get('class')).toEqualTypeOf<Result>()
  expectTypeOf(child.get('remoteLazy')).toEqualTypeOf<AsyncLazy<number>>()
  expectTypeOf(child.createScope().getAsync('downstream')).toEqualTypeOf<Promise<Result>>()
  expectTypeOf<Production.SyncReadyKeys<typeof child>>().toEqualTypeOf<
    'seed' | 'scoped' | 'scopedLazy' | 'class' | 'reader' | 'readerLazy' | 'remoteLazy' | 'independent'
  >()
  const contextual = child.use(view => view.registerFactory('scopedResult', r => r.get('scoped'), 'transient'))
  expectTypeOf(contextual.get('scopedResult')).toEqualTypeOf<number>()

  const scopedOnly = (view: ModuleContainer<{scoped: Spec<number, 'scoped'>}, true>) =>
    view.registerValue('result', view.get('scoped') * 2)
  // @ts-expect-error — a module with a child-only parameter cannot execute on the root
  root.use(scopedOnly)
  expectTypeOf(child.use(scopedOnly).get('result')).toEqualTypeOf<number>()
  const known = new Production().registerFactory('scoped', () => 1, 'scoped')
  const neutral = (_: Production<{scoped: Spec<number, 'scoped'>}>) => {}
  neutral(known)
  neutral(known.createScope())
  const typed: Production.Scope<{scoped: Spec<number, 'scoped'>}> = known.createScope()
  expectTypeOf(typed.get('scoped')).toEqualTypeOf<number>()
  expectTypeOf<Production.ReadyKeys<typeof known | typeof typed>>().toEqualTypeOf<never>()
  // @ts-expect-error — a root cannot be used where a child scope is required
  const invalid: typeof typed = known
  void invalid
})

it('checks lifetime unions and exposes read operations only in closure factories', () => {
  function checked(lifetime: 'scoped' | 'transient') {
    const root = new Development()
      .registerFactory('maybeScoped', () => 1, lifetime)
      .registerFactory('scoped', () => 12, 'scoped')
    // @ts-expect-error — the lifetime can be scoped at runtime
    root.getAsync('maybeScoped')
    expectTypeOf(root.createScope().get('maybeScoped')).toEqualTypeOf<number>()
    root.registerFactory('maybeScopedReader', r => {
      // @ts-expect-error — the factory can run at the root if it is transient
      r.get('scoped')
      return 1
    }, lifetime)
    root.registerFactory('singleton', r => {
      // @ts-expect-error — the resolver cannot open a child to capture scoped state
      r.createScope()
      // @ts-expect-error — registration belongs to composition, outside the resolver
      r.registerValue('dynamic', 1)
      // @ts-expect-error — lifecycle operations belong to the container owner
      r.dispose()
      return r.has('scoped')
    })
    root.registerFactory('scopedReader', r => r.get('scoped'), 'scoped')
  }
  void checked
})

it('limits deps-aware reads to keys guaranteed by the tuple', () => {
  const token = Symbol()
  const root = new Production()
    .registerValue('left', 1)
    .registerValue('right', 2)
    .registerValue(token, true)
  function add(
    one: 'left' | 'right',
    either: readonly ['left', typeof token] | readonly [typeof token, 'right'],
    later: readonly ('left' | 'right')[],
    tail: readonly [...('left' | 'right')[], typeof token],
    mutable: ['left']
  ) {
    root.registerFactory('one', r => {
      // @ts-expect-error — the single position might select the other key
      return r.get('left')
    }, [one])
    root.registerFactory('either', r => {
      // @ts-expect-error — the key is absent in one tuple branch
      r.get('right')
      return r.get(token)
    }, either)
    root.registerFactory('later', r => {
      // @ts-expect-error — the array may be empty
      return r.get('left')
    }, later)
    root.registerFactory('tail', r => r.get(token), tail)
    // @ts-expect-error — a mutable tuple can lose required positions
    root.registerFactory('mutable', () => 0, mutable)
  }
  void add
})

it('allows named modules to expose interfaces while retaining their graph state', () => {
  interface Mailer { send(): void }
  class Live implements Mailer {
    close() {}
    send() {}
  }
  class Fixture implements Mailer {
    calls = 0
    send() { this.calls++ }
  }
  const named: Module<{live: Spec<boolean>}, {mailer: Spec<Mailer>}> = c =>
    c.get('live') ? c.registerClass('mailer', Live, []) : c.registerClass('mailer', Fixture, [])
  const scoped = new Production().registerFactory('request', () => 1, 'scoped')
    .registerFactory('derived', r => r.get('request'), ['request'], 'transient')
  const requiresScope: Module<{derived: WithScope<Spec<number, 'transient'>>}, {}> = c => c
  const requiresRootAccess: Module<{derived: Spec<number, 'transient'>}, {}> = c => c
  // @ts-expect-error — a module promising a root-safe dependency cannot receive a scope-only service
  scoped.use(requiresRootAccess)
  expectTypeOf(scoped.use(requiresScope).createScope().get('derived')).toEqualTypeOf<number>()
  expectTypeOf(new Production().registerFactory('live', () => true).use(named).get('mailer'))
    .toEqualTypeOf<Mailer>()
  // @ts-expect-error — widening service values preserves exact lifetime
  const wrongLifetime: Module<{}, {mailer: Spec<Mailer>}> = c => c.registerClass('mailer', Live, [], 'transient')
  // @ts-expect-error — widening service values preserves the declarative mode
  const wrongMode: Module<{}, {mailer: AsyncSpec<Mailer>}> = c => c.registerClass('mailer', Live, [])
  const wrongScope: Module<{scoped: Spec<number, 'scoped'>}, {mail: Spec<number, 'transient'>}> =
    // @ts-expect-error — module output cannot drop a transitive scope restriction
    c => c.registerFactory('mail', r => r.get('scoped'), ['scoped'], 'transient')
  void [wrongLifetime, wrongMode, wrongScope]
})

it('requires callbacks that can run without a receiver', () => {
  function factory(this: {value: number}) { return this.value }
  const root = new Production()
  // @ts-expect-error — a factory receives a resolver only
  root.registerFactory('sync', factory)
  // @ts-expect-error — a declarative callback receives only dependency values
  root.registerAsyncFactory('async', factory, [])
  // @ts-expect-error — a module is called without a receiver
  root.use(function (this: {value: number}, c: ModuleContainer<{}>) {
    return c.registerValue('provided', this.value)
  })
  expectTypeOf(root.registerFactory('independent', function (this: void) { return 1 }).get('independent'))
    .toEqualTypeOf<number>()
})

it('constructs only an empty graph in root scope', () => {
  // @ts-expect-error — the shared declaration cannot manufacture a child
  new Contract<{}, true, false, true>()
  // @ts-expect-error — the shared declaration cannot manufacture testing capability
  new Contract<{}, true, true>()
  // @ts-expect-error — keyof never must not become an open graph
  new Production<never>()
  // @ts-expect-error — testing shares the same constructor restriction
  new Testing<never>()
  // @ts-expect-error — a root cannot produce or claim scoped instances
  const rootScope: Production.Scope<{}> = new Production()
  // @ts-expect-error — production cannot be structurally promoted to testing
  const testing: Testing = new Production()
  // @ts-expect-error — a graph cannot change the type of an existing registration by assignment
  const falseType: Production<{value: Spec<string>}> = new Production().registerValue('value', 1)
  void [rootScope, testing, falseType]
  const root = new Development().registerFactory('scoped', () => 1, 'scoped')
  // @ts-expect-error — a root cannot override a scoped service
  root.override('scoped', 2)
  root.createScope().override('scoped', 2)
  function overrideUnion(lifetime: 'singleton' | 'scoped') {
    const app = new Development().registerFactory('request', () => 1, lifetime)
    // @ts-expect-error — the registration might be scoped
    app.override('request', 2)
    app.createScope().override('request', 2)
  }
  void overrideUnion
})

it('requires a receiver for container methods and supports detached reader methods', () => {
  class Service {}
  const root = new Production().registerValue('value', 1)
  const {get, getAsync, has, createScope, declareScopeInputs} = root
  const {registerValue, registerClass, registerFactory, registerAsyncFactory, use, dispose} = root
  const disposeSync = root[Symbol.dispose]
  const disposeAsync = root[Symbol.asyncDispose]

  // @ts-expect-error — get reads state on the receiving container
  get('value')
  // @ts-expect-error — getAsync needs the same receiving container
  getAsync('value')
  // @ts-expect-error — has probes the receiving container
  has('value')
  // @ts-expect-error — scope creation requires a parent
  createScope()
  // @ts-expect-error — a scope-input declaration refines its receiving container
  declareScopeInputs<{request: string}>()
  // @ts-expect-error — registration requires an owning container
  registerValue('extra', 2)
  // @ts-expect-error — class registration requires an owning container
  registerClass('service', Service, [])
  // @ts-expect-error — a factory must be registered on its owner
  registerFactory('factory', () => 1)
  // @ts-expect-error — an async factory must be registered on its owner
  registerAsyncFactory('async', () => 1, [])
  // @ts-expect-error — a module needs a receiving container to derive its view
  use(view => view)
  // @ts-expect-error — disposal operates on the receiving container
  dispose()
  // @ts-expect-error — sync disposal operates on the receiving container
  disposeSync()
  // @ts-expect-error — async disposal operates on the receiving container
  disposeAsync()

  const read = () => root.get('value')
  expectTypeOf(read()).toEqualTypeOf<1>()
  getAsync.call(root, 'value')
  const otherGraph = new Production().registerValue('value', 'different')
  // @ts-expect-error — a detached method keeps the receiver's value types
  getAsync.call(otherGraph, 'value')
  const empty = new Production()
  const registerOnEmpty = empty.registerValue
  const registerClassOnEmpty = empty.registerClass
  // @ts-expect-error — borrowing a registration method cannot bypass key overlap
  registerOnEmpty.call(root, 'value', 'different')
  // @ts-expect-error — constructor registration is tied to the same graph
  registerClassOnEmpty.call(root, 'value', Service, [], 'scoped', 'serviceLazy')
  const withScoped = root.registerFactory('scoped', () => 1, 'scoped')
  const getFromScope = withScoped.createScope().getAsync
  // @ts-expect-error — borrowing a child's method cannot make the root scope-ready
  getFromScope.call(withScoped, 'scoped')
  root.use(view => {
    const {get} = view
    expectTypeOf(get('value')).toEqualTypeOf<1>()
    return view
  })

  const app = root.registerFactory('reader', (reader) => {
    const {get, getAsync, has} = reader
    expectTypeOf(get('value')).toEqualTypeOf<1>()
    expectTypeOf(has('value')).toEqualTypeOf<boolean>()
    return getAsync('value')
  })
  expectTypeOf(app.get('reader')).toEqualTypeOf<Promise<1>>()

  const testing = new Testing().registerFactory('value', () => 1)
  const {override} = testing
  // @ts-expect-error — override requires an owning container
  override('value', 2)
  expectTypeOf(testing.override('value', 2)).toEqualTypeOf<typeof testing>()
})

it('checks callable arguments and tuple shapes at registration', () => {
  class Service {
    constructor(readonly value: number) {}
  }
  const root = new Production().registerValue('value', 1)
  // @ts-expect-error — a class registration takes a constructable value
  root.registerClass('invalidClass', 2, ['value'])
  // @ts-expect-error — a factory registration takes a callable value
  root.registerFactory('invalidFactory', 2, 'scoped')
  // @ts-expect-error — an async factory registration takes a callable value
  root.registerAsyncFactory('invalidAsync', 2, ['value'])
  // @ts-expect-error — positional dependencies require a tuple
  root.registerClass('invalidClassDeps', Service, 'value')
  // @ts-expect-error — a string cannot stand in for the async dependency tuple
  root.registerAsyncFactory('invalidAsyncDeps', (value: number) => value, 'value')

  const app = root.registerClass('service', Service, ['value'])
    .registerAsyncFactory('asyncValue', (value: number) => value, ['value'])
  expectTypeOf(app.get('service')).toEqualTypeOf<Service>()
  expectTypeOf(app.getAsync('asyncValue')).toEqualTypeOf<Promise<number>>()
})
