import {Container as Development} from '../src/development'
import {bench, describe} from 'vitest'
import {Container, type SpecMap} from '../src/production'

const createContainer = (development: boolean): Container => development ? new Development() : new Container()

export let sink: unknown

const HOT_BATCH_SIZE = 1000

function batched(operation: () => unknown): () => void {
  return () => {
    for (let index = 0; index < HOT_BATCH_SIZE; index++) {
      sink = operation()
    }
  }
}

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Phase 6 — Benchmarks
 *
 * Run via `pnpm run bench` (vitest bench). These source-mode, single-process
 * probes are directional diagnostics; use isolated multi-round comparisons
 * before treating a difference as a regression.
 * ────────────────────────────────────────────────────────────────────────────
 */

describe('symbol vs string: singleton cache hit', () => {
  const SYM = Symbol('foo')
  const cStr = new Container().registerValue('foo', {n: 42})
  const cSym = new Container().registerValue(SYM, {n: 42})

  bench(
    `container.get("foo") (string key, cached) x${HOT_BATCH_SIZE}`,
    batched(() => cStr.get('foo'))
  )

  bench(
    `container.get(SYM) (symbol key, cached) x${HOT_BATCH_SIZE}`,
    batched(() => cSym.get(SYM))
  )
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Deep dependency graph: 50 links, each depending on the previous one.
 * Cold — first resolve, walks the full constructor chain.
 * Hot — second+ resolve, fully cached, should be ≈ O(1).
 * ────────────────────────────────────────────────────────────────────────────
 */

const DEPTH = 50
type DeepDeps = Record<string, {level: number}>

function buildDeepContainer(): {container: Container<SpecMap<DeepDeps>>; topKey: string} {
  /*
   * Use a "wide" starting T = DeepDeps via an explicit cast. Registering string
   * keys through `as never` bypasses Exclude<K, keyof T> (for the benchmark only
   * runtime matters, not type-safety of the registration loop)
   */
  const container = new Container() as unknown as Container<SpecMap<DeepDeps>>

  // level0 — foundation, no dependencies
  container.registerFactory('level0' as never, () => ({level: 0}))

  for (let i = 1; i < DEPTH; i++) {
    const key = `level${i}`
    const parentKey = `level${i - 1}`
    container.registerFactory(key as never, (c) => ({level: c.get(parentKey).level + 1}))
  }

  return {container, topKey: `level${DEPTH - 1}`}
}

describe('deep graph resolution', () => {
  // Cold: a fresh container on EVERY call
  bench(
    `deep graph cold resolve (${DEPTH} levels, first get)`,
    () => {
      const {container, topKey} = buildDeepContainer()
      sink = container.get(topKey)
    },
    {iterations: 200}
  )

  // Hot: a single container with a warmed-up cache
  const warm = buildDeepContainer()
  const warmValue = warm.container.get(warm.topKey)
  if (warmValue.level !== DEPTH - 1) throw new Error('Invalid deep graph fixture')

  bench(
    `deep graph hot resolve (cached singleton, ${DEPTH} levels) x${HOT_BATCH_SIZE}`,
    batched(() => warm.container.get(warm.topKey))
  )
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * DI overhead vs raw instantiation — a baseline for understanding the container's "cost".
 * ────────────────────────────────────────────────────────────────────────────
 */

class Leaf {}
class Mid {
  constructor(public readonly leaf: Leaf) {}
}
class Top {
  constructor(public readonly mid: Mid) {}
}

describe('DI overhead vs raw new', () => {
  bench(
    `raw: new Top(new Mid(new Leaf())) x${HOT_BATCH_SIZE}`,
    batched(() => new Top(new Mid(new Leaf())))
  )

  const transientC = new Container()
    .registerClass('leaf', Leaf, [], 'transient')
    .registerClass('mid', Mid, ['leaf'], 'transient')
    .registerClass('top', Top, ['mid'], 'transient')

  bench(
    `container.get("top") (transient, new Leaf/Mid/Top each time) x${HOT_BATCH_SIZE}`,
    batched(() => transientC.get('top'))
  )

  const singletonC = new Container()
    .registerClass('leaf', Leaf, [])
    .registerClass('mid', Mid, ['leaf'])
    .registerClass('top', Top, ['mid'])
  singletonC.get('top') // warm-up

  bench(
    `container.get("top") (singleton, cache hit) x${HOT_BATCH_SIZE}`,
    batched(() => singletonC.get('top'))
  )
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Scoped lifetime — cache hit vs creation
 * ────────────────────────────────────────────────────────────────────────────
 */

describe('scoped lifetime', () => {
  class Svc {
    public value = 0
  }

  const root = new Container().registerClass('svc', Svc, [], 'scoped')

  // Warmed-up scope: instance is already in scope.cache, takes the fast path
  const warmScope = root.createScope()
  warmScope.get('svc')

  bench(
    `scope.get("svc") (scoped cache hit) x${HOT_BATCH_SIZE}`,
    batched(() => warmScope.get('svc'))
  )

  // Fresh scope + first resolve — cost of scope creation + walking up through parents
  bench('root.createScope() + scope.get("svc") (first resolve in a fresh scope)', () => {
    const s = root.createScope()
    sink = s.get('svc')
  })

  // Comparison: scope.get vs root.get for a singleton (parent walk vs local cache)
  const rootSingleton = new Container().registerClass('svc', Svc, [], 'singleton')
  const singletonChild = rootSingleton.createScope()
  singletonChild.get('svc') // warm up the owner cache (singleton lives on root, not child)

  bench(
    `scope.get("svc") → root (singleton, parent walk + cache hit on root) x${HOT_BATCH_SIZE}`,
    batched(() => singletonChild.get('svc'))
  )
})

describe('scope-input creation and cache paths', () => {
  const noInputRoot = new Container()
  const inputRoot = new Container()
    .declareScopeInputs<{
      one: number
      two: number
      three: number
      four: number
      five: number
      six: number
    }>()
  const inputScope = inputRoot.createScope({one: 1})
  const inheritedFive = inputRoot.createScope({
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5
  })

  bench('createScope() without inputs', () => {
    sink = noInputRoot.createScope()
  })

  bench('createScope({}) then createScope()', () => {
    sink = noInputRoot.createScope({}).createScope()
  })

  bench('createScope({one})', () => {
    sink = inputRoot.createScope({one: 1})
  })

  bench('createScope({five inputs})', () => {
    sink = inputRoot.createScope({
      one: 1,
      two: 2,
      three: 3,
      four: 4,
      five: 5
    })
  })

  bench('nested refinement with five inherited inputs and one new input', () => {
    sink = inheritedFive.createScope({six: 6})
  })

  bench(
    `get input cache hit x${HOT_BATCH_SIZE}`,
    batched(() => inputScope.get('one'))
  )
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Scope lookup modes and deferred ownership de-duplication
 * ────────────────────────────────────────────────────────────────────────────
 */

interface RuntimeBenchContainer {
  registerFactory(
    key: string,
    factory: () => unknown,
    kind: 'scoped' | 'transient'
  ): RuntimeBenchContainer
  createScope(): RuntimeBenchContainer
  get(key: string): unknown
  [Symbol.dispose](): void
}

function buildParentTransient(strict: boolean, depth = 1): RuntimeBenchContainer {
  let container = createContainer(strict)
    .registerFactory('service', () => ({value: 1}), 'transient')

  for (let i = 0; i < depth; i++) {
    container = container.createScope()
  }

  return container as unknown as RuntimeBenchContainer
}

function buildOwnedScopeRoot(strict: boolean): RuntimeBenchContainer {
  const root = createContainer(strict) as unknown as RuntimeBenchContainer

  for (let i = 0; i < 16; i++) {
    root.registerFactory(`service${i}`, () => ({dispose: () => {}}), 'scoped')
  }

  return root
}

function resolveOwnedScope(root: RuntimeBenchContainer): void {
  const scope = root.createScope()

  for (let i = 0; i < 16; i++) {
    scope.get(`service${i}`)
  }

  scope[Symbol.dispose]()
  sink = scope
}

describe('scope lookup and ownership hot paths', () => {
  const strictParentTransient = buildParentTransient(true)
  const strictNestedParentTransient = buildParentTransient(true, 4)
  const fastParentTransient = buildParentTransient(false)
  strictParentTransient.get('service')
  strictNestedParentTransient.get('service')
  fastParentTransient.get('service')

  bench(
    `parent transient lookup, strict exact walk (depth 1) x${HOT_BATCH_SIZE}`,
    batched(() => strictParentTransient.get('service'))
  )

  bench(
    `parent transient lookup, strict exact walk (depth 4) x${HOT_BATCH_SIZE}`,
    batched(() => strictNestedParentTransient.get('service'))
  )

  bench(
    `parent transient lookup, production x${HOT_BATCH_SIZE}`,
    batched(() => fastParentTransient.get('service'))
  )

  const strictOwnedRoot = buildOwnedScopeRoot(true)
  const fastOwnedRoot = buildOwnedScopeRoot(false)

  bench('scope + 16 owned services + sync dispose, strict', () => {
    resolveOwnedScope(strictOwnedRoot)
  })

  bench('scope + 16 owned services + sync dispose, fast', () => {
    resolveOwnedScope(fastOwnedRoot)
  })
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Lazy overhead — wrapper vs direct resolve
 * ────────────────────────────────────────────────────────────────────────────
 */

describe('lazy overhead', () => {
  class Target {
    public value = 42
  }

  const c = new Container().registerClass('target', Target, [], 'singleton', 'targetLazy')
  c.get('target') // warm-up
  const wrapper = c.get('targetLazy')

  bench(
    `container.get("target") (direct, cached singleton) x${HOT_BATCH_SIZE}`,
    batched(() => c.get('target'))
  )

  bench(
    `wrapper.get() (lazy wrapper → resolve cached target) x${HOT_BATCH_SIZE}`,
    batched(() => wrapper.get())
  )

  /*
   * The wrapper is transient: each get returns a NEW {get} object. We measure the
   * cost of creating the wrapper itself (one allocation + closure)
   */
  bench(
    `container.get("targetLazy") (new transient wrapper) x${HOT_BATCH_SIZE}`,
    batched(() => c.get('targetLazy'))
  )
})

describe('module resolver', () => {
  for (const development of [false, true]) {
    const name = development ? 'development' : 'production'
    const root = createContainer(development)
      .registerValue('seed', 40)
      .registerFactory('request', r => r.get('seed') + 1, 'scoped')
      .use(view => view.registerFactory('service', r => r.get('request') + 1, 'scoped', 'serviceLazy'))
    const scope = root.createScope()
    const lazy = scope.get('serviceLazy')
    if (lazy.get() !== 42) throw new Error('Invalid scoped module fixture')

    bench(`${name}: first scoped module resolve`, () => {
      const request = root.createScope()
      sink = request.get('service')
      request[Symbol.dispose]()
    })
    bench(`${name}: module lazy cached target x${HOT_BATCH_SIZE}`, batched(() => lazy.get()))
  }
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Fan-out — wide graph (class with 5-8 deps), compared against the chain
 * ────────────────────────────────────────────────────────────────────────────
 */

describe('fan-out (wide graph)', () => {
  class D0 {}
  class D1 {}
  class D2 {}
  class D3 {}
  class D4 {}
  class D5 {}
  class D6 {}
  class D7 {}

  class Wide5 {
    constructor(
      public a: D0,
      public b: D1,
      public c: D2,
      public d: D3,
      public e: D4
    ) {}
  }
  class Wide8 {
    constructor(
      public a: D0,
      public b: D1,
      public c: D2,
      public d: D3,
      public e: D4,
      public f: D5,
      public g: D6,
      public h: D7
    ) {}
  }

  // Warm container: top is cached, benchmark measures a pure hit
  const warm5 = new Container()
    .registerClass('d0', D0, [])
    .registerClass('d1', D1, [])
    .registerClass('d2', D2, [])
    .registerClass('d3', D3, [])
    .registerClass('d4', D4, [])
    .registerClass('top', Wide5, ['d0', 'd1', 'd2', 'd3', 'd4'])
  warm5.get('top')

  const warm8 = new Container()
    .registerClass('d0', D0, [])
    .registerClass('d1', D1, [])
    .registerClass('d2', D2, [])
    .registerClass('d3', D3, [])
    .registerClass('d4', D4, [])
    .registerClass('d5', D5, [])
    .registerClass('d6', D6, [])
    .registerClass('d7', D7, [])
    .registerClass('top', Wide8, ['d0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'])
  warm8.get('top')

  bench(
    `fan-out 5 deps, singleton cached x${HOT_BATCH_SIZE}`,
    batched(() => warm5.get('top'))
  )

  bench(
    `fan-out 8 deps, singleton cached x${HOT_BATCH_SIZE}`,
    batched(() => warm8.get('top'))
  )

  // Cold: top is built for the first time — cost of iterating deps + N recursive gets
  bench(
    'fan-out 5 deps cold (fresh container, first resolve)',
    () => {
      const c = new Container()
        .registerClass('d0', D0, [])
        .registerClass('d1', D1, [])
        .registerClass('d2', D2, [])
        .registerClass('d3', D3, [])
        .registerClass('d4', D4, [])
        .registerClass('top', Wide5, ['d0', 'd1', 'd2', 'd3', 'd4'])
      sink = c.get('top')
    },
    {iterations: 500}
  )

  bench(
    'fan-out 8 deps cold (fresh container, first resolve)',
    () => {
      const c = new Container()
        .registerClass('d0', D0, [])
        .registerClass('d1', D1, [])
        .registerClass('d2', D2, [])
        .registerClass('d3', D3, [])
        .registerClass('d4', D4, [])
        .registerClass('d5', D5, [])
        .registerClass('d6', D6, [])
        .registerClass('d7', D7, [])
        .registerClass('top', Wide8, ['d0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'])
      sink = c.get('top')
    },
    {iterations: 500}
  )
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Error paths — missing key and cycle detection
 * ────────────────────────────────────────────────────────────────────────────
 */

describe('error paths', () => {
  // Standalone container — `get('missing')` will walk up (no parent), then throw
  const emptyC = new Container() as unknown as Container<SpecMap<Record<string, unknown>>>

  bench('get() missing key → throw "Key not found"', () => {
    try {
      emptyC.get('nonExistent')
    } catch (error) {
      sink = error
      // baseline cost measurement: Map miss + walk (owner=undefined) + throw + unwind
    }
  })

  // Comparison: a manual throw without the container — shows the "bare" throw+catch cost
  bench('baseline: bare try/throw/catch (no container)', () => {
    try {
      throw new Error('bare')
    } catch (error) {
      sink = error
      // noop
    }
  })

  // Cycle: A → B → A. Detection triggers on the third get('a') call, unwinds 2 try-finally blocks
  class A {
    constructor(public b: B) {}
  }
  class B {
    constructor(public a: A) {}
  }

  /*
   * Cyclic registration is impossible in pure fluent style (a references b, which is
   * registered later). We use a pre-declared T + `as never` cast for registration
   */
  const cycleC = new Container() as unknown as Container<SpecMap<{a: A; b: B}>>
  cycleC.registerClass('a' as never, A, ['b' as never])
  cycleC.registerClass('b' as never, B, ['a' as never])

  bench('cycle detection (A → B → A, throw circular)', () => {
    try {
      cycleC.get('a')
    } catch (error) {
      sink = error
      // finally in get()'s try-blocks correctly clears `resolving` between iterations
    }
  })

  /*
   * For comparison: a successful singleton hit on the same container — baseline showing
   * how much more expensive the error path is than the fast path
   */
  const happyC = new Container().registerValue('x', {value: 1})

  bench('baseline: successful get (singleton cached)', () => {
    sink = happyC.get('x')
  })
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Deep dependency graph — all-symbol variant. Mirrors the string-keyed deep
 * graph above so we can compare V8 Map performance for symbol vs string keys.
 * ────────────────────────────────────────────────────────────────────────────
 */

function buildDeepSymbolContainer(): {
  container: Container<SpecMap<Record<symbol, {level: number}>>>
  topKey: symbol
} {
  type Deps = Record<symbol, {level: number}>
  const container = new Container() as unknown as Container<SpecMap<Deps>>
  const keys: symbol[] = [Symbol('level0')]

  container.registerFactory(keys[0]! as never, () => ({level: 0}))

  for (let i = 1; i < DEPTH; i++) {
    const k = Symbol(`level${i}`)
    keys.push(k)
    const prev = keys[i - 1]!
    container.registerFactory(k as never, (c) => ({level: c.get(prev as never).level + 1}))
  }

  return {container, topKey: keys[DEPTH - 1]!}
}

describe('deep graph: symbol keys', () => {
  bench(
    `deep graph cold resolve (symbol, ${DEPTH} levels)`,
    () => {
      const {container, topKey} = buildDeepSymbolContainer()
      sink = container.get(topKey as never)
    },
    {iterations: 200}
  )

  const warmSym = buildDeepSymbolContainer()
  const warmSymbolValue = warmSym.container.get(warmSym.topKey as never)
  if (warmSymbolValue.level !== DEPTH - 1) throw new Error('Invalid symbol graph fixture')

  bench(
    `deep graph hot resolve (symbol, cached, ${DEPTH} levels) x${HOT_BATCH_SIZE}`,
    batched(() => warmSym.container.get(warmSym.topKey as never))
  )
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Mixed fan-out — string + symbol deps in the same constructor. Targets the
 * explicitly unrolled 5-ary branch. If V8's `c.get(keys[i])` IC degrades from
 * monomorphic to polymorphic in mixed key shapes, this bench surfaces it.
 * ────────────────────────────────────────────────────────────────────────────
 */

describe('fan-out: mixed string + symbol (IC polymorphism check)', () => {
  class M0 {}
  class M1 {}
  class M2 {}
  class M3 {}
  class M4 {}
  class WideMix {
    constructor(public a: M0, public b: M1, public c: M2, public d: M3, public e: M4) {}
  }

  const S1 = Symbol('m1')
  const S3 = Symbol('m3')

  const cMix = new Container()
    .registerClass('m0', M0, [])
    .registerClass(S1, M1, [])
    .registerClass('m2', M2, [])
    .registerClass(S3, M3, [])
    .registerClass('m4', M4, [])
    .registerClass('topMix', WideMix, ['m0', S1, 'm2', S3, 'm4'])
  cMix.get('topMix')

  bench(
    `fan-out 5 mixed string+symbol deps (cached) x${HOT_BATCH_SIZE}`,
    batched(() => cMix.get('topMix'))
  )
})
