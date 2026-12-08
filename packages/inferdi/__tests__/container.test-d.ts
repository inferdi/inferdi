import {describe, it, expectTypeOf} from 'vitest'
import {
  Container,
  type AsyncLazy,
  type AsyncLazySpec,
  type AsyncSpec,
  type DependenciesMap,
  type Lazy,
  type LazySpec,
  type Lifetime,
  type Module,
  type ModuleContainer,
  type ScopeInputMap,
  type Spec,
  type SpecMap,
  type WithRequirements
} from '../src/development'
// @ts-expect-error — RegistrationKind was removed in v6
import type {RegistrationKind} from '../src/development'

void ({} as RegistrationKind)

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Phase 4 — Type-level tests (fluent API)
 *
 * Run via `pnpm run test:types` (vitest --typecheck).
 * Vitest enforces @ts-expect-error: if the marked line has NO TS error, the
 * test fails. So these comments simultaneously verify negative cases
 * (must not compile) and positive cases (must compile).
 * ────────────────────────────────────────────────────────────────────────────
 */

interface Logger {
  log(msg: string): void
}
interface UserRepo {
  find(id: string): {id: string}
}
interface UserService {
  run(): string
}

class L implements Logger {
  log(_m: string) {}
}
class UserRepoImpl implements UserRepo {
  find(_id: string) {
    return {id: 'x'}
  }
}
class UserServiceImpl implements UserService {
  constructor(private readonly repo: UserRepo, private readonly logger: Logger) {}
  run() {
    this.logger.log('run')
    return this.repo.find('x').id
  }
}

describe('Phase 4 — fluent: T accumulation while chaining', () => {
  it('every register* narrows the container type', () => {
    const c = new Container()
      .registerValue('config', {port: 8080})
      .registerClass('logger', L, [])

    expectTypeOf(c.get('config')).toEqualTypeOf<{readonly port: 8080}>()
    expectTypeOf(c.get('logger')).toEqualTypeOf<L>()
  })

  it('use() passes the accumulated T both inwards and outwards', () => {
    const c = new Container()
      .registerValue('a', 1 as const)
      .use((inner) => {
        expectTypeOf(inner.get('a')).toEqualTypeOf<1>()
        return inner.registerValue('b', 'x' as const)
      })

    expectTypeOf(c.get('a')).toEqualTypeOf<1>()
    expectTypeOf(c.get('b')).toEqualTypeOf<'x'>()
  })
})

describe('Phase 4 — Container.Resolve', () => {
  it('extracts the accumulated T from a built container', () => {
    const c = new Container()
      .registerValue('a', 1)
      .registerClass('logger', L, [])
    type Deps = Container.Resolve<typeof c>

    expectTypeOf<Deps['a']>().toEqualTypeOf<1>()
    expectTypeOf<Deps['logger']>().toEqualTypeOf<L>()
  })
})

describe('dynamic registration keys', () => {
  it('reserves branded dynamic keys without exposing them as known entries', () => {
    type TenantKey = `tenant:${string}` & {readonly brand: unique symbol}
    const token = Symbol('static')
    function check(key: TenantKey) {
      const graph = new Container().registerValue(token, 1)
        .registerValue(key, 2)
      expectTypeOf(graph.has(key)).toEqualTypeOf<boolean>()
      expectTypeOf(graph.get(token)).toEqualTypeOf<1>()
      // @ts-expect-error — a brand does not identify a single runtime key
      graph.get(key)
      // @ts-expect-error — a second key of the same domain may collide
      graph.registerValue(key, 3)
      // @ts-expect-error — a possible registration is not an override target
      graph.override(key, 2)
    }
    void check
  })

  it('preserves a numeric-looking string key in either registration order', () => {
    function build(key: 'a' | 'b') {
      const exactFirst = new Container().registerValue('-1', 42).registerValue(key, true)
      const dynamicFirst = new Container().registerValue(key, true).registerValue('-1', 42)

      expectTypeOf(exactFirst.get('-1')).toEqualTypeOf<42>()
      expectTypeOf(dynamicFirst.get('-1')).toEqualTypeOf<42>()
      // @ts-expect-error — the service is a number
      const exactFirstString: string = exactFirst.get('-1')
      // @ts-expect-error — the service is a number
      const dynamicFirstString: string = dynamicFirst.get('-1')
      void [exactFirstString, dynamicFirstString]

      const inline = new Container().registerValue('-1', 42)
        .use((c) => c.registerValue(key, true))
      const selected: Module<{}, {}, typeof key> = (c) => c.registerValue(key, true)
      const named = new Container().registerValue('-1', 42).use(selected)
      const child = named.createScope().registerValue('c', 'free')

      expectTypeOf(inline.get('-1')).toEqualTypeOf<42>()
      expectTypeOf(named.get('-1')).toEqualTypeOf<42>()
      expectTypeOf(child.get('-1')).toEqualTypeOf<42>()
      expectTypeOf(child.get('c')).toEqualTypeOf<'free'>()
      expectTypeOf<Container.Resolve<typeof child>>().toEqualTypeOf<{'-1': 42; c: 'free'}>()
      // @ts-expect-error — the exact key is already registered
      child.registerValue('-1', 0)
      // @ts-expect-error — the first candidate is reserved
      child.registerValue('a', 0)
      // @ts-expect-error — the second candidate is reserved
      child.registerValue('b', 0)
      // @ts-expect-error — a reserved key may be absent
      child.get('a')
      // @ts-expect-error — a reserved key may be absent
      child.get('b')
    }
    void build
  })

  it('keeps definite services readable and reserves every possible key', () => {
    function build(key: 'a' | 'b', next: 'd' | 'e', other: 'a' | 'b') {
      const app = new Container().registerValue('fixed', 1)
        .registerValue(key, 42)
        .registerValue(next, true)
        .registerValue('c', 'fresh')
      expectTypeOf(app.get('fixed')).toEqualTypeOf<1>()
      expectTypeOf(app.getAsync('c')).toEqualTypeOf<Promise<'fresh'>>()
      expectTypeOf<Container.ReadyKeys<typeof app>>().toEqualTypeOf<'fixed' | 'c'>()
      expectTypeOf<Container.SyncReadyKeys<typeof app>>().toEqualTypeOf<'fixed' | 'c'>()
      expectTypeOf<Container.Resolve<typeof app>>().toEqualTypeOf<{fixed: 1; c: 'fresh'}>()
      expectTypeOf<Container.ResolveUnwrapped<typeof app>>().toEqualTypeOf<{fixed: 1; c: 'fresh'}>()
      expectTypeOf<Container.Providers<typeof app>>().toEqualTypeOf<{
        fixed: () => 1
        c: () => 'fresh'
      }>()
      // @ts-expect-error — flattened service helpers expose only known keys
      type PossibleValue = Container.UnwrappedValue<typeof app, 'b'>
      // @ts-expect-error — the selected member is unknown
      app.get('a')
      // @ts-expect-error — a type match does not identify the selected runtime key
      app.get(other)
      // @ts-expect-error — the selected member is unknown
      app.getAsync('b')
      // @ts-expect-error — even a possible registration can collide
      app.registerValue('a', 'duplicate')
      // @ts-expect-error — possible keys accumulate across calls
      app.registerValue('e', 'duplicate')
      // @ts-expect-error — scope inputs cannot shadow possible registrations
      app.declareScopeInputs<{b: number}>()
      // @ts-expect-error — a possible key is not a valid override target
      app.override('b', 42)
      // @ts-expect-error — a possible key is not a valid constructor dependency
      app.registerClass('consumer', class { constructor(readonly value: number) {} }, ['b'])
      // @ts-expect-error — a possible key is not a valid declarative factory dependency
      app.registerFactory('consumer', () => 1, ['b'])
      // @ts-expect-error — a possible key is not a valid async dependency
      app.registerAsyncFactory('consumer', (value: number) => value, ['b'])
      app.registerFactory('closure', (c) => {
        // @ts-expect-error — the resolver only reads definite registrations
        c.get('b')
        // @ts-expect-error — the closure still sees reservations for collision checks
        c.registerValue('b', 0)
        return c.get('fixed')
      })
      return app
    }
    const app = build('a', 'd', 'b')
    // @ts-expect-error — a non-generic build cannot prove the caller's key
    app.get('b')
  })

  it('distinguishes broad string, broad symbol and pattern keys from exact keys', () => {
    function build(
      key: string,
      symbolKey: symbol,
      pattern: `plugin:${string}`,
      otherPattern: `other:${string}`
    ) {
      const token = Symbol('exact')
      const strings = new Container().registerValue(key, 1).registerValue(token, 2)
      const symbols = new Container().registerValue(symbolKey, 1).registerValue('exact', 2)
      const plugins = new Container().registerValue(pattern, 1).registerValue('config', 2)
      expectTypeOf(strings.get(token)).toEqualTypeOf<2>()
      expectTypeOf(symbols.get('exact')).toEqualTypeOf<2>()
      expectTypeOf(plugins.get('config')).toEqualTypeOf<2>()
      // @ts-expect-error — a broad registration does not guarantee its key
      strings.get(key)
      // @ts-expect-error — every string might collide
      strings.registerValue('another', 3)
      // @ts-expect-error — a broad symbol does not guarantee a unique symbol
      symbols.get(token)
      // @ts-expect-error — every symbol might collide
      symbols.registerClass(token, L, [])
      // @ts-expect-error — a pattern does not guarantee an instance of the pattern
      plugins.get('plugin:one')
      // @ts-expect-error — a literal in the pattern might collide
      plugins.registerValue('plugin:one', 3)
      // @ts-expect-error — TypeScript conservatively retains the intersection of the patterns
      plugins.registerValue(otherPattern, 3)
    }
    void build
  })

  it('keeps literal inference through a generic wrapper', () => {
    function build<const K extends string | symbol>(key: K) {
      return new Container().registerValue(key, 42)
    }
    const token: unique symbol = Symbol('exact')
    expectTypeOf(build('a').get('a')).toEqualTypeOf<42>()
    expectTypeOf(build(token).get(token)).toEqualTypeOf<42>()
    const key = Math.random() < 0.5 ? 'a' : 'b'
    // @ts-expect-error — the wrapper preserves uncertainty as well
    build(key).get('a')
    // @ts-expect-error — the wrapper keeps the reservation
    build(key).registerValue('b', 0)
  })

  it('keeps reservations through both forms of use and through scopes', () => {
    function compose(key: 'a' | 'b') {
      const base = new Container().registerValue('fixed', 1)
        .declareScopeInputs<{request: string}>()
      const inline = base.use((c) => c.registerValue(key, 42))
      const child = inline.createScope({request: 'input'}).registerValue('c', true)
      expectTypeOf(child.get('request')).toEqualTypeOf<string>()
      expectTypeOf(child.get('c')).toEqualTypeOf<true>()
      expectTypeOf(child.get('fixed')).toEqualTypeOf<1>()
      // @ts-expect-error — input provision preserves possible keys
      child.registerValue('a', 0)
      // @ts-expect-error — zero-argument scopes preserve possible keys
      inline.createScope().registerValue('b', 0)

      const needsB: Module<SpecMap<{b: number}>, {}> = (c) => c
      const addsB: Module<{}, SpecMap<{b: 0}>> = (c) => c.registerValue('b', 0)
      // @ts-expect-error — a possible key does not meet a module requirement
      inline.use(needsB)
      // @ts-expect-error — a definite module output can collide with a possible key
      inline.use(addsB)
      // @ts-expect-error — inline modules also check reservations
      inline.use((c) => c.registerValue('a', 0))

      type Result = SpecMap<{result: true}>
      // @ts-expect-error — a dynamic registration cannot promise two named outputs
      const overpromises: Module<{}, SpecMap<{a: 42; b: 42}>> = (c) => c.registerValue(key, 42)
      void overpromises
      const addSelected: Module<{}, Result, typeof key> = (c) =>
        c.registerValue('result', true).registerValue(key, 42)
      const named = base.use(addSelected)
      expectTypeOf(named.get('result')).toEqualTypeOf<true>()
      // @ts-expect-error — named modules preserve reservations
      named.registerValue('b', 0)
      // @ts-expect-error — named modules cannot promise a possible key
      named.get('a')
      // @ts-expect-error — possible module outputs can collide with definite keys
      new Container().registerValue('a', 0).use(addSelected)
      // @ts-expect-error — possible module outputs can collide with other possible keys
      inline.use(addSelected)
      const explicit = base.use<{}, Result, typeof key>(addSelected)
      // @ts-expect-error — the explicit use overload preserves possible outputs
      explicit.registerValue('b', 0)

      const conditional = base.use((c) => Math.random() < 0.5
        ? c.registerValue(key, 42)
        : c)
      // @ts-expect-error — a reservation in one branch affects later registrations
      conditional.registerValue('b', 0)

      const second = Math.random() < 0.5 ? 'd' : 'e'
      const combined = inline.use((c) => c.registerValue(second, true)).createScope()
      // @ts-expect-error — applying a second module keeps earlier reservations
      combined.registerValue('b', 0)
      // @ts-expect-error — applying a second module keeps its reservations
      combined.registerValue('e', 0)
    }
    void compose
  })

  it('keeps broad and pattern reservations distinct in named module types', () => {
    function check(broad: string, pattern: `plugin:${string}`) {
      const addsPlugin: Module<{}, {}, typeof pattern> = (c) => c.registerValue(pattern, 1)
      const root = new Container().use(addsPlugin).registerValue('config', true)
      expectTypeOf(root.get('config')).toEqualTypeOf<true>()
      // @ts-expect-error — applying a module preserves its complete pattern
      root.registerValue('plugin:one', 2)
      // @ts-expect-error — a module cannot substitute a different pattern
      const wrongPattern: Module<{}, {}, `other:${string}`> = addsPlugin
      // @ts-expect-error — a module cannot narrow a reservation's pattern
      const smallerPattern: Module<{}, {}, `plugin:${number}`> = addsPlugin
      // @ts-expect-error — a string reservation cannot become a symbol reservation
      const wrongDomain: Module<{}, {}, symbol> = (c) => c.registerValue(broad, 1)
      void [wrongPattern, smallerPattern, wrongDomain]
    }
    void check
  })

  it('requires finite guaranteed module outputs and retains possible keys separately', () => {
    const token = Symbol('token')
    const base = new Container()
    type Strings = Record<string, Spec<number>>
    type Symbols = Record<symbol, Spec<number>>
    type Patterns = Record<`plugin:${string}`, Spec<number>>
    type Finite = {ready: Spec<true>; [token]: Spec<1>}
    // @ts-expect-error — an empty return provides no evidence of any string output
    const strings: Module<{}, Strings> = c => c
    // @ts-expect-error — symbols must be individually known
    const symbols: Module<{}, Symbols> = c => c
    // @ts-expect-error — matching a template pattern does not make a key known
    const patterns: Module<{}, Patterns> = c => c
    // @ts-expect-error — a finite entry cannot legitimize an index signature in the same graph
    const mixed: Module<{}, Finite & Patterns> = c => c.registerValue('ready', true).registerValue(token, 1)
    // @ts-expect-error — the index signature must also be rejected in a union branch
    const union: Module<{}, Finite | Patterns> = c => c.registerValue('ready', true).registerValue(token, 1)
    // @ts-expect-error — explicit use() arguments cannot assert arbitrary string outputs
    base.use<{}, Strings>(c => c)
    // @ts-expect-error — explicit use() arguments cannot assert arbitrary symbol outputs
    base.use<{}, Symbols>(c => c)
    // @ts-expect-error — explicit use() arguments cannot assert a pattern
    base.use<{}, Patterns>(c => c)
    // @ts-expect-error — structural module views cannot add a broad guaranteed output
    base.use((c): ModuleContainer<Strings> => c)
    // @ts-expect-error — a named callback cannot hide a broad output in one result branch
    base.use((_c: ModuleContainer<{}>) => null! as ModuleContainer<Finite | Patterns>)

    function build(key: `plugin:${string}`) {
      const finite: Module<{}, Finite, typeof key> = c => c
        .registerValue('ready', true).registerValue(token, 1).registerValue(key, 2)
      const graph = base.use<{}, Finite, typeof key>(finite)
      expectTypeOf(graph.get('ready')).toEqualTypeOf<true>()
      expectTypeOf(graph.get(token)).toEqualTypeOf<1>()
      // @ts-expect-error — the reserved pattern is not a guaranteed key
      graph.get('plugin:x')
      // @ts-expect-error — a dynamic reservation still blocks collisions
      graph.registerValue('plugin:x', 0)
    }
    void [strings, symbols, patterns, mixed, union, build]
  })

  it('tracks primary and companion availability independently in every registration family', () => {
    function register(primary: 'a' | 'b', lazy: 'lazyA' | 'lazyB') {
      const byClass = new Container().registerClass(primary, L, [], 'singleton', 'deferred')
      const byFactory = new Container().registerFactory(primary, () => new L(), 'singleton', 'deferred')
      const byDeps = new Container().registerFactory(primary, () => new L(), [], 'singleton', 'deferred')
      const byAsync = new Container().registerAsyncFactory(primary, async () => new L(), [], undefined, 'deferred')
      expectTypeOf(byClass.get('deferred')).toEqualTypeOf<Lazy<L>>()
      expectTypeOf(byFactory.get('deferred')).toEqualTypeOf<Lazy<L>>()
      expectTypeOf(byDeps.get('deferred')).toEqualTypeOf<Lazy<L>>()
      expectTypeOf(byAsync.get('deferred')).toEqualTypeOf<AsyncLazy<L>>()
      // @ts-expect-error — a primary key is only possible
      byClass.get('a')
      // @ts-expect-error — the possible primary key is reserved
      byFactory.registerClass('b', L, [])
      // @ts-expect-error — a factory with deps also reserves its primary key
      byDeps.registerFactory('b', () => new L(), [])
      // @ts-expect-error — a primary key is only possible
      byAsync.getAsync('b')

      const classLazy = new Container().registerClass('exact', L, [], undefined, lazy)
      const factoryLazy = new Container().registerFactory('exact', () => new L(), 'singleton', lazy)
      const depsLazy = new Container().registerFactory('exact', () => new L(), [], 'singleton', lazy)
      const asyncLazy = new Container().registerAsyncFactory('exact', async () => new L(), [], 'singleton', lazy)
      expectTypeOf(classLazy.get('exact')).toEqualTypeOf<L>()
      expectTypeOf(factoryLazy.get('exact')).toEqualTypeOf<L>()
      expectTypeOf(depsLazy.get('exact')).toEqualTypeOf<L>()
      expectTypeOf(asyncLazy.getAsync('exact')).toEqualTypeOf<Promise<L>>()
      // @ts-expect-error — a companion key is only possible
      classLazy.get('lazyA')
      // @ts-expect-error — a possible companion cannot become a primary key
      factoryLazy.registerValue('lazyB', 0)
      // @ts-expect-error — a possible companion cannot be used as another companion
      depsLazy.registerFactory('another', () => new L(), [], 'singleton', 'lazyB')
      // @ts-expect-error — a companion key is only possible
      asyncLazy.get('lazyA')
      // @ts-expect-error — primary and companion must be disjoint in the same call
      new Container().registerClass(primary, L, [], 'singleton', 'b')

      const both = new Container().registerClass(primary, L, [], 'singleton', lazy)
      // @ts-expect-error — both dynamic keys are reserved by the same call
      both.registerValue('a', 0)
      // @ts-expect-error — both dynamic keys are reserved by the same call
      both.registerValue('lazyB', 0)

      const scoped = new Container().declareScopeInputs<{input: number}>()
        .registerAsyncFactory(primary, async (input: number) => input, ['input'], 'scoped', 'deferred')
      // @ts-expect-error — the definite companion still requires its input
      scoped.get('deferred')
      const child = scoped.createScope({input: 42})
      expectTypeOf(child.get('deferred')).toEqualTypeOf<AsyncLazy<number>>()
      // @ts-expect-error — the child preserves the primary reservation
      child.registerValue('a', 0)
    }
    void register
  })
})

describe('v6 — lifetime vocabulary and factory-first overloads', () => {
  it('exposes Lifetime and Spec.lifetime', () => {
    expectTypeOf<Lifetime>().toEqualTypeOf<'singleton' | 'scoped' | 'transient'>()
    expectTypeOf<Spec<L, 'scoped'>['lifetime']>().toEqualTypeOf<'scoped'>()
    // @ts-expect-error — kind was removed from the public Spec shape
    type RemovedKind = Spec<L>['kind']
    void ({} as RemovedKind)
  })

  it('supports all six factory-first call families', () => {
    const singleton = new Container().registerFactory('value', () => 1 as const)
    const transient = new Container().registerFactory(
      'value',
      () => 1 as const,
      'transient'
    )
    const companion = new Container().registerFactory(
      'value',
      () => 1 as const,
      'singleton',
      'valueLazy'
    )
    const base = new Container().registerValue('dep', 1 as const)
    const depsDefault = base.registerFactory(
      'default',
      (c) => c.get('dep'),
      ['dep']
    )
    const depsLifetime = base.registerFactory(
      'transient',
      (c) => c.get('dep'),
      ['dep'],
      'transient'
    )
    const depsCompanion = base.registerFactory(
      'singleton',
      (c) => c.get('dep'),
      ['dep'],
      'singleton',
      'singletonLazy'
    )

    expectTypeOf(singleton.get('value')).toEqualTypeOf<1>()
    expectTypeOf(transient.get('value')).toEqualTypeOf<1>()
    expectTypeOf(companion.get('valueLazy')).toEqualTypeOf<Lazy<1>>()
    expectTypeOf(depsDefault.get('default')).toEqualTypeOf<1>()
    expectTypeOf(depsLifetime.get('transient')).toEqualTypeOf<1>()
    expectTypeOf(depsCompanion.get('singletonLazy')).toEqualTypeOf<Lazy<1>>()
  })

  it('distinguishes unique symbols from broad and union factory keys', () => {
    const token = Symbol('factory')
    const symbolContainer = new Container().registerFactory(token, () => new L())
    expectTypeOf(symbolContainer.get(token)).toEqualTypeOf<L>()

    const broad = 'runtime' as string
    const broadContainer = new Container().registerFactory(broad, () => 1)
    expectTypeOf<Container.SyncReadyKeys<typeof broadContainer>>().toEqualTypeOf<never>()

    const union = 'left' as 'left' | 'right'
    const unionContainer = new Container().registerFactory(union, () => true)
    expectTypeOf<Container.SyncReadyKeys<typeof unionContainer>>().toEqualTypeOf<never>()
  })

  it('keeps factory inference across a long fluent chain', () => {
    const chain = new Container()
      .registerFactory('f00', () => 0 as const)
      .registerFactory('f01', () => 1 as const)
      .registerFactory('f02', () => 2 as const)
      .registerFactory('f03', () => 3 as const)
      .registerFactory('f04', () => 4 as const)
      .registerFactory('f05', () => 5 as const)
      .registerFactory('f06', () => 6 as const)
      .registerFactory('f07', () => 7 as const)
      .registerFactory('f08', () => 8 as const)
      .registerFactory('f09', () => 9 as const)
      .registerFactory('f10', () => 10 as const)
      .registerFactory('f11', () => 11 as const)
      .registerFactory('f12', () => 12 as const)
      .registerFactory('f13', () => 13 as const)
      .registerFactory('f14', () => 14 as const)
      .registerFactory('f15', () => 15 as const)
      .registerFactory('f16', () => 16 as const)
      .registerFactory('f17', () => 17 as const)
      .registerFactory('f18', () => 18 as const)
      .registerFactory('f19', () => 19 as const)
      .registerFactory('f20', () => 20 as const)
      .registerFactory('f21', () => 21 as const)
      .registerFactory('f22', () => 22 as const)
      .registerFactory('f23', () => 23 as const)
      .registerFactory('f24', () => 24 as const)
      .registerFactory('f25', () => 25 as const)
      .registerFactory('f26', () => 26 as const)
      .registerFactory('f27', () => 27 as const)
      .registerFactory('f28', () => 28 as const)
      .registerFactory('f29', () => 29 as const)
      .registerFactory('f30', () => 30 as const)
      .registerFactory('f31', () => 31 as const)
      .registerFactory('f32', () => 32 as const)
      .registerFactory('f33', () => 33 as const)
      .registerFactory('f34', () => 34 as const)
      .registerFactory('f35', () => 35 as const)
      .registerFactory('f36', () => 36 as const)
      .registerFactory('f37', () => 37 as const)
      .registerFactory('f38', () => 38 as const)
      .registerFactory('f39', () => 39 as const)
      .registerFactory('f40', () => 40 as const)
      .registerFactory('f41', () => 41 as const)
      .registerFactory('f42', () => 42 as const)
      .registerFactory('f43', () => 43 as const)
      .registerFactory('f44', () => 44 as const)
      .registerFactory('f45', () => 45 as const)
      .registerFactory('f46', () => 46 as const)
      .registerFactory('f47', () => 47 as const)
      .registerFactory('f48', () => 48 as const)
      .registerFactory('f49', () => 49 as const)

    expectTypeOf(chain.get('f00')).toEqualTypeOf<0>()
    expectTypeOf(chain.get('f49')).toEqualTypeOf<49>()
  })

  it('exposes only supported contracts and root construction', () => {
    new Container()
    // @ts-expect-error — module resolution selects the runtime
    new Container({fast: false})
    // @ts-expect-error — module resolution selects the runtime
    new Container({fast: true})
    // @ts-expect-error — strict was replaced by fast
    new Container({strict: false})
    // @ts-expect-error — mode is no longer a public option
    new Container({mode: 'fast'})
    // @ts-expect-error — fast accepts booleans only
    new Container({fast: 'true'})
    // @ts-expect-error — safe is not a supported fast value
    new Container({fast: 'safe'})
    // @ts-expect-error — unknown options require an explicit cast
    new Container({mode: 'future'})
    // @ts-expect-error — parent construction is internal to createScope()
    new Container(new Container())
  })
})

describe('Phase 4 — Container.ResolveUnwrapped & UnwrappedValue', () => {
  it('ResolveUnwrapped unwraps Lazy<T> entries to T, leaves the rest unchanged', () => {
    const c = new Container()
      .registerValue('a', 1 as const)
      .registerClass('clock', L, [], 'transient', 'clockLazy')
    type Flat = Container.ResolveUnwrapped<typeof c>

    expectTypeOf<Flat['a']>().toEqualTypeOf<1>()
    expectTypeOf<Flat['clock']>().toEqualTypeOf<L>()
    // Lazy<L> → L
    expectTypeOf<Flat['clockLazy']>().toEqualTypeOf<L>()
  })

  it('ResolveUnwrapped does not unwrap an ordinary service with a get() method', () => {
    class Store {
      get(): string {
        return 'value'
      }
    }
    const c = new Container().registerClass('store', Store, [])
    type Flat = Container.ResolveUnwrapped<typeof c>

    expectTypeOf<Flat['store']>().toEqualTypeOf<Store>()
  })

  it('UnwrappedValue<C, K> equals the unwrapped service type for that key', () => {
    const c = new Container()
      .registerClass('clock', L, [], 'transient', 'clockLazy')

    expectTypeOf<Container.UnwrappedValue<typeof c, 'clock'>>().toEqualTypeOf<L>()
    expectTypeOf<Container.UnwrappedValue<typeof c, 'clockLazy'>>().toEqualTypeOf<L>()
  })

  it('UnwrappedValue rejects unknown keys', () => {
    const c = new Container().registerClass('logger', L, [])
    // @ts-expect-error — 'missing' is not in keyof Resolve<C>
    type _ = Container.UnwrappedValue<typeof c, 'missing'>
    void (null as unknown as _)
  })
})

describe('Phase 4 — unknown-key type safety', () => {
  it('get() with an unknown key is a TS error', () => {
    const c = new Container().registerClass('logger', L, [])

    // @ts-expect-error — get requires exactly keyof T
    c.get('unknownKey')
  })
})

describe('Phase 4 — DepsOf validation', () => {
  it('accepts dependencies matching each public constructor overload', () => {
    class Service {
      constructor()
      constructor(value: number)
      constructor(value: string)
      constructor(readonly value?: number | string) {}
    }

    const graph = new Container().registerValue('count', 1)
      .registerValue('name', 'service')
      .registerValue('enabled', true)
    const byName = graph.registerClass('byName', Service, ['name'])
    const byCount = graph.registerClass('byCount', Service, ['count'])
    const empty = graph.registerClass('empty', Service, [], 'scoped', 'emptyLazy')
    expectTypeOf(byName.get('byName')).toEqualTypeOf<Service>()
    expectTypeOf(byCount.get('byCount')).toEqualTypeOf<Service>()
    expectTypeOf(empty.createScope().get('emptyLazy')).toEqualTypeOf<Lazy<Service>>()
    // @ts-expect-error — neither constructor overload accepts a boolean
    graph.registerClass('byFlag', Service, ['enabled'])

    class NumericOnly {
      constructor(readonly value: number) {}
    }
    function register(Ctor: typeof Service | typeof NumericOnly) {
      graph.registerClass('numeric', Ctor, ['count'])
      // @ts-expect-error — a dependency must work with every possible constructor
      graph.registerClass('textual', Ctor, ['name'])
    }
    void register
  })

  it('infers the result from overloads that accept the selected dependencies', () => {
    class Box<V extends number | string> {
      constructor(readonly value: V) {}
    }
    const Ctor: {
      new (value: number): Box<number>
      new (value: string): Box<string>
    } = Box
    const graph = new Container().registerValue('count', 1)
      .registerValue('text', 'service')
      .registerClass('numeric', Ctor, ['count'])
      .registerClass('textual', Ctor, ['text'])

    expectTypeOf(graph.get('numeric')).toEqualTypeOf<Box<number>>()
    expectTypeOf(graph.get('textual')).toEqualTypeOf<Box<string>>()
  })

  it('preserves optional and variadic dependency tuples', () => {
    class Optional {
      constructor(readonly count?: number) {}
    }
    class Variadic {
      constructor(readonly logger: Logger, ..._counts: number[]) {}
    }
    const token = Symbol('count')
    const c = new Container()
      .registerValue(token, 1)
      .registerValue('count', 2)
      .registerValue('text', 'invalid')
      .registerClass('logger', L, [])
      .registerClass('empty', Optional, [])
      .registerClass('optional', Optional, [token])
      .registerClass('variadic', Variadic, ['logger', token, 'count'])

    expectTypeOf(c.get('empty')).toEqualTypeOf<Optional>()
    expectTypeOf(c.get('optional')).toEqualTypeOf<Optional>()
    expectTypeOf(c.get('variadic')).toEqualTypeOf<Variadic>()
    // @ts-expect-error — an optional parameter still checks its supplied dependency
    c.registerClass('wrongOptional', Optional, ['text'])
    // @ts-expect-error — every rest argument must match the element type
    c.registerClass('wrongRest', Variadic, ['logger', token, 'text'])
    // @ts-expect-error — a union must satisfy the parameter in every branch
    c.registerClass('wrongUnion', Optional, ['count' as 'count' | 'text'])
  })

  it('rejects possible registrations as dependency keys and accepts unknown parameters', () => {
    class Numeric {
      constructor(readonly count: number) {}
    }
    class Unconstrained {
      constructor(_value: unknown) {}
    }
    const key = 'runtime' as string
    const token = Symbol('numeric')
    const c = new Container().registerValue(key, 1)

    // @ts-expect-error — the broad key is not a guaranteed dependency
    c.registerClass(token, Numeric, [key])
    const known = new Container().registerValue('exact', 1).registerFactory('scoped', () => 1, 'scoped')
    const valid = known.registerClass('unknown', Unconstrained, ['exact'])
    expectTypeOf(valid.get('unknown')).toEqualTypeOf<Unconstrained>()
    known.registerClass<'explicit', Unconstrained, readonly [unknown]>('explicit', Unconstrained, ['exact'])
    // @ts-expect-error — unknown still requires a present dependency key
    known.registerClass('missing', Unconstrained, [])
    // @ts-expect-error — unknown does not allow scoped dependencies in singletons
    known.registerClass('invalid', Unconstrained, ['scoped'])
    // @ts-expect-error — async factories use the same positional type check
    new Container().registerValue('exact', 1).registerAsyncFactory(Symbol('wrong'), (_value: string) => 1, ['exact'])
  })

  it('correct order and dep types — compiles', () => {
    const c = new Container()
      .registerClass('logger', L, [])
      .registerClass('userRepo', UserRepoImpl, [])
    // Correct order: [UserRepo, Logger] ↔ ['userRepo', 'logger']
    c.registerClass('userService', UserServiceImpl, ['userRepo', 'logger'])
  })

  it('wrong order — TS error', () => {
    const c = new Container()
      .registerClass('logger', L, [])
      .registerClass('userRepo', UserRepoImpl, [])

    // @ts-expect-error — order is swapped: first parameter is UserRepo but 'logger' was passed
    c.registerClass('userService', UserServiceImpl, ['logger', 'userRepo'])
  })

  it('not enough elements — TS error', () => {
    const c = new Container()
      .registerClass('logger', L, [])
      .registerClass('userRepo', UserRepoImpl, [])

    // @ts-expect-error — missing the second key
    c.registerClass('userService', UserServiceImpl, ['userRepo'])
  })

  it('extra element — TS error', () => {
    const c = new Container()
      .registerClass('logger', L, [])
      .registerClass('userRepo', UserRepoImpl, [])

    // @ts-expect-error — extra 'logger' (UserServiceImpl's ctor takes only 2 args)
    c.registerClass('userService', UserServiceImpl, ['userRepo', 'logger', 'logger'])
  })

  it('non-existent key in deps — TS error', () => {
    const c = new Container()
      .registerClass('logger', L, [])
      .registerClass('userRepo', UserRepoImpl, [])

    // @ts-expect-error — 'nonExistent' is not registered
    c.registerClass('userService', UserServiceImpl, ['userRepo', 'nonExistent'])
  })
})

describe('Phase 4 — duplicate key guard', () => {
  it('re-registering the same key — TS error', () => {
    const c = new Container().registerValue('x', 1)

    // @ts-expect-error — 'x' overlaps an already registered key
    c.registerValue('x', 2)
  })

  it('duplicate via registerClass — also a TS error', () => {
    const c = new Container().registerClass('logger', L, [])

    // @ts-expect-error — 'logger' is already registered
    c.registerClass('logger', L, [])
  })

  it('duplicate via registerFactory — also a TS error', () => {
    const c = new Container().registerValue('config', {port: 8080})

    // @ts-expect-error — 'config' is already registered
    c.registerFactory('config', () => ({port: 9000}))
  })

  it('lazyKey companion is considered taken after registration', () => {
    const c = new Container().registerClass('foo', L, [], 'singleton', 'fooLazy')

    // @ts-expect-error — fooLazy was already added by the lazyKey companion
    c.registerValue('fooLazy', {get: () => new L()})
  })

  it('rejects partially overlapping union and broad primary keys', () => {
    const c = new Container().registerValue('taken', 1)
    const unionKey = 'taken' as 'taken' | 'fresh'
    const broadKey = 'runtime' as string

    if (false) {
      // @ts-expect-error — value registrations use the same overlap guard
      c.registerValue(unionKey, 2)
      // @ts-expect-error — one possible union member is already registered
      c.registerClass(unionKey, L, [])
      // @ts-expect-error — a broad string may resolve to the registered key
      c.registerFactory(broadKey, () => 2)
      // @ts-expect-error — async registrations use the same overlap guard
      c.registerAsyncFactory(unionKey, async () => 2, [])
    }
  })

  it('rejects partially overlapping lazy companion keys', () => {
    const c = new Container().registerValue('taken', 1)
    const existingOrFresh = 'fresh' as 'taken' | 'fresh'
    const primaryOrCompanion = 'service' as 'service' | 'serviceLazy'

    if (false) {
      // @ts-expect-error — a lazy key may resolve to an existing graph key
      c.registerClass('service', L, [], 'singleton', existingOrFresh)
      // @ts-expect-error — primary and lazy keys may resolve to the same value
      c.registerFactory('service', () => new L(), 'singleton', primaryOrCompanion)
      // @ts-expect-error — async lazy companions use the same overlap guard
      c.registerAsyncFactory('service', async () => new L(), [], 'singleton', existingOrFresh)
    }
  })
})

describe('Phase 4 — Lazy companion via lazyKey', () => {
  it('lazyKey adds the companion under the requested key with type Lazy<V>', () => {
    const c = new Container().registerClass('foo', L, [], 'singleton', 'fooLazy')

    expectTypeOf(c.get('fooLazy')).toEqualTypeOf<Lazy<L>>()
  })

  it('omitting lazyKey does NOT add a companion key', () => {
    const c = new Container().registerClass('foo', L, [])

    // @ts-expect-error — without lazyKey the fooLazy key is not in the map
    c.get('fooLazy')
  })

  it('lazyKey cannot equal the primary key', () => {
    // @ts-expect-error — primary and lazy keys overlap
    new Container().registerClass('foo', L, [], 'singleton', 'foo')
  })

  it('lazyKey cannot collide with an already-registered key', () => {
    const c = new Container().registerValue('busy', 1)
    // @ts-expect-error — lazyKey conflicts with the already-registered 'busy'
    c.registerClass('svc', L, [], 'singleton', 'busy')
  })

  it('registerFactory adds the requested companion with type Lazy<V>', () => {
    const c = new Container().registerFactory('foo', () => new L(), 'singleton', 'fooLazy')

    expectTypeOf(c.get('fooLazy')).toEqualTypeOf<Lazy<L>>()
  })

  it('defaults the target lifetime to singleton with a lazyKey', () => {
    const c = new Container().registerValue('seed', 42)
      .registerFactory('foo', () => new L(), undefined, 'fooLazy')
      .registerFactory('dep', r => r.get('seed'), ['seed'], undefined, 'depLazy')
      .registerFactory('omitted', r => r.get('seed'), ['seed'], undefined)
    expectTypeOf(c.get('fooLazy')).toEqualTypeOf<Lazy<L>>()
    expectTypeOf(c.get('depLazy')).toEqualTypeOf<Lazy<42>>()
    expectTypeOf(c.get('omitted')).toEqualTypeOf<42>()
  })

  it('registerFactory lazyKey cannot equal or collide with another key', () => {
    // @ts-expect-error — primary and companion keys must differ
    new Container().registerFactory('foo', () => new L(), 'singleton', 'foo')

    const c = new Container().registerValue('busy', 1)
    // @ts-expect-error — lazyKey conflicts with the already-registered 'busy'
    c.registerFactory('foo', () => new L(), 'singleton', 'busy')
  })

  it('registerFactory lazyKey companion is considered taken', () => {
    const c = new Container().registerFactory('foo', () => new L(), 'singleton', 'fooLazy')

    // @ts-expect-error — fooLazy was already added by the lazyKey companion
    c.registerValue('fooLazy', {get: () => new L()})
  })
})

describe('Phase 4 — documented limitation: ambiguous deps', () => {
  it('two keys with identical structural type — TS does not distinguish them (by design)', () => {
    /*
     * This is a limitation, not a bug: DepsOf uses structural assignability,
     * so if two services share the same runtime type, TS will accept either
     * in either position. Branding solves this (see di-stydy.md)
     */

    class Holder {
      constructor(public readonly master: Logger, public readonly slave: Logger) {}
    }

    const c = new Container()
      .registerClass('master', L, [])
      .registerClass('slave', L, [])

    /*
     * NOT @ts-expect-error — TS passes it, even though the order is "logically" swapped.
     * This is a documented limitation
     */
    c.registerClass('holder', Holder, ['slave', 'master'])
  })
})

describe('Phase 4 — Lazy type inference', () => {
  it('Lazy<T>.get() returns T', () => {
    const wrapper: Lazy<Logger> = {get: () => ({log: () => {}} as Logger)}
    expectTypeOf(wrapper.get()).toEqualTypeOf<Logger>()
  })
})

describe('Phase 4 — dispose types', () => {
  it('dispose() returns Promise<void>', () => {
    const c = new Container().registerClass('r', L, [])
    expectTypeOf(c.dispose()).toEqualTypeOf<Promise<void>>()
  })

  it('disposed — readonly boolean', () => {
    const c = new Container().registerClass('r', L, [])
    expectTypeOf(c.disposed).toEqualTypeOf<boolean>()
  })

  it('[Symbol.asyncDispose] — () => Promise<void>', () => {
    const c = new Container().registerClass('r', L, [])
    expectTypeOf(c[Symbol.asyncDispose]).returns.toEqualTypeOf<Promise<void>>()
  })

  it('[Symbol.dispose] — () => void', () => {
    const c = new Container().registerClass('r', L, [])
    expectTypeOf(c[Symbol.dispose]).returns.toEqualTypeOf<void>()
  })
})

describe('Phase 4 — symbol keys', () => {
  it('registerValue with a symbol — get returns precise type', () => {
    const SYM = Symbol('x')
    const c = new Container().registerValue(SYM, 42 as const)
    expectTypeOf(c.get(SYM)).toEqualTypeOf<42>()
  })

  it('mixing string and symbol keys — both reachable with precise types', () => {
    const SYM = Symbol('s')
    const c = new Container()
      .registerValue('a', 1 as const)
      .registerValue(SYM, 'x' as const)
    expectTypeOf(c.get('a')).toEqualTypeOf<1>()
    expectTypeOf(c.get(SYM)).toEqualTypeOf<'x'>()
  })

  it('re-registering the same unique symbol — TS error via overlap guard', () => {
    const SYM = Symbol('s')
    const c = new Container().registerValue(SYM, 1)
    // @ts-expect-error — duplicate symbol key
    c.registerValue(SYM, 2)
  })

  it('lazyKey: symbol — companion appears in T with the right type', () => {
    const SVC = Symbol('svc')
    const SVC_LAZY = Symbol('svcLazy')
    const c = new Container().registerClass(SVC, L, [], 'singleton', SVC_LAZY)
    expectTypeOf(c.get(SVC_LAZY)).toEqualTypeOf<Lazy<L>>()
  })

  it('registerFactory lazyKey accepts mixed symbol and string keys', () => {
    const SVC = Symbol('svc')
    const c = new Container().registerFactory(SVC, () => new L(), 'singleton', 'svcLazy')
    expectTypeOf(c.get('svcLazy')).toEqualTypeOf<Lazy<L>>()
  })

  it('Module<TRequirements, TProvides> with symbol keys', () => {
    const CFG = Symbol('cfg')
    const MAILER = Symbol('mailer')
    /*
     * Module<TRequirements, TProvides> uses the Spec-shaped DependenciesMap directly.
     * Wrap flat `{ key: ServiceType }` maps in `SpecMap<...>` to default each
     * entry to singleton
     */
    const m: Module<SpecMap<Record<typeof CFG, {env: string}>>, SpecMap<Record<typeof MAILER, L>>> =
      (c) => c.registerClass(MAILER, L, [])
    void m
  })

  it('DepsOf accepts symbol-typed deps and validates order', () => {
    const LOG = Symbol('logger')
    class R {}
    class S { constructor(_r: R, _l: L) {} }
    const c = new Container()
      .registerClass(LOG, L, [])
      .registerClass('repo', R, [])
    c.registerClass('svc', S, ['repo', LOG])
  })
})

describe('v6 — requirements-based named modules', () => {
  type ConfigRequirement = {
    config: Spec<{env: string}, 'singleton'>
  }
  type MailerProvides = {
    mailer: Spec<L, 'singleton'>
  }

  const mailerModule: Module<ConfigRequirement, MailerProvides> = (c) => {
    expectTypeOf(c.get('config')).toEqualTypeOf<{env: string}>()
    // @ts-expect-error — a named module callback sees requirements only
    c.get('extra')
    return c.registerClass('mailer', L, [])
  }

  it('accepts extra actual registrations and preserves them in the result', () => {
    const actual = new Container()
      .registerValue('extra', 1 as const)
      .registerValue('config', {env: 'test' as const})
    const result = actual.use(mailerModule)

    expectTypeOf(result.get('extra')).toEqualTypeOf<1>()
    expectTypeOf(result.get('config')).toEqualTypeOf<{readonly env: 'test'}>()
    expectTypeOf(result.get('mailer')).toEqualTypeOf<L>()
  })

  it('keeps a captured module view from replacing entries on the concrete graph', () => {
    let replace = () => {}
    const replaceLater = (c: Container<ConfigRequirement>) => {
      replace = () => { c.override('config', {env: 'mock'}) }
      return c
    }
    const actual = new Container()
      .registerFactory('config', () => ({env: 'test', port: 8080}))

    // @ts-expect-error — a module cannot receive a mutable view of its requirements
    actual.use(replaceLater)
    // @ts-expect-error — explicit type arguments cannot grant full access either
    actual.use<ConfigRequirement, {}>(replaceLater)
    const forged = (c: ModuleContainer<ConfigRequirement> &
      Pick<Container<ConfigRequirement>, 'override'>) => c
    // @ts-expect-error — a named module cannot demand extra container methods
    actual.use(forged)
    const optionalOverride = (c: ModuleContainer<ConfigRequirement> &
      Partial<Pick<Container<ConfigRequirement>, 'override'>>) => c.registerValue('extra', true)
    expectTypeOf(actual.use(optionalOverride).get('extra')).toEqualTypeOf<true>()
    expectTypeOf(actual.use<ConfigRequirement, {extra: Spec<boolean>}>(optionalOverride).get('extra'))
      .toEqualTypeOf<boolean>()

    const configured = actual.use((c: ModuleContainer<ConfigRequirement>) => {
      expectTypeOf<Container.SyncReadyKeys<typeof c>>().toEqualTypeOf<'config'>()
      expectTypeOf<Container.Resolve<typeof c>>().toEqualTypeOf<{config: {env: string}}>()
      // @ts-expect-error — writing methods cannot be retained from the module
      replace = () => { c.override('config', {env: 'mock'}) }
      // @ts-expect-error — scope creation belongs to the concrete container
      c.createScope()
      // @ts-expect-error — the module does not own the container
      c.dispose()
      const nested = c.use((inner) => inner.registerValue('fixture', true))
      // @ts-expect-error — nested use preserves the restricted view
      nested.override('config', {env: 'mock'})
      const added = nested.registerFactory('env', (resolver) => {
        // @ts-expect-error — the factory resolver cannot restore write access
        replace = () => { resolver.override('config', {env: 'mock'}) }
        return resolver.get('config').env
      })
      // @ts-expect-error — fluent registration preserves the restricted view
      const writable: Container<ConfigRequirement> = added
      return added.declareScopeInputs<{request: string}>()
    })

    // @ts-expect-error — the result still requires port
    configured.override('config', {env: 'mock'})
    configured.override('config', {env: 'mock', port: 8081})
    expectTypeOf(configured.createScope({request: 'test'}).get('request')).toEqualTypeOf<string>()
    expectTypeOf(configured.get('config').port).toEqualTypeOf<number>()
    void replace
  })

  it('keeps a captured module view from supplying broader scope inputs', () => {
    type Inputs = ScopeInputMap<{request: {id: string}}>
    let open = () => {}
    const provideLater: Module<Inputs, {}> = (c) => {
      // @ts-expect-error — scope provision requires the full input graph
      open = () => { c.createScope({request: {id: 'test'}}) }
      return c
    }
    const actual = new Container().declareScopeInputs<{request: {id: string; token: string}}>()
      .use(provideLater)

    // @ts-expect-error — the concrete input still requires token
    actual.createScope({request: {id: 'test'}})
    expectTypeOf(actual.createScope({request: {id: 'test', token: 'secret'}}).get('request').token)
      .toEqualTypeOf<string>()
    void open
  })

  it('accepts aliased and inferred modules alongside extra actual registrations', () => {
    type MailerModule = Module<ConfigRequirement, MailerProvides>
    const aliasedModule: MailerModule = (c) => c.registerClass('mailer', L, [])
    const inferredModule = (c: ModuleContainer<ConfigRequirement>) =>
      c.registerClass('mailer', L, [])
    const actual = new Container()
      .registerValue('extra', 1 as const)
      .registerValue('config', {env: 'test'})

    expectTypeOf(actual.use(aliasedModule).get('mailer')).toEqualTypeOf<L>()
    expectTypeOf(actual.use(aliasedModule).get('extra')).toEqualTypeOf<1>()
    expectTypeOf(actual.use(inferredModule).get('mailer')).toEqualTypeOf<L>()
    expectTypeOf(actual.use(inferredModule).get('extra')).toEqualTypeOf<1>()

    // @ts-expect-error — config is missing
    new Container().use(aliasedModule)
    // @ts-expect-error — config is missing
    new Container().use(inferredModule)
    // @ts-expect-error — mailer collides with the complete actual graph
    actual.use(aliasedModule).use(aliasedModule)
    // @ts-expect-error — mailer collides with the complete actual graph
    actual.use(inferredModule).use(inferredModule)
  })

  it('accepts explicit requirement and provides type arguments', () => {
    type MailerModule = Module<ConfigRequirement, MailerProvides>
    const aliasedModule: MailerModule = (c) => c.registerClass('mailer', L, [])
    const inferredModule = (c: ModuleContainer<ConfigRequirement>) =>
      c.registerClass('mailer', L, [])
    const actual = new Container()
      .registerValue('extra', 1 as const)
      .registerValue('config', {env: 'test'})
    const result = actual.use<ConfigRequirement, MailerProvides>(mailerModule)

    expectTypeOf(result.get('mailer')).toEqualTypeOf<L>()
    expectTypeOf(result.get('extra')).toEqualTypeOf<1>()
    expectTypeOf(
      actual.use<ConfigRequirement, MailerProvides>(aliasedModule).get('mailer')
    ).toEqualTypeOf<L>()
    expectTypeOf(
      actual.use<ConfigRequirement, MailerProvides>(inferredModule).get('mailer')
    ).toEqualTypeOf<L>()

    // @ts-expect-error — config is missing
    new Container().use<ConfigRequirement, MailerProvides>(mailerModule)
    // @ts-expect-error — mailer collides with the actual graph
    result.use<ConfigRequirement, MailerProvides>(mailerModule)
    // @ts-expect-error — the module does not provide other
    actual.use<ConfigRequirement, {other: Spec<string>}>(mailerModule)
  })

  it('rejects modules with distinct visible call signatures', () => {
    type First = {a: Spec<number>}
    type Second = {b: Spec<number>}
    type Both = First & Second
    type Count = {output: Spec<number>}
    type Text = {output: Spec<string>}
    type Scoped = {output: Spec<number, 'scoped'>}
    type Other = {other: Spec<number>}
    const differentKeys = {} as {
      (c: ModuleContainer<First>): ModuleContainer<First & Other>
      (c: ModuleContainer<Second>): ModuleContainer<Second & Count>
    }
    const differentTypes = {} as {
      (c: ModuleContainer<Both>): ModuleContainer<Both & Count>
      (c: ModuleContainer<Both>): ModuleContainer<Both & Text>
    }
    const differentLifetime = {} as {
      (c: ModuleContainer<First>): ModuleContainer<First & Scoped>
      (c: ModuleContainer<Both>): ModuleContainer<Both & Count>
      (c: ModuleContainer<Both>): ModuleContainer<Both & Count>
    }
    const equivalent = {} as {
      (c: ModuleContainer<First>): ModuleContainer<First & Count>
      (c: ModuleContainer<First>): ModuleContainer<First & Count>
    }
    const app = new Container().registerValue('a', 1).registerValue('b', 2)

    // @ts-expect-error — overloads return different keys and have overlapping matches at use()
    app.use(differentKeys)
    // @ts-expect-error — a single explicit callback type retains its overloads
    app.use<typeof differentKeys>(differentKeys)
    // @ts-expect-error — identical requirements can expose different value types
    app.use(differentTypes)
    // @ts-expect-error — duplicate trailing signatures cannot conceal another lifetime
    app.use(differentLifetime)
    // @ts-expect-error — explicit graph arguments still require a matching complete signature
    app.use<Both, Scoped>(differentLifetime)

    expectTypeOf(app.use(equivalent).get('output')).toEqualTypeOf<number>()
    const generic = <Enabled extends boolean>(c: ModuleContainer<First>, enabled?: Enabled) =>
      c.registerValue('enabled', enabled === true)
    expectTypeOf(app.use<typeof generic>(generic).get('enabled')).toEqualTypeOf<boolean>()
    expectTypeOf(app.use<First, {enabled: Spec<boolean>}>(generic).get('enabled')).toEqualTypeOf<boolean>()
  })

  it('provides the keys every branch of an inferred module registers', () => {
    const branchingModule = (c: ModuleContainer<ConfigRequirement>) =>
      c.get('config').env === 'test'
        ? c.registerClass('mailer', L, []).registerValue('fixture', true)
        : c.registerClass('mailer', L, []).registerValue('fixture', false)
    const result = new Container()
      .registerValue('extra', 1 as const)
      .registerValue('config', {env: 'test'})
      .use(branchingModule)

    expectTypeOf(result.get('mailer')).toEqualTypeOf<L>()
    expectTypeOf(result.get('fixture')).toEqualTypeOf<boolean>()
  })

  it('rejects output keys only some branches register', () => {
    const branchingModule = (c: ModuleContainer<ConfigRequirement>) =>
      c.get('config').env === 'test'
        ? c.registerClass('mailer', L, []).registerValue('fixture', true)
        : c.registerClass('mailer', L, [])
    const actual = new Container()
      .registerValue('config', {env: 'test'})
      .registerValue('extra', 42)

    // @ts-expect-error — only one branch registers fixture
    actual.use(branchingModule)
    // @ts-expect-error — only one branch of the inline module registers fixture
    actual.use((c) => c.get('config').env === 'test' ? c.registerValue('fixture', true) : c)
  })

  it('keeps branch outputs from being overwritten by later modules or registrations', () => {
    const first = (c: ModuleContainer<ConfigRequirement>) =>
      c.get('config').env === 'test'
        ? c.registerValue('fixture', true)
        : c
    const always = (c: ModuleContainer<ConfigRequirement>) =>
      c.get('config').env === 'test'
        ? c.registerValue('fixture', true)
        : c.registerValue('fixture', false)
    const second = (c: ModuleContainer<ConfigRequirement>) =>
      c.registerValue('fixture', false)
    const actual = new Container()
      .registerValue('config', {env: 'test'})
      .registerValue('extra', 42)

    // @ts-expect-error — only one branch registers fixture
    actual.use(first)

    const result = actual.use(always)

    // @ts-expect-error — fixture collides with the container graph
    result.use(second)
    // @ts-expect-error — fixture collides with the container graph
    result.registerValue('fixture', false)
  })

  it('rejects a collision from any branch of an inferred module', () => {
    const branchingModule = (c: ModuleContainer<ConfigRequirement>) =>
      c.get('config').env === 'test'
        ? c.registerClass('mailer', L, []).registerValue('fixture', true)
        : c.registerClass('mailer', L, [])
    const actual = new Container()
      .registerValue('config', {env: 'test'})
      .registerValue('fixture', false)

    // @ts-expect-error — fixture collides in one branch
    actual.use(branchingModule)
  })

  it('checks the requirements of every module in a union', () => {
    type OtherRequirement = {other: Spec<string, 'singleton'>}
    const configModule = (c: ModuleContainer<ConfigRequirement>) =>
      c.registerClass('mailer', L, [])
    const otherModule = (c: ModuleContainer<OtherRequirement>) =>
      c.registerClass('mailer', L, [])
    const fixtureModule = (c: ModuleContainer<OtherRequirement>) =>
      c.registerClass('mailer', L, []).registerValue('fixture', true)
    const selected = Math.random() > 0.5 ? configModule : otherModule
    const config = new Container().registerValue('config', {env: 'test'})

    // @ts-expect-error — config and other are missing
    new Container().registerValue('extra', 1).use(selected)
    // @ts-expect-error — other is missing
    config.use(selected)

    const both = config.registerValue('other', 'other' as string)
    expectTypeOf(both.use(selected).get('mailer')).toEqualTypeOf<L>()

    // @ts-expect-error — only one module registers fixture
    both.use(Math.random() > 0.5 ? configModule : fixtureModule)
  })

  it('rejects modules whose result drops or retypes their requirements', () => {
    const dropped = null! as ModuleContainer<MailerProvides>
    const droppingModule = (_c: ModuleContainer<ConfigRequirement>) => dropped
    const retyped = null! as ModuleContainer<{config: Spec<1>} & MailerProvides>
    const retypingModule = (_c: ModuleContainer<ConfigRequirement>) => retyped
    const branchDroppingModule = (c: ModuleContainer<ConfigRequirement>) =>
      c.get('config').env === 'test'
        ? c.registerClass('mailer', L, [])
        : dropped
    const actual = new Container()
      .registerValue('config', {env: 'test'})
      .registerValue('extra', 42)

    // @ts-expect-error — the result drops config
    actual.use(droppingModule)
    // @ts-expect-error — the result retypes config
    actual.use(retypingModule)
    // @ts-expect-error — one branch drops config
    actual.use(branchDroppingModule)
  })

  it('rejects missing requirements and output collisions', () => {
    // @ts-expect-error — config is missing
    new Container().use(mailerModule)

    const collision = new Container()
      .registerValue('config', {env: 'test'})
      .registerClass('mailer', L, [])
    // @ts-expect-error — mailer collides with the complete actual graph
    collision.use(mailerModule)
  })

  it('uses exact lifetime compatibility in both directions', () => {
    const actualTransient = new Container()
      .registerFactory('config', () => ({env: 'test'}), 'transient')
    // @ts-expect-error — transient does not satisfy a singleton requirement
    actualTransient.use(mailerModule)

    type TransientRequirement = {
      config: Spec<{env: string}, 'transient'>
    }
    const transientModule: Module<TransientRequirement, MailerProvides> =
      (c) => c.registerClass('mailer', L, [])
    const actualSingleton = new Container().registerValue('config', {env: 'test'})
    // @ts-expect-error — singleton does not satisfy a transient requirement
    actualSingleton.use(transientModule)
  })

  it('checks sync and async compatibility separately', () => {
    type SyncRequirement = {dependency: Spec<L>}
    type AsyncRequirement = {dependency: AsyncSpec<L>}
    type Output = {output: Spec<string>}
    const syncModule: Module<SyncRequirement, Output> = (c) =>
      c.registerFactory('output', () => c.get('dependency').constructor.name)
    const asyncModule: Module<AsyncRequirement, Output> = (c) =>
      c.registerValue('output', 'async' as string)
    const syncActual = new Container().registerClass('dependency', L, [])
    const asyncActual = new Container().registerAsyncFactory(
      'dependency',
      async () => new L(),
      []
    )

    // @ts-expect-error — async actual never satisfies a sync requirement
    asyncActual.use(syncModule)
    // @ts-expect-error — explicit type arguments must also check async mode
    asyncActual.use<SyncRequirement, Output>(syncModule)
    // @ts-expect-error — sync actual does not satisfy an async requirement
    syncActual.use(asyncModule)
    expectTypeOf(asyncActual.use(asyncModule).get('output')).toEqualTypeOf<string>()
  })

  it('checks known inputs on mixed graphs even when the module output is erased', () => {
    const mixed = new Container().use((c) => Math.random() > 0.5
      ? c.registerFactory('x', () => 1)
      : c.registerAsyncFactory('x', async () => 2, []))
    const syncModule = (c: ModuleContainer<{x: Spec<number>}>) =>
      c.registerFactory('y', (r) => r.get('x') + 1)
    const erasedSyncModule = (c: ModuleContainer<{x: Spec<number>}>): any =>
      syncModule(c)
    const forgetAsync = (_c: typeof mixed) => new Container().registerFactory('x', () => 1)

    // @ts-expect-error — the inferred module requires a guaranteed synchronous x
    mixed.use(syncModule)
    // @ts-expect-error — explicit requirements cannot erase the mixed entry
    mixed.use<{x: Spec<number>}, {y: Spec<number>}>(syncModule)
    // @ts-expect-error — the erased output does not erase the input requirement
    mixed.use(erasedSyncModule)
    // @ts-expect-error — the result must preserve the existing mixed entry
    mixed.use(forgetAsync)
    // @ts-expect-error — the single type argument is the callback type
    mixed.use<{y: Spec<number>}>((c) => c.registerFactory('y', () => 1))

    const extended = mixed.use((c) => c.registerFactory('y', (r) => r.getAsync('x')))
    expectTypeOf(extended.get('y')).toEqualTypeOf<Promise<number>>()
    expectTypeOf(extended.getAsync('x')).toEqualTypeOf<Promise<number>>()
    // @ts-expect-error — a mixed entry is not guaranteed synchronous
    extended.get('x')

    const erased = mixed.use((c): any => c.registerValue('y', 1))
    expectTypeOf(erased.getAsync('x')).toEqualTypeOf<Promise<number>>()
    // @ts-expect-error — an erased return type supplies no known output keys
    erased.get('y')
  })

  it('matches state and value against the same requirement variant', () => {
    const mixed = new Container().use((c) => Math.random() > 0.5
      ? c.registerFactory('x', () => 'sync')
      : c.registerAsyncFactory('x', async () => 2, []))
    const swapped = (c: ModuleContainer<{x: Spec<number> | AsyncSpec<string>}>) =>
      c.registerFactory('y', (r) => r.getAsync('x'))
    const matching = (c: ModuleContainer<{x: Spec<string> | AsyncSpec<number>}>) =>
      c.registerFactory('y', (r) => r.getAsync('x'))

    // @ts-expect-error — the matching mode and value type occur in different variants
    mixed.use(swapped)
    expectTypeOf(mixed.use(matching).get('y')).toEqualTypeOf<Promise<string | number>>()
  })

  it('refines module outputs from already-provided scope inputs', () => {
    interface RequestContext {
      readonly requestId: string
    }
    interface AuthContext {
      readonly userId: string
    }
    class PublicHandler {
      constructor(readonly request: RequestContext) {}
    }
    class AccountHandler {
      constructor(
        readonly request: RequestContext,
        readonly auth: AuthContext
      ) {}
    }
    type Inputs = ScopeInputMap<{
      request: RequestContext
      auth: AuthContext
    }>
    type Provides = {
      publicHandler: WithRequirements<
        Spec<PublicHandler, 'scoped'>,
        'request'
      >
      publicHandlerLazy: WithRequirements<
        LazySpec<PublicHandler, 'scoped'>,
        'request'
      >
      accountHandler: WithRequirements<
        Spec<AccountHandler, 'scoped'>,
        'request' | 'auth'
      >
    }
    const handlers: Module<Inputs, Provides> = (c) => c
      .registerClass(
        'publicHandler',
        PublicHandler,
        ['request'],
        'scoped',
        'publicHandlerLazy'
      )
      .registerClass(
        'accountHandler',
        AccountHandler,
        ['request', 'auth'],
        'scoped'
      )
    const root = new Container().declareScopeInputs<{
      request: RequestContext
      auth: AuthContext
    }>()
    const requestScope = root.createScope({
      request: {requestId: 'request'}
    })
    const withHandlers = requestScope.use(handlers)

    expectTypeOf(withHandlers.get('publicHandler')).toEqualTypeOf<PublicHandler>()
    expectTypeOf(withHandlers.get('publicHandlerLazy')).toEqualTypeOf<Lazy<PublicHandler>>()
    // @ts-expect-error — auth remains missing
    withHandlers.get('accountHandler')

    const accountScope = withHandlers.createScope({auth: {userId: 'user'}})
    expectTypeOf(accountScope.get('accountHandler')).toEqualTypeOf<AccountHandler>()
  })

  it('preserves async lazy state and symbol or union output keys', () => {
    const DEP = Symbol('dep')
    const TARGET = Symbol('target')
    const TARGET_LAZY = Symbol('targetLazy')
    const unionKey = 'left' as 'left' | 'right'
    class AsyncService {
      constructor(readonly dep: L) {}
    }
    type Requirements = SpecMap<Record<typeof DEP, L>>
    type Provides = {
      [TARGET]: AsyncSpec<AsyncService>
      [TARGET_LAZY]: AsyncLazySpec<AsyncService, 'singleton'>
    }
    const asyncModule: Module<Requirements, Provides> = (c) =>
      c.registerAsyncFactory(
        TARGET,
        async (dep: L) => new AsyncService(dep),
        [DEP],
        'singleton',
        TARGET_LAZY
      )
    const unionModule: Module<Requirements, {}, typeof unionKey> =
      (c) => c.registerClass(unionKey, L, [])
    const actual = new Container()
      .registerValue(DEP, new L())
      .registerValue('extra', true as const)
      .use(asyncModule)
      .use(unionModule)

    expectTypeOf(actual.get(TARGET_LAZY)).toEqualTypeOf<AsyncLazy<AsyncService>>()
    // @ts-expect-error — the selected module key is only possible
    actual.get(unionKey)
    // @ts-expect-error — a possible module key still collides
    actual.registerValue('right', 0)
    expectTypeOf(actual.get('extra')).toEqualTypeOf<true>()
  })
})

describe('Phase 4 — override types', () => {
  it('requires compatibility with every registration variant of the same key', () => {
    const app = new Container().use(c => Math.random() > 0.5
      ? c.registerFactory('x', () => 1).registerFactory('y', r => r.get('x').toFixed())
      : c.registerFactory('x', () => 'hello').registerFactory('y', r => r.get('x').toUpperCase()))

    expectTypeOf(app.get('x')).toEqualTypeOf<number | string>()
    // @ts-expect-error — the actual registration may require string
    app.override('x', 42)
    // @ts-expect-error — the actual registration may require number
    app.override('x', 'test')
    app.override('y', 'both branches produce strings')

    const overlap = new Container().use(c => Math.random() > 0.5
      ? c.registerFactory('x', (): string | number => 'hello')
      : c.registerAsyncFactory('x', async () => 1, []))
    overlap.override('x', 42)
    // @ts-expect-error — the declarative async branch requires number
    overlap.override('x', 'test')

    const objects = new Container().use(c => Math.random() > 0.5
      ? c.registerFactory('x', () => ({a: 1}))
      : c.registerFactory('x', () => ({b: 2})))
    objects.override('x', {a: 1, b: 2})
    // @ts-expect-error — missing a property required by one branch
    objects.override('x', {a: 1})
  })

  it('requires a value compatible with every possible key', () => {
    const app = new Container()
      .registerFactory('port', (): number => 80)
      .registerFactory('host', (): string => 'localhost')

    function replace(key: 'port' | 'host', value: number | string) {
      // @ts-expect-error — the key could be 'port', which requires a number
      app.override(key, 'test')
      // @ts-expect-error — the key could be 'host', which requires a string
      app.override(key, 8080)
      // @ts-expect-error — the arguments are independently typed
      app.override(key, value)
      // @ts-expect-error — an explicit key union still requires compatibility with both services
      app.override<'port' | 'host'>(key, 'test')
      if (key === 'port') expectTypeOf(app.override(key, 8080)).toEqualTypeOf<typeof app>()
    }

    expectTypeOf(app.override('host', 'test')).toEqualTypeOf<typeof app>()
    // @ts-expect-error — 'port' requires a number
    app.override('port', 'test')
  })

  it('accepts a value shared by all selected keys and preserves unions within a service', () => {
    const app = new Container()
      .registerFactory('port', (): number => 80)
      .registerFactory('timeout', (): number => 30)
      .registerFactory('choice', (): string | number => 'auto')

    function replace(key: 'port' | 'timeout', value: string | number) {
      app.override(key, 8080)
      app.override('choice', 'auto')
      app.override('choice', 8080)
      app.override('choice', value)
    }

    function replaceNumber(key: 'port' | 'choice') {
      app.override(key, 8080)
      // @ts-expect-error — 'port' still requires a number
      app.override(key, 'auto')
    }
  })

  it('checks constrained keys even when another service has type any', () => {
    const app = new Container()
      .registerFactory('port', (): number => 80)
      .registerFactory('anything', (): any => undefined)

    function replace(key: 'port' | 'anything') {
      app.override(key, 8080)
      app.override('anything', 'test')
      // @ts-expect-error — 'anything' does not remove the 'port' constraint
      app.override(key, 'test')
    }
  })

  it('forwards a generic key with an explicit key set when the services share a type', () => {
    const app = new Container()
      .registerFactory('port', (): number => 80)
      .registerFactory('timeout', (): number => 30)
    type NumericKey = 'port' | 'timeout'

    function replace<K extends NumericKey>(key: K, value: number) {
      // @ts-expect-error — TypeScript cannot reduce the value type for an unresolved K
      app.override(key, value)
      return app.override<NumericKey>(key, value)
    }

    expectTypeOf(replace('port', 8080)).toEqualTypeOf<typeof app>()
  })

  it('lets a typed wrapper narrow a correlated pair before forwarding it', () => {
    const app = new Container()
      .registerFactory('port', (): number => 80)
      .registerFactory('host', (): string => 'localhost')
    type Services = Container.Resolve<typeof app>

    function replace<K extends keyof Services>(key: K, value: Services[K]) {
      // @ts-expect-error — K can be a union and the arguments can mismatch
      return app.override(key, value)
    }

    function replacePair(...pair: ['port', number] | ['host', string]) {
      // @ts-expect-error — spreading a union of tuples into fixed parameters requires narrowing
      app.override(...pair)
      if (pair[0] === 'port') return app.override(...pair)
      return app.override(...pair)
    }

    expectTypeOf(replacePair('port', 8080)).toEqualTypeOf<typeof app>()
    replacePair('host', 'test')
    // @ts-expect-error — the pair must match one of the alternatives
    replacePair('port', 'test')
  })

  it('positive: known key, exact type compiles', () => {
    const c = new Container().registerClass('logger', L, [])
    c.override('logger', new L())
  })

  it('return type is `this` — preserves the container type for chaining', () => {
    const c = new Container().registerValue('n', 1 as number)
    expectTypeOf(c.override('n', 2)).toEqualTypeOf<typeof c>()
  })

  it('@ts-expect-error: unknown key — must be keyof T', () => {
    const c = new Container().registerClass('logger', L, [])
    // @ts-expect-error — 'missing' is not a key of T
    c.override('missing', new L())
  })

  it('@ts-expect-error: value of a wrong primitive type', () => {
    const c = new Container().registerClass('logger', L, [])
    // @ts-expect-error — number is not assignable to L
    c.override('logger', 42)
  })

  it('@ts-expect-error: structurally incompatible class', () => {
    const c = new Container().registerClass('logger', L, [])
    class Other { other = true }
    // @ts-expect-error — Other lacks `log(msg: string)`
    c.override('logger', new Other())
  })

  it('positive: subclass is assignable to the registered type', () => {
    class SubL extends L { extra = 1 }
    const c = new Container().registerClass('logger', L, [])
    c.override('logger', new SubL())
  })

  it('positive: symbol key', () => {
    const DB = Symbol('db')
    class Db {}
    const c = new Container().registerClass(DB, Db, [])
    c.override(DB, new Db())
  })
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * v3.0 — Compile-time lifetime guard (Variant C)
 *
 * `AllowedDeps<T, L>` filters the visible keyspace inside a registration so
 * that singleton consumers cannot inject scoped/transient deps. The runtime
 * guard in get() still fires for `as`-cast bypasses; these tests cover the
 * TypeScript-level coverage.
 * ────────────────────────────────────────────────────────────────────────────
 */

describe('Phase 8 — compile-time lifetime guard', () => {
  class Dep {
    public readonly mark = 'dep'
  }
  class Consumer {
    constructor(public readonly d: Dep) {}
  }

  it('singleton class can depend on a singleton class', () => {
    new Container()
      .registerClass('dep', Dep, [], 'singleton')
      .registerClass('consumer', Consumer, ['dep'], 'singleton')
  })

  it('singleton class cannot depend on a scoped class', () => {
    const c = new Container().registerClass('dep', Dep, [], 'scoped')
    // @ts-expect-error — 'dep' is scoped; AllowedDeps excludes it from the singleton's deps tuple
    c.registerClass('consumer', Consumer, ['dep'], 'singleton')
  })

  it('singleton class cannot depend on a transient class', () => {
    const c = new Container().registerClass('dep', Dep, [], 'transient')
    // @ts-expect-error — 'dep' is transient; AllowedDeps excludes it
    c.registerClass('consumer', Consumer, ['dep'], 'singleton')
  })

  it('singleton class CAN depend on a Lazy<singleton> companion', () => {
    /*
     * LazySpec<V, 'singleton'> passes the AllowedDeps<T, 'singleton'> filter:
     * a singleton may legally defer its dependency on another singleton via
     * a lazy wrapper (useful for breaking init-time cycles between singletons)
     */
    class HolderLazy {
      constructor(public readonly d: Lazy<Dep>) {}
    }
    new Container()
      .registerClass('dep', Dep, [], 'singleton', 'depLazy')
      .registerClass('holder', HolderLazy, ['depLazy'], 'singleton')
  })

  it('singleton class CAN depend on a factory-created Lazy<singleton> companion', () => {
    class HolderLazy {
      constructor(public readonly d: Lazy<Dep>) {}
    }
    new Container()
      .registerFactory('dep', () => new Dep(), 'singleton', 'depLazy')
      .registerClass('holder', HolderLazy, ['depLazy'], 'singleton')
  })

  it('singleton class CANNOT depend on a Lazy<scoped> companion', () => {
    // v4: Lazy preserves the target's lifetime — Lazy<scoped> is not singleton-safe
    class HolderLazy {
      constructor(public readonly d: Lazy<Dep>) {}
    }
    const c = new Container().registerClass('dep', Dep, [], 'scoped', 'depLazy')
    // @ts-expect-error — LazySpec<Dep, 'scoped'> is excluded by AllowedDeps<T, 'singleton'>
    c.registerClass('holder', HolderLazy, ['depLazy'], 'singleton')
  })

  it('singleton class CANNOT depend on a factory-created Lazy<scoped> companion', () => {
    class HolderLazy {
      constructor(public readonly d: Lazy<Dep>) {}
    }
    const c = new Container().registerFactory('dep', () => new Dep(), 'scoped', 'depLazy')
    // @ts-expect-error — the factory companion preserves the scoped target lifetime
    c.registerClass('holder', HolderLazy, ['depLazy'], 'singleton')
  })

  it('singleton class CANNOT depend on a Lazy<transient> companion', () => {
    class HolderLazy {
      constructor(public readonly d: Lazy<Dep>) {}
    }
    const c = new Container().registerClass('dep', Dep, [], 'transient', 'depLazy')
    // @ts-expect-error — LazySpec<Dep, 'transient'> is excluded by AllowedDeps<T, 'singleton'>
    c.registerClass('holder', HolderLazy, ['depLazy'], 'singleton')
  })

  it('scoped class CAN depend on a Lazy<scoped> companion', () => {
    /*
     * Non-singleton consumers are not filtered by AllowedDeps — any companion
     * (or direct dep) is legal. This preserves the v3 ergonomics for
     * scoped↔scoped cycle-breaking inside a request scope
     */
    class HolderLazy {
      constructor(public readonly d: Lazy<Dep>) {}
    }
    new Container()
      .registerClass('dep', Dep, [], 'scoped', 'depLazy')
      .registerClass('holder', HolderLazy, ['depLazy'], 'scoped')
  })

  it('scoped class can depend on a scoped class', () => {
    new Container()
      .registerClass('dep', Dep, [], 'scoped')
      .registerClass('consumer', Consumer, ['dep'], 'scoped')
  })

  it('scoped class can depend on a transient class', () => {
    // Per runtime semantics: scoped/transient targets accept any dependency lifetime
    new Container()
      .registerClass('dep', Dep, [], 'transient')
      .registerClass('consumer', Consumer, ['dep'], 'scoped')
  })

  it('transient class can depend on a scoped class', () => {
    new Container()
      .registerClass('dep', Dep, [], 'scoped')
      .registerClass('consumer', Consumer, ['dep'], 'transient')
  })

  it('singleton factory `c` is narrowed to AllowedDeps<T, "singleton">', () => {
    const c = new Container()
      .registerClass('singletonDep', Dep, [], 'singleton')
      .registerClass('scopedDep', Dep, [], 'scoped')

    c.registerFactory('built', (c) => {
      // singletonDep is visible — singleton deps are legal for a singleton target
      const ok = c.get('singletonDep')
      void ok
      // @ts-expect-error — scopedDep is filtered out of the narrowed container's keys
      c.get('scopedDep')
      return new Dep()
    }, 'singleton')
  })

  it('scoped factory `c` is NOT narrowed (any dep is legal)', () => {
    const c = new Container()
      .registerClass('singletonDep', Dep, [], 'singleton')
      .registerClass('scopedDep', Dep, [], 'scoped')
      .registerClass('transientDep', Dep, [], 'transient')

    c.registerFactory('built', (c) => {
      const a = c.get('singletonDep')
      const b = c.get('scopedDep')
      const x = c.get('transientDep')
      void a; void b; void x
      return new Dep()
    }, 'scoped')
  })

  it('registerValue values count as singleton — legal in singleton factories', () => {
    const c = new Container().registerValue('cfg', {port: 8080})
    c.registerFactory('built', (c) => {
      const v = c.get('cfg')
      return v.port
    }, 'singleton')
  })

  it('an explicit non-singleton generic requires the matching runtime lifetime', () => {
    if (false) {
      // @ts-expect-error — the type-level lifetime cannot differ from the omitted runtime default
      new Container().registerClass<'dep', Dep, [], 'scoped'>('dep', Dep, [])
      // @ts-expect-error — the type-level lifetime cannot differ from the omitted runtime default
      new Container().registerFactory<'dep', Dep, 'scoped'>('dep', () => new Dep())
    }

    new Container().registerClass<'dep', Dep, [], 'scoped'>('dep', Dep, [], 'scoped')
    new Container().registerFactory<'dep', Dep, 'scoped'>('dep', () => new Dep(), 'scoped')
  })

  it('treats a target lifetime that may be singleton as singleton-safe', () => {
    const lifetime: 'singleton' | 'scoped' = Math.random() > 0.5
      ? 'singleton'
      : 'scoped'
    const c = new Container().registerClass('dep', Dep, [], 'scoped')

    // @ts-expect-error — runtime selection may create a singleton consumer
    c.registerClass('classConsumer', Consumer, ['dep'], lifetime)
    c.registerFactory('factoryConsumer', (resolver) => {
      // @ts-expect-error — possibly-singleton factories cannot see scoped keys
      resolver.get('dep')
      return new Consumer(new Dep())
    }, lifetime)
    // @ts-expect-error — deps-aware factories apply the same conservative filter
    c.registerFactory('depsFactoryConsumer', () => new Consumer(new Dep()), ['dep'], lifetime)
    // @ts-expect-error — declarative async factories apply the same filter
    c.registerAsyncFactory('asyncConsumer', async (dep: Dep) => new Consumer(dep), ['dep'], lifetime)
  })

  it('allows short-lived lifetime unions to depend on short-lived services', () => {
    const lifetime: 'scoped' | 'transient' = Math.random() > 0.5
      ? 'scoped'
      : 'transient'

    new Container()
      .registerClass('dep', Dep, [], 'scoped')
      .registerClass('consumer', Consumer, ['dep'], lifetime)
  })
})

describe('Phase 8 — Spec / SpecMap helpers', () => {
  it('SpecMap defaults entries to singleton', () => {
    type M = SpecMap<{logger: L; cfg: {port: number}}>
    expectTypeOf<M['logger']>().toEqualTypeOf<Spec<L, 'singleton'>>()
    expectTypeOf<M['cfg']>().toEqualTypeOf<Spec<{port: number}, 'singleton'>>()
  })

  it('SpecMap with an explicit lifetime applies it to every entry', () => {
    type M = SpecMap<{req: {id: string}}, 'scoped'>
    expectTypeOf<M['req']>().toEqualTypeOf<Spec<{id: string}, 'scoped'>>()
  })

  it('Container.Resolve unwraps Spec back to a flat shape', () => {
    const builder = new Container()
      .registerValue('cfg', {port: 8080})
      .registerClass('logger', L, [])
    type Flat = Container.Resolve<typeof builder>
    expectTypeOf<Flat['logger']>().toEqualTypeOf<L>()
    expectTypeOf<Flat['cfg']>().toEqualTypeOf<{readonly port: 8080}>()
  })
})

describe('Phase 4 — async-factory inference', () => {
  it('async factory: get() returns Promise<V>; no implicit Awaited unwrap', () => {
    /*
     * The container caches the factory's return value verbatim. An async factory
     * produces `Promise<V>` — `get()` returns that same Promise, callers await
     */
    const c = new Container().registerFactory('db', async () => new L())
    expectTypeOf(c.get('db')).toEqualTypeOf<Promise<L>>()
  })
})

describe('has() checks runtime registration', () => {
  it('keeps late registrations outside the original graph', () => {
    const root = new Container().registerValue('n', 1 as number)
    const child = root.createScope()
    root.registerValue('late', 'new')
    const key: string = 'late'

    expectTypeOf(child.has('late')).toEqualTypeOf<boolean>()
    expectTypeOf(child.get('n')).toEqualTypeOf<number>()
    if (child.has(key)) {
      // @ts-expect-error runtime registration cannot widen the type-state
      child.get(key)
      // @ts-expect-error the child type does not know the late key
      child.get('late')
      if (key === 'n') expectTypeOf(child.get(key)).toEqualTypeOf<number>()
    }

    const token = Symbol('logger')
    const withSymbol = new Container().registerClass(token, L, [])
    const dynamic = Symbol() as symbol
    if (withSymbol.has(dynamic)) {
      // @ts-expect-error a broad symbol cannot be resolved
      withSymbol.get(dynamic)
      const isToken = (key: symbol): key is typeof token => key === token
      if (isToken(dynamic)) expectTypeOf(withSymbol.get(dynamic)).toEqualTypeOf<L>()
    }
  })
})

describe('Phase 4 — Container.Providers', () => {
  it('Providers<C> maps each registered key to a zero-arg thunk returning the service', () => {
    const c = new Container()
      .registerClass('logger', L, [])
      .registerClass('repo', UserRepoImpl, [])
    type P = Container.Providers<typeof c>

    expectTypeOf<P['logger']>().toEqualTypeOf<() => L>()
    expectTypeOf<P['repo']>().toEqualTypeOf<() => UserRepoImpl>()
  })

  it('Providers<C> preserves Lazy<V> wrapper shape for lazy-companion keys', () => {
    const c = new Container()
      .registerClass('clock', L, [], 'transient', 'clockLazy')
    type P = Container.Providers<typeof c>

    expectTypeOf<P['clock']>().toEqualTypeOf<() => L>()
    /*
     * The companion's provider returns the Lazy<L> wrapper, not L directly —
     * matches the registered shape
     */
    expectTypeOf<P['clockLazy']>().toEqualTypeOf<() => Lazy<L>>()
  })

  it('Providers<C> rejects an extraneous key', () => {
    const c = new Container().registerClass('logger', L, [])
    const _bad: Container.Providers<typeof c> = {
      logger: () => new L(),
      // @ts-expect-error — 'extra' is not in keyof T
      extra: () => new L()
    }
    void _bad
  })

  it('Providers<C> rejects a missing key', () => {
    const c = new Container()
      .registerClass('logger', L, [])
      .registerClass('repo', UserRepoImpl, [])
    // @ts-expect-error — 'repo' is required
    const _bad: Container.Providers<typeof c> = {
      logger: () => new L()
    }
    void _bad
  })

  it('Providers<C> resolves to never for non-Container types', () => {
    expectTypeOf<Container.Providers<string>>().toEqualTypeOf<never>()
  })
})

describe('scope inputs — declarations and provision', () => {
  interface RequestContext {
    readonly requestId: string
  }

  interface AuthContext {
    readonly userId: string
  }

  const INPUT = Symbol('input')
  const request = {requestId: 'request'} satisfies RequestContext
  const auth = {userId: 'user'} satisfies AuthContext

  it('accepts finite required string and symbol declarations', () => {
    new Container()
      .declareScopeInputs<{
        request: RequestContext
        '0': string
        [INPUT]: AuthContext
        optionalValue: AuthContext | undefined
      }>()

    function preserveReadonly(inputs: ScopeInputMap<{readonly request: RequestContext}>) {
      // @ts-expect-error — the mapped entry preserves the readonly property
      inputs.request = inputs.request
    }
  })

  it('accepts unions with the same key set and different values', () => {
    type Context =
      | {context: RequestContext}
      | {context: AuthContext}

    expectTypeOf<ScopeInputMap<Context>>().not.toEqualTypeOf<never>()
    const root = new Container().declareScopeInputs<Context>()
    expectTypeOf(root.createScope({context: request}).get('context'))
      .toEqualTypeOf<RequestContext | AuthContext>()
    root.createScope({context: auth})
  })

  it('tracks __proto__ as a scope input in readiness and extracted graph types', () => {
    const root = new Container().declareScopeInputs<{['__proto__']: RequestContext}>()
      .registerFactory('id', r => r.get('__proto__').requestId, ['__proto__'], 'scoped')
    expectTypeOf<Container.Resolve<typeof root>['__proto__']>().toEqualTypeOf<RequestContext>()
    expectTypeOf<keyof Container.Providers<typeof root>>().toEqualTypeOf<'id'>()
    expectTypeOf<Container.ReadyKeys<typeof root>>().toBeNever()
    const scope = root.createScope({['__proto__']: request}).createScope()
    expectTypeOf(scope.get('__proto__')).toEqualTypeOf<RequestContext>()
    expectTypeOf(scope.get('id')).toEqualTypeOf<string>()
    // @ts-expect-error — the inherited input is already provided
    scope.createScope({['__proto__']: request})
    // @ts-expect-error — the input reserves its registration key
    root.registerValue('__proto__', request)
  })

  it('rejects invalid declaration maps', () => {
    // @ts-expect-error — numeric keys are not scope-input keys
    new Container().declareScopeInputs<{0: RequestContext}>()
    // @ts-expect-error — optional declaration keys are not allowed
    new Container().declareScopeInputs<{request?: RequestContext}>()
    // @ts-expect-error — broad string index signatures are not finite
    new Container().declareScopeInputs<Record<string, RequestContext>>()
    // @ts-expect-error — broad symbol index signatures are not finite
    new Container().declareScopeInputs<Record<symbol, RequestContext>>()
    // @ts-expect-error — a template-pattern index signature is not finite
    new Container().declareScopeInputs<{[key: `req-${string}`]: number}>()
    // @ts-expect-error — adding a finite key cannot make a pattern finite
    new Container().declareScopeInputs<{[key: `id-${number}`]: number; [INPUT]: AuthContext}>()
    new Container().declareScopeInputs<Record<`req-${'a' | 'b'}`, number>>()
      .createScope({'req-a': 1}).get('req-a')
    // @ts-expect-error — union variants must have the same key set
    new Container().declareScopeInputs<
      {request: RequestContext} | {auth: AuthContext}
    >()
  })

  it('rejects repeated declarations and collisions with graph keys', () => {
    const declared = new Container()
      .declareScopeInputs<{request: RequestContext}>()

    // @ts-expect-error — request is already declared
    declared.declareScopeInputs<{request: RequestContext}>()

    const registered = new Container().registerValue('request', request)
    // @ts-expect-error — request already exists as a registration
    registered.declareScopeInputs<{request: RequestContext}>()

    // @ts-expect-error — input keys participate in the duplicate-key guard
    declared.registerValue('request', request)
    // @ts-expect-error — input keys participate in the class duplicate-key guard
    declared.registerClass('request', L, [])
    // @ts-expect-error — input keys participate in the factory duplicate-key guard
    declared.registerFactory('request', () => request)
    // @ts-expect-error — a lazy companion cannot collide with an input
    declared.registerClass('logger', L, [], 'singleton', 'request')
  })

  it('provides only required keys and preserves the parent type-state', () => {
    const root = new Container()
      .declareScopeInputs<{
        request: RequestContext
        auth: AuthContext
      }>()

    // @ts-expect-error — root inputs are not ready
    root.get('request')

    const requestScope = root.createScope({request})
    expectTypeOf(requestScope.get('request')).toEqualTypeOf<RequestContext>()
    // @ts-expect-error — auth has not been provided
    requestScope.get('auth')
    // @ts-expect-error — child refinement does not mutate the parent type-state
    root.get('request')

    const authScope = requestScope.createScope({auth})
    expectTypeOf(authScope.get('request')).toEqualTypeOf<RequestContext>()
    expectTypeOf(authScope.get('auth')).toEqualTypeOf<AuthContext>()

    // @ts-expect-error — ready inputs cannot be provided again
    authScope.createScope({request})
    // @ts-expect-error — unknown keys are rejected
    requestScope.createScope({unknown: true})
    // @ts-expect-error — input values must match the declared slot type
    root.createScope({request: {requestId: 42}})
  })

  it('accepts an empty record without changing type-state', () => {
    const root = new Container().declareScopeInputs<{request: RequestContext}>()
    const scope = root.createScope({})

    // @ts-expect-error — an empty record provides no input
    scope.get('request')
  })

  it('counts only properties required in every invocation-record branch', () => {
    const root = new Container()
      .declareScopeInputs<{
        request: RequestContext
        auth: AuthContext
      }>()

    const optional: {request: RequestContext; auth?: AuthContext} = {request}
    const optionalScope = root.createScope(optional)
    optionalScope.get('request')
    // @ts-expect-error — optional auth does not open the slot
    optionalScope.get('auth')

    const union: {request: RequestContext} | {request: RequestContext; auth: AuthContext} =
      Math.random() > 0.5 ? {request} : {request, auth}
    const unionScope = root.createScope(union)
    unionScope.get('request')
    // @ts-expect-error — auth is not required in every union branch
    unionScope.get('auth')
  })

  it('keeps disjoint partial input alternatives unreadable until the caller narrows the record', () => {
    const token = Symbol('token')
    const root = new Container().registerValue('shared', 1)
      .declareScopeInputs<{tenant: string; [token]: number}>()

    function open(inputs: {tenant: string} | {[token]: number}) {
      const scope = root.createScope(inputs)
      expectTypeOf<Container.ReadyKeys<typeof scope>>().toEqualTypeOf<'shared'>()
      // @ts-expect-error — the symbol may be the only supplied key
      scope.get('tenant')
      // @ts-expect-error — tenant may be the only supplied key
      scope.get(token)
      if ('tenant' in inputs) {
        expectTypeOf(root.createScope(inputs).get('tenant')).toEqualTypeOf<string>()
      } else {
        expectTypeOf(root.createScope(inputs).get(token)).toEqualTypeOf<number>()
      }
    }
    void open
  })

  it('treats a required undefined value as provided', () => {
    const root = new Container()
      .declareScopeInputs<{auth: AuthContext | undefined}>()
    const scope = root.createScope({auth: undefined})

    expectTypeOf(scope.get('auth')).toEqualTypeOf<AuthContext | undefined>()
    // @ts-expect-error — Partial must not admit explicit undefined for required values
    new Container().declareScopeInputs<{auth: AuthContext}>().createScope({auth: undefined})
  })

  it('requires provision to be safe for every graph branch', () => {
    const branched = new Container().use(c => Math.random() > 0.5
      ? c.declareScopeInputs<{input: number; [INPUT]: AuthContext}>()
        .registerFactory('read', r => r.get('input').toFixed(), ['input'], 'scoped')
      : c.declareScopeInputs<{input: string; [INPUT]: AuthContext}>()
        .registerFactory('read', r => r.get('input').toUpperCase(), ['input'], 'scoped'))
    // @ts-expect-error — each branch can require a different value type
    branched.createScope({input: 1})
    // @ts-expect-error — providing an unrelated input does not open read
    branched.createScope({[INPUT]: auth}).get('read')
    expectTypeOf(branched.createScope({[INPUT]: auth}).get(INPUT)).toEqualTypeOf<AuthContext>()

    const mixed = new Container().use(c => Math.random() > 0.5
      ? c.declareScopeInputs<{input: RequestContext}>()
      : c.registerFactory('input', () => request, 'scoped'))
    // @ts-expect-error — input may be a registration
    mixed.createScope({input: request})
    // @ts-expect-error — input may be a scope input
    mixed.override('input', request)
  })

  it('keeps requirements on the branches that still need them', () => {
    const root = new Container().declareScopeInputs<{text: string; count: number}>()
      .use(c => Math.random() > 0.5
        ? c.registerFactory('read', r => r.get('text'), ['text'], 'scoped')
        : c.registerAsyncFactory('read', async (count: number) => count, ['count'], 'scoped'))
    const partial = root.createScope({text: 'test'})
    // @ts-expect-error — the async branch still needs count
    partial.getAsync('read')
    const complete = partial.createScope({count: 1})
    expectTypeOf(complete.getAsync('read')).toEqualTypeOf<Promise<string | number>>()
    // @ts-expect-error — the possible async registration still requires getAsync()
    complete.get('read')
  })

  it('rejects extra keys in variables and union branches', () => {
    const root = new Container().declareScopeInputs<{request: RequestContext}>()
    const extra = {request, extra: true}

    // @ts-expect-error — exactness applies to pre-typed variables
    root.createScope(extra)

    const union: {request: RequestContext} | {request: RequestContext; extra: true} =
      Math.random() > 0.5 ? {request} : {request, extra: true}
    // @ts-expect-error — extra is present in one union branch
    root.createScope(union)
  })

  it('allows declarations on an existing child without providing the value', () => {
    const requestScope = new Container()
      .declareScopeInputs<{request: RequestContext}>()
      .createScope({request})
    const declaredChild = requestScope
      .declareScopeInputs<{auth: AuthContext}>()

    // @ts-expect-error — declaration alone does not seed the receiver cache
    declaredChild.get('auth')
    expectTypeOf(
      declaredChild.createScope({auth}).get('auth')
    ).toEqualTypeOf<AuthContext>()
  })

  it('keeps ordinary Spec and LazySpec identity on the no-requirement path', () => {
    expectTypeOf<
      WithRequirements<Spec<L, 'singleton'>, never>
    >().toEqualTypeOf<Spec<L, 'singleton'>>()
    expectTypeOf<
      WithRequirements<LazySpec<L, 'scoped'>, never>
    >().toEqualTypeOf<LazySpec<L, 'scoped'>>()
  })
})

describe('scope inputs — requirement propagation', () => {
  interface RequestContext {
    readonly requestId: string
  }

  interface AuthContext {
    readonly userId: string
  }

  class PublicService {
    constructor(readonly request: RequestContext) {}
  }

  class AccountService {
    constructor(
      readonly request: RequestContext,
      readonly auth: AuthContext
    ) {}
  }

  class Controller {
    constructor(
      readonly account: AccountService,
      readonly logger: L
    ) {}
  }

  class AuthService {
    constructor(readonly auth: AuthContext) {}
  }

  class Dashboard {
    constructor(
      readonly publicService: PublicService,
      readonly authService: AuthService
    ) {}
  }

  const request = {requestId: 'request'} satisfies RequestContext
  const auth = {userId: 'user'} satisfies AuthContext

  it('propagates requirements through linear and multi-input graphs', () => {
    const root = new Container()
      .declareScopeInputs<{
        request: RequestContext
        auth: AuthContext
      }>()
      .registerClass('logger', L, [])
      .registerClass('publicService', PublicService, ['request'], 'scoped')
      .registerClass('authService', AuthService, ['auth'], 'scoped')
      .registerClass(
        'accountService',
        AccountService,
        ['request', 'auth'],
        'scoped'
      )
      .registerClass(
        'dashboard',
        Dashboard,
        ['publicService', 'authService'],
        'scoped'
      )
      .registerClass(
        'controller',
        Controller,
        ['accountService', 'logger'],
        'scoped'
      )

    // @ts-expect-error — request is blocked on root
    root.get('publicService')
    // @ts-expect-error — request and auth are blocked on root
    root.get('controller')

    const publicScope = root.createScope({request})
    expectTypeOf(publicScope.get('publicService')).toEqualTypeOf<PublicService>()
    // @ts-expect-error — accountService transitively requires auth
    publicScope.get('accountService')
    // @ts-expect-error — controller inherits accountService requirements
    publicScope.get('controller')
    // @ts-expect-error — the diamond still requires auth through authService
    publicScope.get('dashboard')

    const authenticatedScope = publicScope.createScope({auth})
    expectTypeOf(authenticatedScope.get('accountService')).toEqualTypeOf<AccountService>()
    expectTypeOf(authenticatedScope.get('controller')).toEqualTypeOf<Controller>()
    expectTypeOf(authenticatedScope.get('dashboard')).toEqualTypeOf<Dashboard>()
  })

  it('propagates requirements to class lazy companions', () => {
    const root = new Container()
      .declareScopeInputs<{request: RequestContext}>()
      .registerClass(
        'publicService',
        PublicService,
        ['request'],
        'scoped',
        'publicServiceLazy'
      )

    // @ts-expect-error — the companion is blocked with its target
    root.get('publicServiceLazy')

    const scope = root.createScope({request})
    expectTypeOf(scope.get('publicServiceLazy')).toEqualTypeOf<Lazy<PublicService>>()
  })

  it('prevents singletons from selecting scope inputs', () => {
    const root = new Container().declareScopeInputs<{request: RequestContext}>()

    // @ts-expect-error — a singleton class cannot depend on a scoped input
    root.registerClass('publicService', PublicService, ['request'])
    // @ts-expect-error — a default singleton deps-aware factory cannot select it
    root.registerFactory('requestId', (c) => c.get('request').requestId, ['request'])
  })

  it('gives deps-aware factories a resolver-only selection view', () => {
    const root = new Container()
      .registerValue('logger', new L())
      .registerValue('other', 1 as const)

    const built = root.registerFactory('message', (c) => {
      expectTypeOf(c.get('logger')).toEqualTypeOf<L>()
      expectTypeOf(c.has('other')).toEqualTypeOf<boolean>()
      // @ts-expect-error — an unlisted ready dependency is hidden
      c.get('other')
      // @ts-expect-error — the resolver cannot mutate the graph
      c.registerValue('x', 1)
      // @ts-expect-error — the resolver cannot create scopes
      c.createScope()
      // @ts-expect-error — the resolver has no disposal API
      c.dispose()
      return 'message' as const
    }, ['logger'])

    expectTypeOf(built.get('message')).toEqualTypeOf<'message'>()
    // @ts-expect-error — duplicate-key guards still apply to the result key
    built.registerValue('message', 'other')

    const transientRoot = root.registerClass('transient', L, [], 'transient')
    // @ts-expect-error — the default singleton overload keeps the lifetime filter
    transientRoot.registerFactory('invalid', () => 'invalid', ['transient'])
  })

  it('propagates scoped factory requirements to result and lazy companion', () => {
    const root = new Container()
      .declareScopeInputs<{auth: AuthContext}>()
      .registerFactory(
        'userId',
        (c) => c.get('auth').userId,
        ['auth'],
        'scoped',
        'userIdLazy'
      )

    // @ts-expect-error — factory result requires auth
    root.get('userId')
    // @ts-expect-error — lazy companion carries the same requirement
    root.get('userIdLazy')

    const scope = root.createScope({auth})
    expectTypeOf(scope.get('userId')).toEqualTypeOf<string>()
    expectTypeOf(scope.get('userIdLazy')).toEqualTypeOf<Lazy<string>>()
  })

  it('keeps blocked dependencies hidden from callback-only factories', () => {
    const root = new Container().declareScopeInputs<{auth: AuthContext}>()

    root.registerFactory('userId', (c) => {
      // @ts-expect-error — callback-only factories cannot declare the input edge
      c.get('auth')
      return 'unknown'
    }, 'scoped')

    const requirementFree = root.registerFactory(
      'constant',
      () => 'constant' as const,
      'scoped'
    )
    expectTypeOf(
      requirementFree.createScope().get('constant')
    ).toEqualTypeOf<'constant'>()
  })

  it('supports strict child registration followed by refinement', () => {
    const requestScope = new Container()
      .declareScopeInputs<{
        request: RequestContext
        auth: AuthContext
      }>()
      .createScope({request})
    const extended = requestScope.registerClass(
      'accountService',
      AccountService,
      ['request', 'auth'],
      'scoped'
    )

    // @ts-expect-error — the new service remains blocked until refinement
    extended.get('accountService')
    expectTypeOf(
      extended.createScope({auth}).get('accountService')
    ).toEqualTypeOf<AccountService>()
  })
})

describe('scope inputs — helpers and compatibility', () => {
  interface RequestContext {
    readonly requestId: string
  }

  class Handler {
    constructor(readonly request: RequestContext) {}
  }

  it('exposes Container.ReadyKeys for generic async-capable resolvers', () => {
    function legacyResolve<
      T extends DependenciesMap,
      K extends keyof T
    >(container: Container<T>, key: K) {
      // @ts-expect-error — keyof T may include a blocked entry
      return container.get(key)
    }

    function resolveReady<
      T extends DependenciesMap,
      K extends Container.ReadyKeys<Container<T>>
    >(container: Container<T>, key: K): Promise<Awaited<T[K]['type']>> {
      return container.getAsync(key)
    }

    const ordinary = new Container().registerValue('answer', 42 as const)
    expectTypeOf(resolveReady(ordinary, 'answer')).toEqualTypeOf<Promise<42>>()
    void legacyResolve
  })

  it('checks explicitly selected keys against readiness and async mode', () => {
    const key = 'value' as string | symbol
    const ordinary = new Container().registerValue('value', 1)

    if (key === 'value' && ordinary.has(key)) {
      ordinary.get(key)
    }

    const mixed = ordinary
      .registerAsyncFactory('name', async () => 'InferDI', [])

    if ((key === 'value' || key === 'name') && mixed.has(key)) {
      void mixed.getAsync(key)
    }

    const partial = new Container()
      .declareScopeInputs<{request: RequestContext}>()

    if (key === 'request' && partial.has(key)) {
      // @ts-expect-error — a registration probe does not prove readiness
      partial.get(key)
    }
  })

  it('excludes scope inputs from override and Providers', () => {
    const root = new Container()
      .declareScopeInputs<{request: RequestContext}>()
      .registerValue('logger', new L())

    // @ts-expect-error — inputs are external values, not registrations
    root.override('request', {requestId: 'request'})

    type Providers = Container.Providers<typeof root>
    expectTypeOf<keyof Providers>().toEqualTypeOf<'logger'>()
    expectTypeOf<Providers['logger']>().toEqualTypeOf<() => L>()
  })

  it('keeps full-graph extraction helpers', () => {
    const root = new Container()
      .declareScopeInputs<{request: RequestContext}>()
      .registerClass('handler', Handler, ['request'], 'scoped')

    type Resolved = Container.Resolve<typeof root>
    type Unwrapped = Container.ResolveUnwrapped<typeof root>
    expectTypeOf<Resolved['request']>().toEqualTypeOf<RequestContext>()
    expectTypeOf<Resolved['handler']>().toEqualTypeOf<Handler>()
    expectTypeOf<Unwrapped['request']>().toEqualTypeOf<RequestContext>()
  })

  it('supports named modules with public scope-input helpers', () => {
    type Inputs = ScopeInputMap<{request: RequestContext}>
    type Output = {
      handler: WithRequirements<Spec<Handler, 'scoped'>, 'request'>
    }
    const module: Module<Inputs, Output> = (c) => c.registerClass(
      'handler',
      Handler,
      ['request'],
      'scoped'
    )

    const root = new Container()
      .declareScopeInputs<{request: RequestContext}>()
      .use(module)
    const scope = root.createScope({request: {requestId: 'request'}})
    expectTypeOf(scope.get('handler')).toEqualTypeOf<Handler>()
  })
})
