import {describe, it, expect} from 'vitest'
import {Container as Development} from '../src/development'
import {hasGc, runtimes, waitForGC, type RuntimeConstructor} from './helpers'

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Phase 5 — Memory / GC
 *
 * Requires Node with --expose-gc. In vitest.config.ts we pass it through
 * execArgv. In environments without gc the tests are skipped via describe.skipIf.
 *
 * IMPORTANT V8 pitfalls (empirically verified):
 * 1. Allocation MUST happen inside a SEPARATE async function (not an inline IIFE)
 *    — V8 inlines lambdas and keeps their scope alive until the caller returns.
 * 2. BEFORE the first gc() a few `await setTimeout(0)` are needed so V8 drops
 *    the stack frames of the called async function. waitForGC encapsulates this.
 * 3. gc() is called with {type:'major', execution:'sync'} (Node 20+), twice.
 * ────────────────────────────────────────────────────────────────────────────
 */

// A separate function (not an IIFE!) — its scope is guaranteed to leave the stack after return
async function allocateSingletonAndDispose(Container: RuntimeConstructor): Promise<WeakRef<object>> {
  class Heavy {
    public payload = new Array(1000).fill(0)
  }

  const c = new Container().registerClass('heavy', Heavy, [])
  const inst = c.get('heavy')
  const ref = new WeakRef(inst)
  await c.dispose()
  return ref
}

/*
 * The factory closure captures heavy. After dispose, regs.clear() must drop
 * the reference to the closure so that heavy becomes GC-reachable
 */
async function allocateFactoryClosureAndDispose(Container: RuntimeConstructor): Promise<WeakRef<object>> {
  class Heavy {
    public payload = new Array(1000).fill(0)
  }
  class Wrapper {
    constructor(public readonly marker: object) {}
  }

  const heavy = new Heavy()
  const weak = new WeakRef(heavy)

  const c = new Container().registerFactory('w', () => {
    // Guaranteed capture of heavy in the closure
    void heavy.payload.length
    return new Wrapper({ok: true})
  })

  c.get('w')
  await c.dispose()
  return weak
}

// Symbol-keyed singleton must be released after dispose just like a string-keyed one
async function allocateSymbolKeyedSingletonAndDispose(Container: RuntimeConstructor): Promise<WeakRef<object>> {
  class Heavy {
    public payload = new Array(1000).fill(0)
  }

  const SYM = Symbol('heavy')
  const c = new Container().registerClass(SYM, Heavy, [])
  const ref = new WeakRef(c.get(SYM) as object)
  await c.dispose()
  return ref
}

async function allocateScopeInputAndDispose(
  Container: RuntimeConstructor,
  mode: 'async' | 'sync'
): Promise<{scope: object; inputRef: WeakRef<object>}> {
  const input = {payload: new Array(1000).fill(0)}
  const inputRef = new WeakRef(input)
  const scope = new Container()
    .declareScopeInputs<{input: {payload: number[]}}>()
    .createScope({input})

  if (mode === 'async') {
    await scope.dispose()
  } else {
    scope[Symbol.dispose]()
  }

  return {scope, inputRef}
}

describe.skipIf(!hasGc).each(runtimes)('%s memory release', (_runtime, Container) => {
  it('singleton instance is released after dispose (WeakRef.deref() → undefined)', async () => {
    const ref = await allocateSingletonAndDispose(Container)
    expect(await waitForGC(ref)).toBe(true)
  })

  it('registerFactory closure is released after dispose (regs.clear actually works)', async () => {
    const ref = await allocateFactoryClosureAndDispose(Container)
    expect(await waitForGC(ref)).toBe(true)
  })

  it('symbol-keyed singleton instance is released after dispose', async () => {
    const ref = await allocateSymbolKeyedSingletonAndDispose(Container)
    expect(await waitForGC(ref)).toBe(true)
  })

  it.each(['async', 'sync'] as const)(
    '%s disposal releases the scope-input snapshot while the scope stays reachable',
    async (mode) => {
      const {scope, inputRef} = await allocateScopeInputAndDispose(Container, mode)

      expect(await waitForGC(inputRef)).toBe(true)
      expect(scope).toBeInstanceOf(Container)
    }
  )

  it('scoped instance from child is released after child.dispose (parent stays alive)', async () => {
    class Leaf {
      public payload = new Array(1000).fill(0)
    }

    // root outlives all following functions — intentionally held
    const root = new Container().registerClass('leaf', Leaf, [], 'scoped')

    async function allocChildScoped(): Promise<WeakRef<object>> {
      const child = root.createScope()
      const leaf = child.get('leaf')
      const weak = new WeakRef(leaf)
      await child.dispose()
      return weak
    }

    const ref = await allocChildScoped()
    expect(await waitForGC(ref)).toBe(true)

    // Root is still alive and keeps working
    const another = root.createScope()
    expect(another.get('leaf')).toBeInstanceOf(Leaf)
    await another.dispose()
    await root.dispose()
  })

  /*
   * A disposed scope held externally must NOT keep its parent from being GC'd.
   * Without nulling this.parent in dispose(), a saved reference to a disposed child
   * would keep root alive together with all its caches and registrations — a classic leak
   */
  it('disposed child does not retain root via the parent reference', async () => {
    class HeavyRoot {
      public payload = new Array(2000).fill(0)
    }

    async function buildAndDisposeChild(): Promise<{
      childRef: object
      rootWeak: WeakRef<object>
    }> {
      const root = new Container().registerClass('heavy', HeavyRoot, [], 'singleton')
      const heavy = root.get('heavy') // Held by root through owned + cache
      void heavy
      const rootWeak = new WeakRef(root)

      const child = root.createScope()
      await child.dispose()
      /*
       * Return child outwards — simulating a leaked reference to a disposed scope.
       * root itself no longer has a name in this function's scope and should be
       * GC-reachable ONLY via child.parent — unless that has been cleared
       */
      return {childRef: child, rootWeak}
    }

    const {childRef, rootWeak} = await buildAndDisposeChild()
    /*
     * Keep childRef alive until the GC check so that the test really verifies the
     * absence of the parent reference, not a wholesale GC of the entire subtree
     */
    expect(await waitForGC(rootWeak)).toBe(true)
    expect(childRef).toBeInstanceOf(Container)
  })
})

async function makeForgottenScope(root: Development): Promise<WeakRef<object>> {
  return new WeakRef(root.createScope().registerValue('local', 'forgotten'))
}

it.skipIf(!hasGc)('development releases key claims from unreachable scopes', async () => {
  const parent = new Development()
  const scope = await makeForgottenScope(parent)
  expect(await waitForGC(scope)).toBe(true)
  const updated = parent.registerValue('local', 1)
  expect(updated.get('local')).toBe(1)
})

it.skipIf(!hasGc)('development releases inherited scoped cache claims after collection', async () => {
  const root = new Development().registerFactory('resource', (): number => 1, 'scoped')
  const branch = root.createScope()
  async function resolveForgottenLeaf() {
    const leaf = branch.createScope().createScope()
    expect(leaf.get('resource')).toBe(1)
    return new WeakRef(leaf)
  }
  const forgotten = await resolveForgottenLeaf()
  expect(() => branch.override('resource', 2)).toThrow(/inherited registration already cached in a descendant/)
  expect(await waitForGC(forgotten)).toBe(true)
  expect(branch.override('resource', 2).get('resource')).toBe(2)
  await branch.dispose()
  await root.dispose()
})

it.skipIf(!hasGc)('finalizes a consumer after a later resolution closes its captured lookup scope', async () => {
  const provider = new Development().registerValue('first', 1).registerValue('second', 2)
  const lookup = provider.createScope()
  const owners = new Development()

  async function resolveForgottenConsumer() {
    const owner = owners.createScope().registerFactory('consumer', () => lookup.get('first'))
    expect(owner.get('consumer')).toBe(1)
    return new WeakRef(owner)
  }

  const forgotten = await resolveForgottenConsumer()
  const closer = new Development().registerFactory('closer', () => {
    const value = lookup.get('second')
    lookup[Symbol.dispose]()
    return value
  })
  expect(closer.get('closer')).toBe(2)
  expect(await waitForGC(forgotten)).toBe(true)
  expect(owners.registerValue('consumer', 3).get('consumer')).toBe(3)

  await Promise.all([provider.dispose(), owners.dispose(), closer.dispose()])
})
