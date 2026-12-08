import {describe, it, expect, vi} from 'vitest'
import {
  Container,
  type DependenciesMap,
  type Lazy,
  type Module,
  type ModuleContainer,
  type ScopeInputMap,
  type Spec
} from '../src/development'
import {Container as Production} from '../src/production'
import {
  AppConfig,
  ConsoleLogger,
  runtimes,
  Service,
  TrackableAsync,
  TrackableSync
} from './helpers'

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Phase 1 — Functional
 * ────────────────────────────────────────────────────────────────────────────
 */

describe.each(runtimes)('%s registration and lookup', (runtime, Container) => {
  describe('registerClass', () => {
    it('resolves a class with zero arity', () => {
      const c = new Container().registerClass('logger', ConsoleLogger, [])

      expect(c.get('logger')).toBeInstanceOf(ConsoleLogger)
    })

    it('passes dependencies to the constructor in declared order', () => {
      const c = new Container()
        .registerClass('logger', ConsoleLogger, [])
        .registerClass('service', Service, ['logger'])

      const svc = c.get('service')

      expect(svc).toBeInstanceOf(Service)
      expect(svc.logger).toBe(c.get('logger'))
    })
  })

  /*
   * Arity unrolling in Container.registerClass — separate branches for len === 0..7
   * and the tail (len >= 8) via Reflect.construct. len === 0 and 1 are already
   * covered above (ConsoleLogger / Service); here we cover 2..7 and the tail
   */
  describe('arity unrolling — all JIT-optimization branches', () => {
    it('len === 2: both args are passed in the right order', () => {
      class Two {
        constructor(public a: number, public b: string) {}
      }
      const c = new Container()
        .registerValue('n', 1)
        .registerValue('s', 'x')
        .registerClass('two', Two, ['n', 's'])

      const inst = c.get('two')
      expect(inst.a).toBe(1)
      expect(inst.b).toBe('x')
    })

    it('len === 3', () => {
      class Three {
        constructor(public a: number, public b: string, public c: boolean) {}
      }
      const c = new Container()
        .registerValue('n', 1)
        .registerValue('s', 'x')
        .registerValue('bo', true)
        .registerClass('three', Three, ['n', 's', 'bo'])

      const inst = c.get('three')
      expect([inst.a, inst.b, inst.c]).toEqual([1, 'x', true])
    })

    it('len === 4', () => {
      class Four {
        constructor(
          public a: number,
          public b: string,
          public c: boolean,
          public d: number
        ) {}
      }
      const c = new Container()
        .registerValue('n1', 1)
        .registerValue('s', 'x')
        .registerValue('bo', true)
        .registerValue('n2', 2)
        .registerClass('four', Four, ['n1', 's', 'bo', 'n2'])

      const inst = c.get('four')
      expect([inst.a, inst.b, inst.c, inst.d]).toEqual([1, 'x', true, 2])
    })

    it('len === 5', () => {
      class Five {
        constructor(
          public a: number,
          public b: number,
          public c: number,
          public d: number,
          public e: number
        ) {}
      }
      const c = new Container()
        .registerValue('a', 1)
        .registerValue('b', 2)
        .registerValue('c', 3)
        .registerValue('d', 4)
        .registerValue('e', 5)
        .registerClass('five', Five, ['a', 'b', 'c', 'd', 'e'])

      const inst = c.get('five')
      expect([inst.a, inst.b, inst.c, inst.d, inst.e]).toEqual([1, 2, 3, 4, 5])
    })

    it('len === 6: explicitly unrolled arity 6', () => {
      class Six {
        constructor(
          public a: number,
          public b: number,
          public c: number,
          public d: number,
          public e: number,
          public f: number
        ) {}
      }
      const c = new Container()
        .registerValue('a', 1)
        .registerValue('b', 2)
        .registerValue('c', 3)
        .registerValue('d', 4)
        .registerValue('e', 5)
        .registerValue('f', 6)
        .registerClass('six', Six, ['a', 'b', 'c', 'd', 'e', 'f'])

      const inst = c.get('six')
      expect([inst.a, inst.b, inst.c, inst.d, inst.e, inst.f]).toEqual([1, 2, 3, 4, 5, 6])
    })

    it('len === 7: explicitly unrolled arity 7', () => {
      class Seven {
        constructor(
          public a: number,
          public b: number,
          public c: number,
          public d: number,
          public e: number,
          public f: number,
          public g: number
        ) {}
      }
      const c = new Container()
        .registerValue('a', 1)
        .registerValue('b', 2)
        .registerValue('c', 3)
        .registerValue('d', 4)
        .registerValue('e', 5)
        .registerValue('f', 6)
        .registerValue('g', 7)
        .registerClass('seven', Seven, ['a', 'b', 'c', 'd', 'e', 'f', 'g'])

      const inst = c.get('seven')
      expect([inst.a, inst.b, inst.c, inst.d, inst.e, inst.f, inst.g]).toEqual([1, 2, 3, 4, 5, 6, 7])
    })

    it('len === 8: tail branch with higher arity using Reflect.construct', () => {
      class Eight {
        constructor(
          public a: number,
          public b: number,
          public c: number,
          public d: number,
          public e: number,
          public f: number,
          public g: number,
          public h: number
        ) {}
      }
      const c = new Container()
        .registerValue('a', 1)
        .registerValue('b', 2)
        .registerValue('c', 3)
        .registerValue('d', 4)
        .registerValue('e', 5)
        .registerValue('f', 6)
        .registerValue('g', 7)
        .registerValue('h', 8)
        .registerClass('eight', Eight, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'])

      const inst = c.get('eight')
      expect([inst.a, inst.b, inst.c, inst.d, inst.e, inst.f, inst.g, inst.h]).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    })
  })

  describe('registerFactory', () => {
    it('factory receives the container and its result is reachable via get', () => {
      const c = new Container().registerFactory('config', () => ({port: 3000}))

      expect(c.get('config')).toEqual({port: 3000})
    })

    it('factory sees previously registered dependencies', () => {
      const c = new Container()
        .registerValue('base', 21)
        .registerFactory('doubled', (ctx) => ctx.get('base') * 2)

      expect(c.get('doubled')).toBe(42)
    })

    it('dispatches all factory-first overload families', () => {
      let transientCalls = 0
      const c = new Container()
        .registerValue('dep', 2)
        .registerFactory('default', () => 1)
        .registerFactory('transient', () => ++transientCalls, 'transient')
        .registerFactory('lazy', () => 3, 'singleton', 'lazyCompanion')
        .registerFactory('depsDefault', (r) => r.get('dep') * 2, ['dep'])
        .registerFactory(
          'depsTransient',
          (r) => r.get('dep') * 3,
          ['dep'],
          'transient'
        )
        .registerFactory(
          'depsLazy',
          (r) => r.get('dep') * 4,
          ['dep'],
          'singleton',
          'depsLazyCompanion'
        )

      expect(c.get('default')).toBe(1)
      expect(c.get('transient')).toBe(1)
      expect(c.get('transient')).toBe(2)
      expect(c.get('lazyCompanion').get()).toBe(3)
      expect(c.get('depsDefault')).toBe(4)
      expect(c.get('depsTransient')).toBe(6)
      expect(c.get('depsLazyCompanion').get()).toBe(8)
    })
  })

  describe('registerValue', () => {
    it('returns the same value by reference', () => {
      const cfg = new AppConfig(9000)
      const c = new Container().registerValue('config', cfg)

      expect(c.get('config')).toBe(cfg)
    })

    it('value is reachable immediately through the cache (fast path)', () => {
      const value = {marker: Symbol('v')}
      const c = new Container().registerValue('v', value)

      expect(c.get('v')).toBe(value)
    })
  })

  describe('unknown keys', () => {
    it('get() throws "Key ... not found"', () => {
      const c = new Container().registerValue('known', 'x')
      // @ts-expect-error — trying to resolve an unregistered key
      expect(() => c.get('unknown')).toThrow(/Key "unknown" not found/)
    })

    it('missing key inside a live scope chain — still "Key not found", not a disposed message', () => {
      /*
       * The error path walks every ancestor checking _disposed. With a fully live chain
       * it must complete the walk and fall through to the regular "Key not found" throw
       */
      const root = new Container().registerValue('known', 1)
      const child = root.createScope()

      // @ts-expect-error — missing key from a child of a live root
      expect(() => child.get('unknown')).toThrow(/Key "unknown" not found/)
    })
  })

  describe('symbol keys', () => {
    it('registerValue with a local Symbol() — resolve via get()', () => {
      const KEY = Symbol('config')
      const c = new Container().registerValue(KEY, {port: 3000})
      expect(c.get(KEY)).toEqual({port: 3000})
    })

    it('registerClass with a symbol key — deps mixing string + symbol', () => {
      const LOG = Symbol('logger')
      const c = new Container()
        .registerClass(LOG, ConsoleLogger, [])
        .registerClass('service', Service, [LOG])
      expect(c.get('service').logger).toBe(c.get(LOG))
    })

    it('registerFactory with a symbol key reads another symbol-keyed dep', () => {
      const N = Symbol('n')
      const D = Symbol('doubled')
      const c = new Container()
        .registerValue(N, 21)
        .registerFactory(D, (ctx) => ctx.get(N) * 2)
      expect(c.get(D)).toBe(42)
    })

    it('Symbol.for shares identity across registration sites', () => {
      const c = new Container().registerValue(Symbol.for('shared'), 'a')
      expect(c.get(Symbol.for('shared'))).toBe('a')
    })

    it('local Symbol() is unique — re-creating yields a different key', () => {
      const a = Symbol('x')
      const b = Symbol('x')
      const c = new Container().registerValue(a, 1)
      expect(c.get(a)).toBe(1)
      expect(() => Reflect.apply(c.get, c, [b])).toThrow(
        runtime === 'development' ? 'Key Symbol(x)#1 not found' : 'Key "Symbol(x)" not found'
      )
    })

    it('error message formats a missing symbol as Symbol(desc)', () => {
      const SYM = Symbol('missing')
      const c = new Container()
      expect(() => Reflect.apply(c.get, c, [SYM])).toThrow(
        runtime === 'development' ? 'Key Symbol(missing)#1 not found' : 'Key "Symbol(missing)" not found'
      )
    })

    it('lazyKey accepts a symbol — companion is registered under that key', () => {
      const SVC = Symbol('svc')
      const SVC_LAZY = Symbol('svcLazy')
      class Svc {}
      const c = new Container().registerClass(SVC, Svc, [], 'singleton', SVC_LAZY)
      const wrapper = c.get(SVC_LAZY)
      expect(wrapper.get()).toBe(c.get(SVC))
    })

    it('lazyKey accepts a string companion for a symbol-keyed service (mixed)', () => {
      const SVC = Symbol('svc')
      class Svc {}
      const c = new Container().registerClass(SVC, Svc, [], 'singleton', 'svcLazy')
      expect(c.get('svcLazy').get()).toBe(c.get(SVC))
    })
  })
})

describe('development registration and lookup diagnostics', () => {
  describe('cycle detection', () => {
    it('A→B→C→A: throws with the chain in the message', () => {
      class A {
        constructor(public b: B) {}
      }
      class B {
        constructor(public c: C) {}
      }
      class C {
        constructor(public a: A) {}
      }

      /*
       * Registering recursive classes in fluent style is impossible without casts
       * because 'b' is needed by 'a' but registered later. We use a pre-declared
       * type via Container<{}> + an explicit cast to Container with a known shape —
       * we are testing the runtime cycle-detection behavior specifically
       */
      const c = new Container() as Container<{a: A; b: B; cc: C}>
      c.registerClass('a' as never, A, ['b' as never])
      c.registerClass('b' as never, B, ['cc' as never])
      c.registerClass('cc' as never, C, ['a' as never])

      expect(() => c.get('a')).toThrow(/Circular dependency detected: "a" -> "b" -> "cc" -> "a"/)
    })

    it('self-recursion A→A is also caught', () => {
      class A {
        constructor(_a: A) {}
      }
      const c = new Container() as Container<{a: A}>
      c.registerClass('a' as never, A, ['a' as never])

      expect(() => c.get('a')).toThrow(/Circular dependency detected: "a" -> "a"/)
    })

    it('the message contains a hint about Lazy', () => {
      class A {
        constructor(_a: A) {}
      }
      const c = new Container() as Container<{a: A}>
      c.registerClass('a' as never, A, ['a' as never])

      expect(() => c.get('a')).toThrow(/Lazy<T>/)
    })

    it('after a cycle exception the container stays valid (finally clears `resolving`)', () => {
      class A {
        constructor(_a: A) {}
      }
      const c = new Container().registerValue('other', {ok: true}) as unknown as Container<{
        a: A
        other: {ok: true}
      }>
      c.registerClass('a' as never, A, ['a' as never])

      expect(() => c.get('a')).toThrow()
      // second resolve should still surface same error (not "already resolving")
      expect(() => c.get('a')).toThrow(/Circular/)
      // pulling a broken key does not corrupt other keys
      expect(c.get('other').ok).toBe(true)
    })
  })

  describe('symbol keys', () => {
    it('cycle detection: chain renders symbol keys', () => {
      const A = Symbol('A')
      const B = Symbol('B')
      class CA { constructor(_b: unknown) {} }
      class CB { constructor(_a: unknown) {} }
      const c = new Container() as Container<Record<symbol, unknown>>
      c.registerClass(A as never, CA, [B as never])
      c.registerClass(B as never, CB, [A as never])
      expect(() => c.get(A)).toThrow(/Symbol\(A\)#1 -> Symbol\(B\)#1 -> Symbol\(A\)#1/)
    })

    it('lifetime guard formats symbol parent and child', () => {
      const SCOPED = Symbol('scoped')
      const SINGLE = Symbol('singleton')
      class Dep {}
      class Svc { constructor(_d: Dep) {} }
      const c = new Container()
        .registerClass(SCOPED, Dep, [], 'scoped')
        .createScope()
        .registerClass(SINGLE, Svc, [SCOPED] as never, 'singleton')
      expect(() => c.get(SINGLE)).toThrow(
        /Singleton Symbol\(singleton\)#1 cannot depend on scoped Symbol\(scoped\)#1/
      )
    })

    it('root scoped guard formats symbol keys', () => {
      const SCOPED = Symbol('scoped')
      const root = new Container().registerClass(SCOPED, ConsoleLogger, [], 'scoped')

      expect(() => root.get(SCOPED)).toThrow(
        /Scoped Symbol\(scoped\)#1 cannot be resolved from the root container/
      )
    })
  })
})

describe('production registration and lookup internals', () => {
  const Container = Production

  describe('registerValue', () => {
  it('returns an undefined cache hit with one lookup and no registration read', () => {
    const c = new Container().registerValue('explicit', undefined)
    const {cache, regs} = c as unknown as {cache: Map<string, unknown>; regs: Map<string, unknown>}
      expect(cache.get('explicit')).not.toBeUndefined()
      const cacheGet = vi.spyOn(cache, 'get')
    const registrationGet = vi.spyOn(regs, 'get')

      try {
        expect(c.get('explicit')).toBeUndefined()
        expect(cacheGet).toHaveBeenCalledTimes(1)
      expect(registrationGet).not.toHaveBeenCalled()
      } finally {
        cacheGet.mockRestore()
      registrationGet.mockRestore()
      }
    })
  })
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Phase 2 — Lifetimes & Scopes
 * ────────────────────────────────────────────────────────────────────────────
 */

describe.each(runtimes)('%s lifetimes and lazy services', (_runtime, Container) => {
  describe('singleton (default)', () => {
    it('multiple get() return the same instance', () => {
      const c = new Container().registerClass('logger', ConsoleLogger, [])

      expect(c.get('logger')).toBe(c.get('logger'))
    })

    it('singleton also works with registerFactory', () => {
      let calls = 0
      const c = new Container().registerFactory('obj', () => ({n: ++calls}), 'singleton')

      expect(c.get('obj')).toBe(c.get('obj'))
      expect(calls).toBe(1)
    })
  })

  describe('transient', () => {
    it('multiple get() return new instances', () => {
      const c = new Container().registerClass('logger', ConsoleLogger, [], 'transient')

      const a = c.get('logger')
      const b = c.get('logger')

      expect(a).not.toBe(b)
      expect(a).toBeInstanceOf(ConsoleLogger)
      expect(b).toBeInstanceOf(ConsoleLogger)
    })

    it('transient — every factory is called fresh', () => {
      let calls = 0
      const c = new Container().registerFactory('obj', () => ({n: ++calls}), 'transient')

      c.get('obj')
      c.get('obj')
      c.get('obj')

      expect(calls).toBe(3)
    })
  })

  describe('scoped', () => {
    it('within one scope — one instance', () => {
      const c = new Container().registerClass('logger', ConsoleLogger, [], 'scoped')

      const scope = c.createScope()

      expect(scope.get('logger')).toBe(scope.get('logger'))
    })

    it('different scopes — different instances', () => {
      const c = new Container().registerClass('logger', ConsoleLogger, [], 'scoped')

      const s1 = c.createScope()
      const s2 = c.createScope()

      expect(s1.get('logger')).not.toBe(s2.get('logger'))
    })
  })

  describe('scope hierarchy', () => {
    it('a dependency not found locally is resolved from the parent', () => {
      const root = new Container().registerClass('logger', ConsoleLogger, [])

      const child = root.createScope()

      // child has no local registration — walk-up finds it on root
      expect(child.get('logger')).toBe(root.get('logger'))
    })

    it('singleton requested from a child is instantiated on the owner (root)', () => {
      const root = new Container()
        .registerClass('logger', ConsoleLogger, [])
        .registerClass('service', Service, ['logger'])

      const child = root.createScope()

      // The instance must be shared: same between root and child
      expect(child.get('service')).toBe(root.get('service'))
      // The logger is shared too (resolved in the owner = root context)
      expect(child.get('service').logger).toBe(root.get('logger'))
    })

    it('child-owned singleton lives on the child, not on root', () => {
      const root = new Container()
      const child = root.createScope().registerClass('childOnly', ConsoleLogger, [], 'singleton')

      const inst = child.get('childOnly')
      expect(inst).toBeInstanceOf(ConsoleLogger)
      // root does not see the child-only registration
      // @ts-expect-error — childOnly is not in root's type
      expect(() => root.get('childOnly')).toThrow(/Key "childOnly" not found/)
    })

    it('scoped on root: every child scope has its own instance', () => {
      const root = new Container().registerClass('logger', ConsoleLogger, [], 'scoped')

      const s1 = root.createScope()
      const s2 = root.createScope()

      expect(s1.get('logger')).not.toBe(s2.get('logger'))
    })

    it('walk-up: key resolves across a 3-level parent chain', () => {
      /*
       * Isolated test for the full chain walk in get(): registration on root,
       * access from l3 (3 levels of parent links)
       */
      const root = new Container().registerValue('depth', 0)
      const l1 = root.createScope()
      const l2 = l1.createScope()
      const l3 = l2.createScope()

      // .get() walks up 3 levels and finds the registration on root
      expect(l3.get('depth')).toBe(0)
      // Any intermediate level returns the same value
      expect(l1.get('depth')).toBe(0)
      expect(l2.get('depth')).toBe(0)
    })
  })

  describe('scoped dependencies', () => {
    it('scoped → scoped: OK (both short-lived within one scope)', () => {
      const c = new Container()
        .registerClass('a', ConsoleLogger, [], 'scoped')
        .registerClass('b', Service, ['a'], 'scoped')

      const scope = c.createScope()
      expect(() => scope.get('b')).not.toThrow()
    })

    it('keeps the transient dependency captured by a cached scoped consumer', () => {
      const c = new Container()
        .registerClass('a', ConsoleLogger, [], 'transient')
        .registerClass('b', Service, ['a'], 'scoped')

      const first = c.createScope()
      const second = c.createScope()
      const consumer = first.get('b')
      expect(first.get('b').logger).toBe(consumer.logger)
      expect(first.get('a')).not.toBe(consumer.logger)
      expect(second.get('b').logger).not.toBe(consumer.logger)
    })
  })

  describe('Lazy injection', () => {
    it('lazy wrapper does not instantiate the target before the first .get()', () => {
      let created = 0
      class DbClass extends TrackableAsync {
        constructor() {
          super()
          created++
        }
      }
      const c = new Container().registerClass('db', DbClass, [], 'singleton', 'dbLazy')

      const wrapper = c.get('dbLazy')
      expect(created).toBe(0) // wrapper acquired, but the instance has not been created
      expect(wrapper).toHaveProperty('get')

      const real = wrapper.get()
      expect(created).toBe(1)
      expect(real).toBeInstanceOf(DbClass)
    })

    it('lazy.get() is idempotent: the same singleton', () => {
      const c = new Container().registerClass('db', TrackableAsync, [], 'singleton', 'dbLazy')

      const wrapper = c.get('dbLazy')
      expect(wrapper.get()).toBe(wrapper.get())
      expect(wrapper.get()).toBe(c.get('db'))
    })

    it('registerFactory lazy wrapper defers and caches a singleton target', () => {
      let created = 0
      const c = new Container().registerFactory(
        'db',
        () => ({id: ++created}),
        'singleton',
        'dbLazy'
      )

      const wrapper = c.get('dbLazy')
      expect(created).toBe(0)
      expect(wrapper.get()).toBe(wrapper.get())
      expect(wrapper.get()).toBe(c.get('db'))
      expect(created).toBe(1)
    })

    it('registerFactory lazy wrapper captures the scope where it is resolved', () => {
      let created = 0
      const root = new Container().registerFactory(
        'svc',
        () => ({id: ++created}),
        'scoped',
        'svcLazy'
      )
      const a = root.createScope()
      const b = root.createScope()

      const lazyFromA = a.get('svcLazy')
      const lazyFromB = b.get('svcLazy')

      expect(lazyFromA.get()).toBe(a.get('svc'))
      expect(lazyFromB.get()).toBe(b.get('svc'))
      expect(lazyFromA.get()).not.toBe(lazyFromB.get())
    })

    it('Lazy<singleton> companion legalizes deferred singleton↔singleton injection', () => {
      class Holder {
        constructor(public readonly cfgLazy: { readonly get: () => ConsoleLogger }) {}
      }
      const c = new Container()
        .registerClass('cfg', ConsoleLogger, [], 'singleton', 'cfgLazy')
        .registerClass('holder', Holder, ['cfgLazy'], 'singleton')

      const holder = c.get('holder')

      // The wrapper resolves to the singleton instance, and the resolution is idempotent
      expect(holder.cfgLazy.get()).toBe(c.get('cfg'))
      expect(holder.cfgLazy.get()).toBe(holder.cfgLazy.get())
    })

    // ────────── Captured scope: the key invariant ─────────
    it('Lazy obtained in scopeA resolves the target through scopeA — even if .get() is called later', () => {
      const root = new Container().registerClass('svc', ConsoleLogger, [], 'scoped', 'svcLazy')

      const a = root.createScope()
      const b = root.createScope()

      const lazyFromA = a.get('svcLazy')
      const lazyFromB = b.get('svcLazy')

      const instA = lazyFromA.get()
      const instB = lazyFromB.get()

      // 1. Each wrapper resolves through its OWN scope → different instances
      expect(instA).not.toBe(instB)

      // 2. lazyFromA.get() returns the same instance as a.get('svc')
      expect(instA).toBe(a.get('svc'))

      // 3. lazyFromA.get() does NOT match b.get('svc') — captured scope, not dynamic
      expect(instA).not.toBe(b.get('svc'))

      // 4. repeated .get() is idempotent within a single scope
      expect(lazyFromA.get()).toBe(instA)
    })
  })
})

describe('development lifetimes and lazy services diagnostics', () => {
  describe('scoped', () => {
    it('root rejects scoped resolution', () => {
      const root = new Container().registerClass('logger', ConsoleLogger, [], 'scoped')

      expect(() => root.get('logger')).toThrow(
        'Scoped "logger" cannot be resolved from the root container. Use createScope().'
      )
    })
  })

  describe('lifetime leak guard', () => {
    it('singleton → scoped: throws', () => {
      const c = new Container()
        .registerClass('scoped', ConsoleLogger, [], 'scoped')
        .createScope()
        .registerClass('singleton', Service, ['scoped'] as never, 'singleton')

      expect(() => c.get('singleton')).toThrow(
        /Singleton "singleton" cannot depend on scoped "scoped"/
      )
    })

    it('singleton → transient: throws', () => {
      const c = new Container()
        .registerClass('transient', ConsoleLogger, [], 'transient')
        .registerClass('singleton', Service, ['transient'], 'singleton')

      expect(() => c.get('singleton')).toThrow(
        /Singleton "singleton" cannot depend on transient "transient"/
      )
    })

    it('clears the active resolution after a lifetime error', () => {
      const base = new Container().registerClass('scoped', ConsoleLogger, [], 'scoped')
      const scope = base.createScope()
      const c = base.registerFactory('singleton', () => scope.get('scoped'))

      expect(() => c.get('singleton')).toThrow(/LIFETIME_VIOLATION/)
      expect(scope.get('scoped')).toBeInstanceOf(ConsoleLogger)
    })
  })

  describe('Lazy injection', () => {
    it('registerFactory Lazy<scoped> preserves the runtime lifetime guard', () => {
      const c = new Container()
        .registerFactory('request', () => ({}), 'scoped', 'requestLazy')
        .registerFactory(
          'holder',
          (inner) => inner.get('requestLazy' as never),
          'singleton'
        )

      expect(() => c.get('holder')).toThrow(
        /Singleton "holder" cannot depend on lazy companion "requestLazy" for scoped /
      )
    })

    it('Lazy<scoped|transient> companion does NOT legalize injection into a singleton (v4)', () => {
      class Holder {
        constructor(public readonly leakyLazy: { readonly get: () => ConsoleLogger }) {}
      }
      /*
       * The `as never` bypass mimics an `as`-cast escape past the AllowedDeps
       * compile-time filter; the runtime guard still catches the leak
       */
      const c = new Container()
        .registerClass('leaky', ConsoleLogger, [], 'scoped', 'leakyLazy')
        .registerClass('holder', Holder, ['leakyLazy' as never], 'singleton')

      expect(() => c.get('holder')).toThrow(
        /Singleton "holder" cannot depend on lazy companion "leakyLazy" for scoped /
      )
    })

    it('Lazy.get() after dispose of the captured scope → throws "Container is disposed"', async () => {
      const root = new Container().registerClass('svc', ConsoleLogger, [], 'scoped', 'svcLazy')

      const scope = root.createScope()
      const wrapper = scope.get('svcLazy')
      await scope.dispose()

      expect(() => wrapper.get()).toThrow(/Container is disposed/)
    })
  })
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Sanity: T accumulation while chaining + auto-Lazy
 * ────────────────────────────────────────────────────────────────────────────
 */
describe.each(runtimes)('%s fluent shape', (_runtime, Container) => {
  it('registerClass + registerFactory + registerValue in a chain — compiles and resolves', () => {
    const c = new Container()
      .registerClass('logger', ConsoleLogger, [])
      .registerFactory('config', () => new AppConfig(8080))
      .registerClass('db', TrackableAsync, [], 'singleton', 'dbLazy')
      .registerClass('service', Service, ['logger'])

    expect(c.get('logger')).toBeInstanceOf(ConsoleLogger)
    expect(c.get('config').port).toBe(8080)
    expect(c.get('db')).toBeInstanceOf(TrackableAsync)
    expect(c.get('service').run()).toBe('ok')
    // auto-Lazy: dbLazy is inferred automatically without explicit declaration
    expect(c.get('dbLazy').get()).toBe(c.get('db'))
  })
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * .use() — runtime test (the type contract is already checked in container.test-d.ts).
 * Covers Container.use(): runtime delegation to a module function and T accumulation.
 * ────────────────────────────────────────────────────────────────────────────
 */
describe.each(runtimes)('%s modules', (_runtime, Container) => {
  it('keeps captured module and factory readers restricted', async () => {
    type Requirements = {user: Spec<{name: string}>}
    let captured: ModuleContainer<Requirements> | undefined
    const module = (c: ModuleContainer<Requirements>) => {
      captured = c
      return c.use(inner => {
        expect(inner).toBe(c)
        return inner.declareScopeInputs<{request: number}>()
          .registerClass('object', Object, [])
          .registerAsyncFactory('async', () => true, [])
          .registerFactory('reader', (r) => r)
          .registerFactory('selectedReader', (r) => r, ['user'])
      })
    }
    const app = new Container()
      .registerFactory('user', () => ({name: 'real', id: 1}))
      .use(module)

    expect(captured).not.toBeInstanceOf(Container)
    expect(captured).not.toHaveProperty('override')
    expect(app.get('user').id).toBe(1)
    const reader = app.get('reader')
    const selectedReader = app.get('selectedReader')
    const direct = app.registerFactory('directReader', (r) => r, ['user'])
    expect(reader).not.toBeInstanceOf(Container)
    expect(reader).not.toHaveProperty('override')
    expect(reader).not.toHaveProperty('registerFactory')
    expect(await reader.getAsync('user')).toEqual({name: 'real', id: 1})
    expect(selectedReader).not.toBeInstanceOf(Container)
    expect(selectedReader).not.toHaveProperty('getAsync')
    expect(selectedReader.get('user').name).toBe('real')
    expect(direct.get('directReader')).not.toBe(selectedReader)
    expect(await app.getAsync('async')).toBe(true)
  })

  it('inline function receives the container and returns an extended one', () => {
    const c = new Container()
      .registerValue('base', 21)
      .use((inner) => inner.registerFactory('doubled', (ctx) => ctx.get('base') * 2))

    expect(c.get('base')).toBe(21)
    expect(c.get('doubled')).toBe(42)
  })

  it('use can read config and decide what to register (branching)', () => {
    type Mode = 'A' | 'B'
    const env: Mode = 'A'
    const c = new Container()
      .registerValue('mode', env)
      .use((inner) =>
        inner.get('mode') === 'A'
          ? inner.registerValue('out', 'alpha' as const)
          : inner.registerValue('out', 'beta' as const)
      )

    expect(c.get('out')).toBe('alpha')
  })
})

describe('development modules diagnostics', () => {
  it('rejects replacement through narrower module requirements', () => {
    type Requirements = {user: Spec<{name: string}>}
    const app = new Container().registerFactory('user', () => ({name: 'real', id: 1}))

    const mockModule: Module<Requirements, {}> = (c) => {
      const writable = c as unknown as Container<Requirements>
      writable.override('user', {name: 'mock'})
      return c
    }
    expect(() => app.use(mockModule)).toThrow(TypeError)
    expect(() => app.use(c => {
      c.use(inner => inner)
      app.override('user', {name: 'mock', id: 2})
      return c
    })).toThrow(/outside modules/)

    const configured = app.use((c: ModuleContainer<Requirements>) =>
      c.registerFactory('greeting', r => `Hi ${r.get('user').name}`))
    configured.override('user', {name: 'mock', id: 3})
    expect(configured.get('greeting')).toBe('Hi mock')
    expect(configured.get('user').id).toBe(3)
  })

  it('rejects input provision through narrower module requirements', () => {
    type Requirements = ScopeInputMap<{user: {name: string}}>
    const module: Module<Requirements, {}> = (c) => {
      (c as unknown as Container<Requirements>).createScope({user: {name: 'mock'}})
      return c
    }
    const app = new Container().declareScopeInputs<{user: {name: string; id: number}}>()

    expect(() => app.use(module)).toThrow(TypeError)
    expect(() => app.use(c => {
      app.createScope({user: {name: 'real', id: 2}})
      return c
    })).toThrow(/outside modules/)
    expect(app.createScope({user: {name: 'mock', id: 3}}).get('user').id).toBe(3)
  })

  it('guards writes to concrete nested scopes captured by a module', () => {
    const app = new Container().registerFactory('user', () => ({name: 'real', id: 1}), 'scoped')

    expect(() => app.use(c => {
      app.createScope().createScope().override('user', {name: 'mock', id: 2})
      return c
    })).toThrow(/outside modules/)
    expect(app.createScope().get('user').id).toBe(1)
  })

  it('rejects a different container and preserves ownership', () => {
    type Requirements = {base: Spec<number>}
    const original = new Container().registerFactory('base', () => 1)
    const other = new Container().registerFactory('base', () => 2).registerValue('added', true)
    type Updated = ModuleContainer<Requirements & {added: Spec<true>}>
    const updated: Updated[] = []

    expect(() => original.use((c: ModuleContainer<Requirements>) => {
      updated.push(c.registerValue('added', true))
      return other as unknown as Updated
    })).toThrow('Module must return the same container')

    expect(updated[0]).not.toBeInstanceOf(Container)
    expect(updated[0]?.get('added')).toBe(true)
    expect(original.has('added')).toBe(true)
    expect(other.disposed).toBe(false)
    expect(other.get('base')).toBe(2)
  })

  it('rejects duplicate registrations through a captured module view', () => {
    let replace = () => {}
    let addWithCompanion = () => {}
    const capture: Module<{}, {}> = (c) => {
      replace = () => { c.registerValue('hidden', 'mock') }
      addWithCompanion = () => { c.registerFactory('fresh', () => 'mock', 'singleton', 'hidden') }
      return c
    }
    const app = new Container().registerValue('hidden', 42).use(capture)

    expect(replace).toThrow(/Key "hidden" is already registered/)
    expect(addWithCompanion).toThrow(/Key "hidden" is already registered/)
    expect(app.has('fresh')).toBe(false)
    expect(app.get('hidden')).toBe(42)
  })
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Regression suite for parent-chain lookup and helper-based singleton
 * resolution. Each test guards an invariant that could quietly break under
 * future refactors.
 * ────────────────────────────────────────────────────────────────────────────
 */

describe.each(runtimes)('%s scope lookup and caches', (_runtime, Container) => {
  describe('owned-on-owner invariant', () => {
    it('singleton resolved from a child is disposed by the owner, not by the child', async () => {
      const root = new Container().registerClass('db', TrackableAsync, [])
      const child = root.createScope()

      const inst = child.get('db')
      expect(inst.asyncDisposeCalls).toBe(0)

      await child.dispose()
      // child does not own the singleton — it lives on root
      expect(inst.asyncDisposeCalls).toBe(0)

      await root.dispose()
      expect(inst.asyncDisposeCalls).toBe(1)
    })
  })

  describe('scoped lifetime under shared parent registration', () => {
    it('two child scopes get distinct instances of a parent-registered scoped service', () => {
      class Box { public value = 0 }
      const root = new Container().registerClass('box', Box, [], 'scoped')

      const a = root.createScope()
      const b = root.createScope()

      const ax = a.get('box')
      const ay = a.get('box')
      const bx = b.get('box')

      expect(ax).toBe(ay)         // stable within one scope
      expect(ax).not.toBe(bx)     // distinct across sibling scopes
    })
  })

  describe('strict parent lookup observes tree mutations', () => {
    it('allows parents and siblings to add free keys after scopes exist', () => {
      const root = new Container().registerValue('n', 1 as number)
      const first = root.createScope().registerValue('local', 'first')
      const second = root.createScope().registerValue('local', 'second')
      root.registerValue('late', 'visible')

      expect(first.get('n')).toBe(1)
      expect(first.has('late')).toBe(true)
      expect(second.has('late')).toBe(true)
      expect(first.get('local')).toBe('first')
      expect(second.get('local')).toBe('second')
    })

    it('resolves through an owner below an ancestor with an empty registry', () => {
      const root = new Container()
      const owner = root.createScope().registerFactory('status', () => 'ready', 'transient')
      const child = owner.createScope().registerValue('local', 'child')

      expect(child.createScope().get('status')).toBe('ready')
    })

    it('registering an unrelated key on the owner does not affect other keys', () => {
      const root = new Container().registerValue('a', 'A')
      const child = root.createScope()

      expect(child.get('a')).toBe('A')

      ;(root as unknown as { registerValue: (k: string, v: unknown) => unknown })
        .registerValue('b', 'B')

      expect(child.get('a')).toBe('A')
      expect((child as unknown as { get: (k: string) => string }).get('b')).toBe('B')
    })
  })

  describe('local fast-path does not skip walk-up for missing local keys', () => {
    it('child without a local registration resolves correctly through the parent', () => {
      const root = new Container().registerValue('shared', 'from-root')
      const child = root.createScope()

      expect(child.get('shared')).toBe('from-root')
      // Repeat to exercise another parent walk
      expect(child.get('shared')).toBe('from-root')
    })
  })

  describe('local registrations after parent resolves', () => {
    it('registerClass on a scope remains visible after a parent resolve', () => {
      const root = new Container().registerValue('x', 'parent')
      const child = root.createScope()

      expect(child.get('x')).toBe('parent')

      class Local { public hello = 'world' }
      ;(child as unknown as { registerClass: (k: string, c: typeof Local, d: readonly never[]) => unknown })
        .registerClass('local', Local, [])

      expect((child as unknown as { get: (k: string) => Local }).get('local').hello).toBe('world')
    })

    it('registerFactory on a scope remains visible after a parent resolve', () => {
      const root = new Container().registerValue('x', 'parent')
      const child = root.createScope()

      expect(child.get('x')).toBe('parent')

      ;(child as unknown as { registerFactory: (k: string, f: () => unknown) => unknown })
        .registerFactory('built', () => 'fresh')

      expect((child as unknown as { get: (k: string) => string }).get('built')).toBe('fresh')
    })
  })

  describe('delegated resolve of explicit undefined and disposed owners', () => {
    it('singleton owned by parent stored as explicit undefined resolves through the owner marker', () => {
      const root = new Container().registerValue('maybe', undefined)
      const child = root.createScope()

      expect(child.get('maybe')).toBeUndefined()
      expect(child.get('maybe')).toBeUndefined()
    })
  })

  describe('explicit undefined from factory', () => {
    it('caches UNDEFINED_MARKER when a factory returns undefined', () => {
      let calls = 0
      const c = new Container().registerFactory('nil', () => {
        calls++
        return undefined
      })

      // First call executes the factory and hits the `instance === undefined` branch
      expect(c.get('nil')).toBeUndefined()
      // Second call reads from cache, proving it was cached properly
      expect(c.get('nil')).toBeUndefined()

      expect(calls).toBe(1)
    })
  })
})

describe('development scope lookup and caches diagnostics', () => {
  describe('singleton dependencies resolve through the owner scope', () => {
    it('child override of a key does NOT leak into a singleton owned by the parent', () => {
      class Holder {
        constructor(public readonly cfg: AppConfig) {}
      }
      const root = new Container()
        .registerValue('cfg', new AppConfig(8000))
        .registerClass('holder', Holder, ['cfg'])

      const child = root.createScope()
      expect(() => Reflect.apply(child.registerValue, child, ['cfg', new AppConfig(9999)]))
        .toThrow(/already registered/)
      expect(child.get('holder').cfg.port).toBe(8000)
    })
  })

  describe('strict parent lookup observes tree mutations', () => {
    it('rejects a late parent collision before changing any branch', () => {
      const root = new Container().registerFactory('status', () => 'ready', 'scoped')
      const child = root.createScope().registerValue('n', 'child')
      expect(child.get('status')).toBe('ready')

      expect(() => root.registerValue('n', 1))
        .toThrow(/descendant registration or scope input/)
      expect(child.get('n')).toBe('child')
      expect(child.createScope().get('status')).toBe('ready')
      expect(root.createScope().get('status')).toBe('ready')
    })

    it('preserves explicit scoped overrides through inherited resolution', () => {
      const root = new Container()
        .registerFactory('n', () => 1 as number, 'scoped')
        .registerFactory('sum', (c) => c.get('n') + 1, 'scoped')

      expect(root.createScope().override('n', 10).createScope().get('sum')).toBe(11)
    })

    it('rejects a late ancestor registration over an explicitly undefined input', () => {
      const token = Symbol('input')
      const root = new Container()
      const child = root.declareScopeInputs<{[token]: undefined}>().createScope({[token]: undefined})
      expect(() => root.registerValue(token, 1)).toThrow(/descendant registration or scope input/)
      expect(child.get(token)).toBeUndefined()
    })

    it('disposing an intermediate ancestor prevents lookup through it', async () => {
      const root = new Container().registerValue('a', 'root')
      const middle = root.createScope()
      const leaf = middle.createScope()

      expect(leaf.get('a')).toBe('root')

      await middle.dispose()

      expect(() => leaf.get('a')).toThrowError(/Ancestor container is disposed/)
    })

    it('rejects child registration after an inherited value is resolved', () => {
      const root = new Container().registerValue('a', 'parent')
      const child = root.createScope()

      expect(child.get('a')).toBe('parent')

      expect(() => Reflect.apply(child.registerValue, child, ['a', 'child']))
        .toThrow(/already registered/)

      expect(child.get('a')).toBe('parent')
    })
  })

  describe('cycle detection after prior resolves', () => {
    it('a successful resolve does not let a later cycle escape the detector', () => {
      const c = new Container()
        .registerValue('safe', 42)
        .registerFactory('a', (ctx) => ctx.get('b' as never))
        .registerFactory('b', (ctx) => ctx.get('a' as never))

      expect(c.get('safe')).toBe(42)

      expect(() => c.get('a' as never)).toThrowError(/Circular dependency/)

      // After the throw, the container is still healthy
      expect(c.get('safe')).toBe(42)
    })

    it('detects a cycle between transient services', () => {
      const c = new Container()
        .registerFactory('x', (ctx) => ctx.get('y' as never), 'transient')
        .registerFactory('y', (ctx) => ctx.get('x' as never), 'transient')

      expect(() => c.get('x' as never)).toThrowError(/Circular dependency/)
    })
  })

  describe('root scoped guard remains active across repeated cold resolves', () => {
    it('delegated singleton cannot resolve a scoped dependency from root', () => {
      class Bad {
        constructor(public readonly s: { value: number }) {}
      }
      const root = new Container()
        .registerFactory('shortLived', () => ({value: 1}), 'scoped')
        .registerClass('bad', Bad, ['shortLived'])

      const a = root.createScope()
      const b = root.createScope()

      expect(() => a.get('bad')).toThrowError(
        'Scoped "shortLived" cannot be resolved from the root container. A cached singleton is resolving its dependencies from the root.'
      )
      expect(() => b.get('bad')).toThrowError(
        'Scoped "shortLived" cannot be resolved from the root container. A cached singleton is resolving its dependencies from the root.'
      )
    })
  })

  describe('delegated resolve of explicit undefined and disposed owners', () => {
    it('singleton resolved from child after the owner is disposed reports the disposed ancestor', async () => {
      const root = new Container().registerClass('svc', AppConfig as never, [] as never)
      const child = root.createScope()

      child.get('svc')

      await root.dispose()

      expect(() => child.get('svc')).toThrowError(/Ancestor container is disposed/)
    })
  })
})

describe('production scope lookup and caches internals', () => {
  const Container = Production

  describe('owned array de-duplication', () => {
    it('defers identity de-duplication to teardown', () => {
      let disposeCalls = 0
      const instance = {dispose: () => { disposeCalls++ }}

      const c = new Container()
        .registerFactory('a', () => instance)
        .registerFactory('b', () => instance)

      c.get('a')
      c.get('b')
      expect((c as unknown as {owned: unknown[]}).owned).toHaveLength(2)

      c[Symbol.dispose]()

      expect(disposeCalls).toBe(1)
    })
  })
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Phase 7 — Test Overrides (.override())
 * ────────────────────────────────────────────────────────────────────────────
 */

describe('development test overrides', () => {
  it('replaces a registered class with a mock value before first resolve', () => {
    class MockLogger extends ConsoleLogger {}
    const c = new Container()
      .registerClass('logger', ConsoleLogger, [])
    const mock = new MockLogger()

    c.override('logger', mock)

    expect(c.get('logger')).toBe(mock)
  })

  it('returns `this` for fluent chaining', () => {
    const c = new Container().registerClass('logger', ConsoleLogger, [])
    expect(c.override('logger', new ConsoleLogger())).toBe(c)
  })

  it('override on a child scope does not affect the parent', () => {
    const root = new Container().registerClass('logger', ConsoleLogger, [])
    const child = root.createScope()
    const mock = new ConsoleLogger()

    child.override('logger', mock)

    expect(child.get('logger')).toBe(mock)
    expect(root.get('logger')).not.toBe(mock)
    expect(root.get('logger')).toBeInstanceOf(ConsoleLogger)
  })

  it('parent override propagates to a child via walk-up', () => {
    const root = new Container().registerClass('cfg', AppConfig, [])
    const child = root.createScope()
    const mock = new AppConfig(9999)

    root.override('cfg', mock)

    expect(child.get('cfg')).toBe(mock)
    expect(root.get('cfg')).toBe(mock)
  })

  it('throws if the key has already been resolved', () => {
    const c = new Container().registerClass('db', TrackableAsync, [])

    c.get('db')

    expect(() => c.override('db', new TrackableAsync())).toThrowError(
      /Cannot override "db" because it has already been resolved/
    )
  })

  it('allows overriding a previously resolved transient and affects only later resolves', () => {
    const c = new Container().registerClass('logger', ConsoleLogger, [], 'transient')
    const original = c.get('logger')
    const mock = new ConsoleLogger()

    c.override('logger', mock)

    expect(original).not.toBe(mock)
    expect(c.get('logger')).toBe(mock)
  })

  it('keeps overrides local after direct reads of a delegated singleton and a transient', async () => {
    const root = new Container()
      .registerFactory('service', () => new AppConfig(1))
      .registerFactory('transient', () => new AppConfig(2), 'transient')
      .registerFactory('consumer', c => c.get('transient'), 'scoped')
    const scope = root.createScope()
    const original = scope.get('service')
    const transient = scope.get('transient')
    const replacement = new AppConfig(3)

    scope.override('service', replacement).override('transient', replacement)

    expect(root.get('service')).toBe(original)
    expect(transient).not.toBe(replacement)
    const child = scope.createScope()
    expect(child.get('consumer')).toBe(replacement)
    expect(child.get('service')).toBe(replacement)
    await child.dispose()
    await scope.dispose()
    await root.dispose()
  })

  it('rejects late override after a cached consumer reads a transient dependency', async () => {
    const root = new Container()
      .registerFactory('transient', () => new AppConfig(2), 'transient')
      .registerFactory('consumer', c => c.get('transient'), 'scoped')
    const scope = root.createScope()
    const consumer = scope.get('consumer')
    const replacement = new AppConfig(3)

    expect(() => scope.override('transient', replacement)).toThrow(/transient.*already been resolved/)
    expect(scope.get('consumer')).toBe(consumer)
    const child = scope.createScope()
    expect(child.get('consumer')).not.toBe(replacement)
    await child.dispose()
    await scope.dispose()
    await root.dispose()
  })

  it('throws on a second override (the first override populates the cache)', () => {
    const c = new Container().registerClass('logger', ConsoleLogger, [])

    c.override('logger', new ConsoleLogger())

    expect(() => c.override('logger', new ConsoleLogger())).toThrowError(
      /Cannot override "logger" because it has already been resolved/
    )
  })

  it('throws on a disposed container', async () => {
    const c = new Container().registerClass('logger', ConsoleLogger, [])
    await c.dispose()

    expect(() => c.override('logger', new ConsoleLogger())).toThrowError(
      /Cannot override on a disposed container \(key: "logger"\)/
    )
  })

  it('accepts symbol keys', () => {
    const DB = Symbol('db')
    const c = new Container().registerClass(DB, TrackableAsync, [])
    const mock = new TrackableAsync()

    c.override(DB, mock)

    expect(c.get(DB)).toBe(mock)
  })

  it('override value is externally owned — not disposed by the container', async () => {
    const c = new Container().registerClass('db', TrackableAsync, [])
    const mock = new TrackableAsync()

    c.override('db', mock)
    expect(c.get('db')).toBe(mock)

    await c.dispose()

    expect(mock.asyncDisposeCalls).toBe(0)
  })

  it('child override after a parent resolve takes local precedence', () => {
    const root = new Container().registerClass('logger', ConsoleLogger, [])
    const child = root.createScope()

    expect(child.get('logger')).toBeInstanceOf(ConsoleLogger)

    const mock = new ConsoleLogger()
    child.override('logger', mock)

    expect(child.get('logger')).toBe(mock)
    expect(root.get('logger')).not.toBe(mock)
  })

  it('cannot override a registerValue-seeded key (it is in cache from registration)', () => {
    const c = new Container().registerValue('flag', 'on' as string)

    expect(() => c.override('flag', 'off')).toThrowError(
      /Cannot override "flag" because it has already been resolved/
    )
  })

  it('handles override(key, undefined) via UNDEFINED_MARKER on a non-seeded key', () => {
    const c = new Container().registerFactory<'maybe', string | undefined>(
      'maybe',
      () => 'real'
    )

    c.override('maybe', undefined)

    expect(c.get('maybe')).toBeUndefined()
  })

  /*
   * ────────────────────────────────────────────────────────────────────────
   * v3 — override walk-up + kind preservation
   * ────────────────────────────────────────────────────────────────────────
   */

  it('override preserves kind when the original is local (singleton)', () => {
    const c = new Container().registerClass('logger', ConsoleLogger, [], 'singleton')
    const mock = new ConsoleLogger()
    c.override('logger', mock)

    expect(c.get('logger')).toBe(mock)
    // Local registration: same kind preserved
    const reg = (c as unknown as { regs: Map<string, { kind: string }> }).regs.get('logger')
    expect(reg?.kind).toBe('singleton')
  })

  it('override preserves kind when the original is local (scoped)', () => {
    const c = new Container().createScope().registerClass('reqCtx', ConsoleLogger, [], 'scoped')
    const mock = new ConsoleLogger()
    c.override('reqCtx', mock)

    const reg = (c as unknown as { regs: Map<string, { kind: string }> }).regs.get('reqCtx')
    expect(reg?.kind).toBe('scoped')
  })

  it('override on child reads kind from parent registration via walk-up', () => {
    const root = new Container().registerClass('reqCtx', ConsoleLogger, [], 'scoped')
    const child = root.createScope()
    const sibling = root.createScope()
    const mock = new ConsoleLogger()

    child.override('reqCtx', mock)

    // Override is local on child; sibling still resolves the parent registration
    expect(child.get('reqCtx')).toBe(mock)
    expect(sibling.get('reqCtx')).not.toBe(mock)

    // Child got the kind from parent's registration
    const childReg = (child as unknown as { regs: Map<string, { kind: string }> }).regs.get('reqCtx')
    expect(childReg?.kind).toBe('scoped')
  })

  it('override walks across multiple parent levels (grandparent)', () => {
    const root = new Container().registerClass('shared', ConsoleLogger, [], 'singleton')
    const mid = root.createScope()
    const leaf = mid.createScope()
    const mock = new ConsoleLogger()

    leaf.override('shared', mock)

    expect(leaf.get('shared')).toBe(mock)
    const leafReg = (leaf as unknown as { regs: Map<string, { kind: string }> }).regs.get('shared')
    expect(leafReg?.kind).toBe('singleton')
  })

  it('override throws when key is not registered anywhere in the chain', () => {
    const root = new Container().registerClass('logger', ConsoleLogger, [])
    const child = root.createScope()

    expect(() =>
      // @ts-expect-error — 'missing' is not in T
      child.override('missing', new ConsoleLogger())
    ).toThrowError(/Cannot override "missing": key is not registered/)
  })

  it('scoped override on child preserves scoped semantics — distinct instances per scope', () => {
    const root = new Container().registerClass('reqCtx', ConsoleLogger, [], 'scoped')
    const sibling = root.createScope()
    const child = root.createScope()
    const mock = new ConsoleLogger()

    child.override('reqCtx', mock)

    // child uses the mock
    expect(child.get('reqCtx')).toBe(mock)
    // sibling untouched by child's override and gets a fresh scoped instance from root
    expect(sibling.get('reqCtx')).not.toBe(mock)
    expect(sibling.get('reqCtx')).toBeInstanceOf(ConsoleLogger)
    // sibling is stable within its own scope
    expect(sibling.get('reqCtx')).toBe(sibling.get('reqCtx'))
  })

  it('scoped override remains externally owned when resolved from a descendant', async () => {
    const root = new Container().registerClass('reqCtx', TrackableAsync, [], 'scoped')
    const child = root.createScope()
    const grandchild = child.createScope()
    const mock = new TrackableAsync()

    child.override('reqCtx', mock)

    expect(grandchild.get('reqCtx')).toBe(mock)

    await grandchild.dispose()

    expect(mock.asyncDisposeCalls).toBe(0)
  })

  it('overrides a Lazy<T> companion key — UnwrappedValue types the inner mock', () => {
    class Clock {
      now() { return 0 }
    }
    const builder = new Container()
      .registerClass('clock', Clock, [], 'transient', 'clockLazy')

    /*
     * Container.UnwrappedValue<typeof builder, 'clockLazy'> resolves to Clock,
     * not Lazy<Clock> — the wrapper is added at the call site below
     */
    const clockMock: Container.UnwrappedValue<typeof builder, 'clockLazy'> = {
      now: () => 42
    }

    builder.override('clockLazy', {get: () => clockMock})

    expect(builder.get('clockLazy').get().now()).toBe(42)
  })

  it('override on a Lazy<singleton> companion preserves the lazy-exempt flag across scope walk-up', () => {
    /*
     * The override on root pre-seeds root.cache, so a same-container resolve
     * never reaches the lifetime guard. The walk-up path is what actually
     * exercises the regs entry: a singleton consumer registered on a child
     * scope resolves the companion through root.regs (cache miss on scope,
     * walk-up to root.regs hit). If override stripped `lazy: true`, the
     * default lifetime guard would reject the transient lookup inside
     * an active singleton stack — see `tikets/override-strips-lazy-flag.md`
     */
    class Logger { info(_msg: string) {} }
    class App { constructor(public readonly loggerLazy: Lazy<Logger>) {} }
    const mock: Logger = {info: () => {}}

    const root = new Container()
      .registerClass('logger', Logger, [], 'singleton', 'loggerLazy')

    root.override('loggerLazy', {get: () => mock})

    const scope = root
      .createScope()
      .registerClass('app', App, ['loggerLazy'], 'singleton')

    expect(() => scope.get('app')).not.toThrow()
    expect(scope.get('app').loggerLazy.get()).toBe(mock)
  })

  it('override on a Lazy<scoped> companion preserves the lifetime-guard rejection across scope walk-up', () => {
    /*
     * Symmetric to the previous test: for a Lazy<scoped> companion the
     * original registration carries `lazy: false`, and override must copy
     * that — otherwise an `as`-cast bypass plus override would silently let
     * a scoped target slip into a singleton through the walk-up path
     */
    class Req {}
    class Holder { constructor(public readonly reqLazy: {readonly get: () => Req}) {} }

    const root = new Container()
      .registerClass('req', Req, [], 'scoped', 'reqLazy')

    root.override('reqLazy', {get: () => new Req()})

    const scope = root
      .createScope()
      .registerClass('holder', Holder, ['reqLazy' as never], 'singleton')

    expect(() => scope.get('holder')).toThrow(
      /Singleton "holder" cannot depend on lazy companion "reqLazy" for scoped /
    )
  })
})

describe.each(runtimes)('%s live graph and resolution', (_runtime, Container) => {
  it('preserves exact mutable parent-chain behavior', () => {
    const root = new Container().registerValue('root', 1)
    const middle = root.createScope()
    const leaf = middle.createScope()

    middle.registerValue('late' as never, 2)

    expect((leaf as unknown as {get(key: string): unknown}).get('late')).toBe(2)
    expect((leaf as unknown as {parent: unknown}).parent).toBe(middle)
  })
})

describe('development live graph and resolution diagnostics', () => {
  it('detects cycles', () => {
    const c = new Container()
      .registerFactory('a', (r) => r.get('b' as never))
      .registerFactory('b', (r) => r.get('a' as never))

    expect(() => c.get('a')).toThrow(/Circular dependency detected: "a" -> "b" -> "a"/)
  })

  it('detects inherited transient cycles from a child scope', () => {
    const root = new Container()
      .registerFactory('transient', (r) => r.get('transient' as never), 'transient')
    const scope = root.createScope()

    expect(() => scope.get('transient')).toThrow(
      /Circular dependency detected: "transient" -> "transient"/
    )
  })

  it('rejects lifetime violations and root-scoped resolution', () => {
    class ShortLived {}
    class Singleton {
      constructor(readonly dependency: ShortLived) {}
    }
    const root = new Container()
      .registerClass('shortLived', ShortLived, [], 'transient')
      .registerClass('singleton', Singleton, ['shortLived' as never])
      .registerClass('scoped', ShortLived, [], 'scoped')

    expect(() => root.get('singleton')).toThrow(
      /Singleton "singleton" cannot depend on transient "shortLived"/
    )
    expect(() => root.get('scoped')).toThrow(
      /Scoped "scoped" cannot be resolved from the root container/
    )
  })

  it('rejects a captured child-scope transient during singleton construction', () => {
    class ShortLived {}
    class Singleton {
      constructor(readonly dependency: ShortLived) {}
    }
    let resolveFromScope!: () => ShortLived
    const root = new Container()
      .registerClass('shortLived', ShortLived, [], 'transient')
      .registerFactory(
        'singleton',
        () => new Singleton(resolveFromScope()),
        'singleton'
      )
    const scope = root.createScope()
    resolveFromScope = () => scope.get('shortLived')

    expect(() => root.get('singleton')).toThrow(
      /Singleton "singleton" cannot depend on transient "shortLived"/
    )
  })

  it('applies the lifetime guard to cold captured reads including hits in a captured scope', () => {
    let scope!: Container<{request: Spec<{id: number}, 'scoped'>}>
    const inputs = new Container().registerFactory('request', () => ({id: 1}), 'scoped')
    const root = inputs.registerFactory('capture', () => scope.get('request'))
    scope = inputs.createScope()

    expect(() => root.get('capture')).toThrow(/Singleton "capture" cannot depend on scoped "request"/)
    const request = scope.get('request')
    expect(() => root.get('capture')).toThrow(/Singleton "capture" cannot depend on scoped "request"/)
    expect(scope.get('request')).toBe(request)
  })

  it('allows a transient to read supplied inputs and seeded overrides', () => {
    const root = new Container()
      .declareScopeInputs<{request: number}>()
      .registerFactory('scoped', () => 2 as number, 'scoped')
    const scope = root.createScope({request: 1}).override('scoped', 3)
    const app = root.registerFactory('capture', () => [scope.get('request'), scope.get('scoped')], 'transient')

    expect(app.get('capture')).toEqual([1, 3])
  })
})

describe.each(runtimes)('%s has()', (_runtime, Container) => {
  it('returns true for a locally registered key', () => {
    const c = new Container().registerValue('x', 1)
    expect(c.has('x')).toBe(true)
  })

  it('returns true for a key registered on an ancestor (walk-up)', () => {
    const root = new Container().registerClass('logger', ConsoleLogger, [])
    const child = root.createScope()
    expect(child.has('logger')).toBe(true)
  })

  it('walks across multiple intermediate scopes to find the key', () => {
    /*
     * root → middle → leaf; key lives on root, both middle and leaf are pass-through.
     * Exercises the `cur = cur.parent` advance step inside the walk-up loop
     */
    const root = new Container().registerClass('logger', ConsoleLogger, [])
    const middle = root.createScope()
    const leaf = middle.createScope()
    expect(leaf.has('logger')).toBe(true)
  })

  it('returns false when no scope in the chain holds the key', () => {
    const root = new Container().registerValue('known', 1)
    const middle = root.createScope()
    const leaf = middle.createScope()
    expect(leaf.has('missing')).toBe(false)
  })

  it('returns false for an unregistered key — does not throw', () => {
    const c = new Container().registerValue('known', 1)
    expect(c.has('nope')).toBe(false)
  })

  it('returns false after the container has been disposed', async () => {
    const c = new Container().registerValue('x', 1)
    await c.dispose()
    expect(c.has('x')).toBe(false)
  })

  it('returns false on a disposed scope even when root still holds the key', async () => {
    const root = new Container().registerClass('logger', ConsoleLogger, [])
    const scope = root.createScope()
    await scope.dispose()
    expect(scope.has('logger')).toBe(false)
    // The root is still live
    expect(root.has('logger')).toBe(true)
  })

  it('does not resolve the key — get() afterwards still cleanly creates the instance', async () => {
    let calls = 0
    const root = new Container().registerFactory('logger', () => {
      calls++
      return new TrackableSync()
    })
    const child = root.createScope()

    expect(child.has('logger')).toBe(true)
    expect(calls).toBe(0)

    const inst = child.get('logger')
    expect(calls).toBe(1)
    expect(root.get('logger')).toBe(inst)
    await child.dispose()
    expect(inst.disposeCalls).toBe(0)
    await root.dispose()
    expect(inst.disposeCalls).toBe(1)
  })

  it('returns true for registerValue with an explicit undefined value', () => {
    const c = new Container().registerValue('maybe', undefined)
    expect(c.has('maybe')).toBe(true)
  })
})

describe.each(runtimes)('%s scope inputs', (_runtime, Container) => {
  interface RequestContext {
    readonly requestId: string
  }

  interface AuthContext {
    readonly userId: string
  }

  const AUTH = Symbol('auth')

  class PublicService {
    constructor(readonly request: RequestContext) {}
  }

  class AccountService {
    constructor(
      readonly request: RequestContext,
      readonly auth: AuthContext
    ) {}
  }

  it('seeds string, symbol, and explicit undefined inputs', () => {
    const request = {requestId: 'request'}
    const auth = {userId: 'user'}
    const root = new Container()
      .declareScopeInputs<{
        request: RequestContext
        [AUTH]: AuthContext
        optional: string | undefined
      }>()
    const scope = root.createScope({
      request,
      [AUTH]: auth,
      optional: undefined
    })

    expect(scope.get('request')).toBe(request)
    expect(scope.get(AUTH)).toBe(auth)
    expect(scope.get('optional')).toBeUndefined()
  })

  it('refines a partial child while isolating scoped instances', () => {
    const request = {requestId: 'request'}
    const auth = {userId: 'user'}
    const root = new Container()
      .declareScopeInputs<{
        request: RequestContext
        auth: AuthContext
      }>()
      .registerClass('publicService', PublicService, ['request'], 'scoped')
      .registerClass(
        'accountService',
        AccountService,
        ['request', 'auth'],
        'scoped'
      )
    const requestScope = root.createScope({request})
    const firstPublic = requestScope.get('publicService')
    const authScope = requestScope.createScope({auth})

    expect(authScope.get('request')).toBe(request)
    expect(authScope.get('auth')).toBe(auth)
    expect(authScope.get('publicService')).not.toBe(firstPublic)
    expect(authScope.get('accountService').request).toBe(request)
  })

  it('takes a shallow snapshot of the invocation record', () => {
    const request = {requestId: 'request'}
    const another = {requestId: 'another'}
    const values = {request}
    const root = new Container()
      .declareScopeInputs<{request: RequestContext}>()
    const scope = root.createScope(values)

    values.request = another

    expect(scope.get('request')).toBe(request)
  })

  it('inherits inputs through zero-argument nested scopes', () => {
    const request = {requestId: 'request'}
    const root = new Container()
      .declareScopeInputs<{request: RequestContext}>()
    const nested = root.createScope({request}).createScope()

    expect(nested.get('request')).toBe(request)
  })

  it('does not expose inputs through has()', () => {
    const root = new Container()
      .declareScopeInputs<{request: RequestContext}>()
    const scope = root.createScope({request: {requestId: 'request'}})

    expect(scope.get('request').requestId).toBe('request')
    expect(scope.has('request')).toBe(false)
  })

  it('keeps input values externally owned and disposes dependent services', async () => {
    class Input extends TrackableAsync {}
    class OwnedService extends TrackableAsync {
      constructor(readonly input: Input) {
        super()
      }
    }

    const input = new Input()
    const root = new Container()
      .declareScopeInputs<{input: Input}>()
      .registerClass('service', OwnedService, ['input'], 'scoped')
    const scope = root.createScope({input})
    const service = scope.get('service')

    await scope.dispose()

    expect(input.asyncDisposeCalls).toBe(0)
    expect(service.asyncDisposeCalls).toBe(1)
  })

  it('disposal of one child does not mutate a shared inherited snapshot', async () => {
    const request = {requestId: 'request'}
    const root = new Container()
      .declareScopeInputs<{request: RequestContext}>()
    const parent = root.createScope({request})
    const first = parent.createScope()
    const second = parent.createScope()

    await first.dispose()

    expect(second.createScope().get('request')).toBe(request)
  })

  it('dispatches deps-aware factories without resolving the deps tuple', () => {
    const root = new Container()
      .declareScopeInputs<{request: RequestContext}>()
      .registerFactory(
        'requestId',
        (c) => c.get('request').requestId,
        ['request'],
        'scoped',
        'requestIdLazy'
      )
    const scope = root.createScope({request: {requestId: 'request'}})

    expect(scope.get('requestId')).toBe('request')
    expect(scope.get('requestIdLazy').get()).toBe('request')
  })
})

describe.each(runtimes)('%s scope-input snapshots', (_runtime, Container) => {
  it('keeps partial-child registrations visible after strict refinement', () => {
    class AuthService {
      constructor(readonly auth: {userId: string}) {}
    }

    const requestScope = new Container()
      .declareScopeInputs<{
        request: {requestId: string}
        auth: {userId: string}
      }>()
      .createScope({request: {requestId: 'request'}})
    const extended = requestScope.registerClass(
      'authService',
      AuthService,
      ['auth'],
      'scoped'
    )
    const refined = extended.createScope({auth: {userId: 'user'}})

    expect(refined.get('authService').auth.userId).toBe('user')
  })
})

describe('development scope-input snapshots diagnostics', () => {
  it('rejects re-provisioning an inherited input even without a runtime registration', () => {
    const key = Symbol('input')
    const parent = new Container().declareScopeInputs<{[key]: undefined; other: number}>()
      .createScope({[key]: undefined})
    const child = parent.createScope()

    expect(() => Reflect.apply(child.createScope, child, [{[key]: 'replacement'}]))
      .toThrow(/Key Symbol\(input\)#1 is already registered or supplied/)
    const supplied = {
      get [key]() {
        Reflect.deleteProperty(supplied, key)
        return 'replacement'
      }
    }
    expect(() => Reflect.apply(child.createScope, child, [supplied]))
      .toThrow(/Key Symbol\(input\)#1 is already registered or supplied/)
    expect(child.createScope({other: 1}).get(key)).toBeUndefined()
  })

  it('rejects a registration added through a different alias before provision', () => {
    const token = Symbol('input')
    const root = new Container()
    const declared = root.declareScopeInputs<{[token]: string}>()
    const registered = root.registerValue(token, 42)

    expect(() => declared.createScope({[token]: 'masked'}))
      .toThrow(/Key Symbol\(input\)#1 is already registered/)
    expect(registered.createScope().get(token)).toBe(42)
  })

  it('rejects a late ancestor collision with a symbol input inherited by a grandchild', () => {
    const token = Symbol('input')
    const root = new Container()
    const parent = root.declareScopeInputs<{[token]: undefined; other: boolean}>()
      .createScope({[token]: undefined})
    const leaf = parent.createScope()
    expect(() => root.registerFactory(token, () => 1))
      .toThrow(/Key Symbol\(input\)#1 conflicts with a descendant/)
    expect(leaf.get(token)).toBeUndefined()
    expect(parent.createScope({other: true}).get('other')).toBe(true)
  })
})

describe('production scope-input snapshots internals', () => {
  const Container = Production

  it('keeps zero-input scope creation off the enumeration path', () => {
    const ownKeys = vi.spyOn(Reflect, 'ownKeys')

    try {
      new Container().createScope().createScope()
      expect(ownKeys).not.toHaveBeenCalled()
    } finally {
      ownKeys.mockRestore()
    }
  })

  it('normalizes createScope({}) back to the zero-input path', () => {
    const ownKeys = vi.spyOn(Reflect, 'ownKeys')

    try {
      const empty = new Container().createScope({})
      empty.createScope()
      expect(ownKeys).toHaveBeenCalledTimes(1)
      expect((empty as unknown as {scopeInputs?: object}).scopeInputs).toBeUndefined()
    } finally {
      ownKeys.mockRestore()
    }
  })
})

// Suppress unused warnings for imports used only in type tests
void ({} as DependenciesMap)

describe('development registration diagnostics are atomic', () => {
  it('rejects all four registration methods through an older fluent alias', async () => {
    const original = new Container()
    const resource = new TrackableAsync()
    const graph = original.registerFactory('service', () => resource, 'singleton', 'lazy')

    expect(() => original.registerValue('service', undefined)).toThrow(/already registered/)
    expect(() => original.registerFactory('service', async () => 'wrong')).toThrow(/already registered/)
    expect(() => original.registerClass('newClass', TrackableAsync, [], 'singleton', 'lazy'))
      .toThrow(/already registered/)
    expect(() => original.registerAsyncFactory('newAsync', async () => 'wrong', [], 'singleton', 'lazy'))
      .toThrow(/already registered/)
    expect(() => Reflect.apply(original.registerFactory, original, ['same', () => 1, 'singleton', 'same']))
      .toThrow(/both use "same"/)
    expect(graph.has('newClass')).toBe(false)
    expect(graph.has('newAsync')).toBe(false)
    expect(graph.has('same')).toBe(false)
    expect(graph.get('lazy').get()).toBe(resource)
    expect(graph.get('service')).toBe(resource)

    await graph.dispose()
    await graph.dispose()
    expect(resource.asyncDisposeCalls).toBe(1)
  })

  it('rejects collisions with supplied undefined and symbol inputs before writing either key', () => {
    const key = Symbol('input')
    const graph = new Container().declareScopeInputs<{request: undefined; [key]: number}>()
    const scope = graph.createScope({request: undefined, [key]: 1})

    expect(() => Reflect.apply(scope.registerValue, scope, ['request', 'wrong']))
      .toThrow(/already registered/)
    expect(() => Reflect.apply(scope.registerFactory, scope, ['fresh', () => 1, 'singleton', key]))
      .toThrow(/already registered/)
    expect(scope.get('request')).toBeUndefined()
    expect(scope.get(key)).toBe(1)
    expect(scope.has('fresh')).toBe(false)
  })

  it('keeps the original async classification when a sync dependency is registered twice', async () => {
    const original = new Container()
    const graph = original.registerValue('value', 1 as number)
      .registerAsyncFactory('async', async (value: number) => value + 1, ['value'])

    expect(() => original.registerAsyncFactory('value', async () => 'wrong', []))
      .toThrow(/already registered/)
    expect(await graph.getAsync('async')).toBe(2)
  })
})

describe.each(runtimes)('%s registration snapshots dependency tuples', (_runtime, Container) => {
  it('keeps the order and keys for 7 and 8 argument synchronous classes', () => {
    const root = new Container().registerValue('left', 'L' as string).registerValue('right', 'R' as string)
    const seven: ['left', 'right', 'left', 'right', 'left', 'right', 'left'] =
      ['left', 'right', 'left', 'right', 'left', 'right', 'left']
    const eight: [...typeof seven, 'right'] = [...seven, 'right']
    class Seven {
      readonly args: string[]
      constructor(a: string, b: string, c: string, d: string, e: string, f: string, g: string) {
        this.args = [a, b, c, d, e, f, g]
      }
    }
    class Eight extends Seven {
      constructor(a: string, b: string, c: string, d: string, e: string, f: string, g: string, h: string) {
        super(a, b, c, d, e, f, g)
        this.args.push(h)
      }
    }
    const graph = root.registerClass('seven', Seven, seven).registerClass('eight', Eight, eight)
    seven.reverse()
    eight.splice(0, 8, 'right')

    const scope = graph.createScope().createScope()
    expect(scope.get('seven').args.join('')).toBe('LRLRLRL')
    expect(scope.get('eight').args.join('')).toBe('LRLRLRLR')
  })

  it('keeps async positions and preserves Promise-valued sync dependencies', async () => {
    const raw = Promise.resolve('raw')
    const root = new Container().registerValue('raw', raw)
      .registerAsyncFactory('ready', async () => 'ready', [])
    const classDeps: ['raw', 'ready'] = ['raw', 'ready']
    const factoryDeps: ['ready', 'raw'] = ['ready', 'raw']
    const classInput: Readonly<typeof classDeps> = classDeps
    const factoryInput: Readonly<typeof factoryDeps> = factoryDeps
    class Pair {
      constructor(readonly raw: Promise<string>, readonly ready: string) {}
    }
    const graph = root.registerClass('class', Pair, classInput)
      .registerAsyncFactory('factory', async (ready: string, value: Promise<string>) => new Pair(value, ready), factoryInput)
    classDeps.reverse()
    factoryDeps.reverse()
    factoryDeps.push('raw')

    const scope = graph.createScope().createScope()
    for (const key of ['class', 'factory'] as const) {
      const pair = await scope.getAsync(key)
      expect(pair.raw).toBe(raw)
      expect(pair.ready).toBe('ready')
    }
  })
})
