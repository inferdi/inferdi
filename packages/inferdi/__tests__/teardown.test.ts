import {runInNewContext} from 'node:vm'
import {describe, it, expect, beforeEach, afterEach} from 'vitest'
import {Container as Development} from '../src/development'
import {
  OrderedDisposable,
  runtimes,
  Throwing,
  TrackableAsync,
  TrackableAsyncPlain,
  TrackablePlain,
  TrackableSync,
  TriProtocol
} from './helpers'

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Phase 3 — Teardown / Disposal
 * ────────────────────────────────────────────────────────────────────────────
 */

const creationDisposalError = 'Cannot dispose during cached service creation'

describe.each(runtimes)('%s — teardown during creation', (runtime, Container) => {
  it.each(['singleton', 'scoped'] as const)('rejects both protocols on the owner of a delegated %s', async (lifetime) => {
    const resource = new TrackableSync()
    const outcomes: Promise<string>[] = []
    const root = new Container().registerFactory('service', () => {
      const owner = lifetime === 'singleton' ? root : scope
      outcomes.push(owner.dispose().then(() => 'closed', (error: Error) => error.message))
      expect(() => owner[Symbol.dispose]()).toThrow(creationDisposalError)
      expect(owner.disposed).toBe(false)
      return resource
    }, lifetime)
    const scope = root.createScope()

    expect(scope.get('service')).toBe(resource)
    const message = await outcomes[0]
    if (runtime === 'development') {
      expect(message).toMatch(/^InferDI \[DISPOSAL_DURING_INITIALIZATION\]/)
      expect(message).toContain(creationDisposalError)
    } else {
      expect(message).toBe(creationDisposalError)
    }
    await scope.dispose()
    expect(resource.disposeCalls).toBe(lifetime === 'scoped' ? 1 : 0)
    await root.dispose()
    expect(resource.disposeCalls).toBe(1)
    })

  it('keeps the outer creation protected after a nested resolve and restores the guard after a throw', async () => {
    const inner = new TrackableSync()
    const root = new Container()
      .registerFactory('inner', () => inner)
      .registerFactory('outer', (c) => {
        expect(c.get('inner')).toBe(inner)
        expect(() => root[Symbol.dispose]()).toThrow(creationDisposalError)
        throw new Error('factory failed')
      })

    expect(() => root.get('outer')).toThrow('factory failed')
    expect(root.disposed).toBe(false)
    await root.dispose()
    expect(inner.disposeCalls).toBe(1)
  })

  it('owns the cached Promise before the async factory returns a resource', async () => {
    const resource = new TrackableSync()
    let complete!: (value: TrackableSync) => void
    const pending = new Promise<TrackableSync>((resolve) => { complete = resolve })
    const root = new Container().registerAsyncFactory('service', () => pending, [])

    const initializing = root.getAsync('service')
    const disposing = root.dispose()

    expect(root.disposed).toBe(true)
    expect(root.dispose()).toBe(disposing)
    expect(resource.disposeCalls).toBe(0)
    complete(resource)
    expect(await initializing).toBe(resource)
    await disposing
    expect(resource.disposeCalls).toBe(1)
  })

  it('protects a scoped async initialization while preflighting dependencies', async () => {
    const resource = new TrackableSync()
    const root = new Container()
      .registerFactory('dependency', () => {
        expect(() => scope[Symbol.dispose]()).toThrow(creationDisposalError)
        return resource
      }, 'scoped')
      .registerAsyncFactory('service', async (dependency: TrackableSync) => dependency,
        ['dependency'], 'scoped')
    const parent = root.createScope()
    const scope = parent.createScope()

    const initialization = scope.getAsync('service')
    await scope.dispose()
    expect(await initialization).toBe(resource)
    expect(resource.disposeCalls).toBe(1)
    expect(parent.disposed).toBe(false)
    expect(root.disposed).toBe(false)
  })
})

it.each(runtimes)('%s keeps delegated singleton ownership when the requesting scope closes during creation', async (_runtime, Container) => {
  const resource = new TrackableSync()
  const root = new Container().registerFactory('service', () => {
    scope[Symbol.dispose]()
    return resource
  })
  const scope = root.createScope()

  expect(scope.get('service')).toBe(resource)
  expect(scope.disposed).toBe(true)
  expect(root.get('service')).toBe(resource)
  expect(resource.disposeCalls).toBe(0)
  await root.dispose()
  expect(resource.disposeCalls).toBe(1)
})

describe.each(runtimes)('%s — Phase 3 — LIFO order', (_runtime, Container) => {
  it('registered A → B → C, dispose order C → B → A', async () => {
    const log: string[] = []
    const container = new Container()
      .registerFactory('a', () => new OrderedDisposable('A', log))
      .registerFactory('b', () => new OrderedDisposable('B', log))
      .registerFactory('c', () => new OrderedDisposable('C', log))

    // Resolve in A → B → C order
    container.get('a')
    container.get('b')
    container.get('c')

    await container.dispose()

    expect(log).toEqual(['C', 'B', 'A'])
  })
})

describe.each(runtimes)('%s — Phase 3 — disposer protocol priority', (_runtime, Container) => {
  it('does not evaluate async disposal accessors during sync teardown', () => {
    const calls: string[] = []
    const resource = {
      get [Symbol.asyncDispose]() {
        calls.push('async get')
        return undefined
      }
    }
    const callable = Object.defineProperty(() => {}, Symbol.asyncDispose, {
      get() { throw new Error('async accessor ran') }
    })
    const owner = new Container()
      .registerFactory('resource', () => resource)
      .registerFactory('callable', () => callable)
    owner.get('resource')
    owner.get('callable')

    owner[Symbol.dispose]()

    expect(calls).toEqual([])
    expect(owner.disposed).toBe(true)
  })

  it('only probes the synchronous teardown path on an opaque service', () => {
    const probes: PropertyKey[] = []
    const resource = new Proxy({}, {
      get(target, key, receiver) {
        probes.push(key)
        return Reflect.get(target, key, receiver)
      },
      has() { throw new Error('unexpected presence check') },
      getOwnPropertyDescriptor() { throw new Error('unexpected descriptor check') },
      getPrototypeOf() { throw new Error('unexpected prototype check') }
    })
    const owner = new Container().registerFactory('resource', () => resource)
    owner.get('resource')

    owner[Symbol.dispose]()

    expect(probes).toEqual(['then', Symbol.dispose, 'dispose'])
  })

  it('probes disposal methods in order and invokes the selected method with its resource as receiver', async () => {
    const events: string[] = []
    const resource = {
      get [Symbol.asyncDispose]() {
        events.push('async get')
        return undefined
      },
      get [Symbol.dispose]() {
        events.push('sync get')
        return function (this: object): void {
          expect(this).toBe(resource)
          events.push('sync call')
        }
      },
      get dispose() {
        events.push('plain get')
        return () => { events.push('plain call') }
      }
    }
    const container = new Container().registerFactory('resource', () => resource)
    container.get('resource')

    await container.dispose()
    expect(events).toEqual(['async get', 'sync get', 'sync call'])
  })

  it('asyncDispose takes priority over Symbol.dispose and the plain dispose', async () => {
    const inst = new TriProtocol()
    const c = new Container().registerFactory('r', () => inst)
    c.get('r')

    await c.dispose()

    expect(inst.asyncDisposeCalls).toBe(1)
    expect(inst.symbolDisposeCalls).toBe(0)
    expect(inst.plainDisposeCalls).toBe(0)
  })

  it('without asyncDispose, Symbol.dispose is called', async () => {
    const inst = new TrackableSync()
    const c = new Container().registerFactory('r', () => inst)
    c.get('r')

    await c.dispose()

    expect(inst.disposeCalls).toBe(1)
  })

  it('without Symbol.*, the plain .dispose() is called', async () => {
    const inst = new TrackablePlain()
    const c = new Container().registerFactory('r', () => inst)
    c.get('r')

    await c.dispose()

    expect(inst.disposeCalls).toBe(1)
  })

  it('disposes resources with no observable prototype', async () => {
    const inst = new TrackablePlain()
    const resource = new Proxy(inst, {
      getPrototypeOf() { throw new Error('Resource prototype is unavailable') }
    })
    const container = new Container().registerFactory('resource', () => resource)
    container.get('resource')

    await container.dispose()
    expect(inst.disposeCalls).toBe(1)
  })

  it('accepts a non-thenable result from a synchronous disposer', () => {
    let calls = 0
    const container = new Container().registerFactory('resource', () => ({
      [Symbol.dispose]() {
        calls++
        return {then: null}
      }
    }))
    container.get('resource')

    container[Symbol.dispose]()
    expect(calls).toBe(1)
  })

  it('a plain async dispose() is awaited inside async dispose', async () => {
    const inst = new TrackableAsyncPlain()
    const c = new Container().registerFactory('r', () => inst)
    c.get('r')

    await c.dispose()

    expect(inst.disposeCalls).toBe(1)
  })

  it.each([Symbol.asyncDispose, Symbol.dispose, 'dispose'])(
    'awaits the original then method returned by %s',
    async key => {
      let reads = 0
      let calls = 0
      const cleanup = {
        get then() {
          expect(++reads).toBe(1)
          return function (this: object, resolve: () => void): void {
            expect(this).toBe(cleanup)
            calls++
            resolve()
          }
        }
      }
      const container = new Container().registerFactory('resource', () => ({[key]: () => cleanup}))
      container.get('resource')

      await container.dispose()
      expect(reads).toBe(1)
      expect(calls).toBe(1)
    }
  )
})

describe.each(runtimes)('%s — Phase 3 — error aggregation', (runtime, Container) => {
  it('1 failed disposer — the error is propagated as-is (not wrapped in AggregateError)', async () => {
    const c = new Container().registerFactory('a', () => new Throwing('boom'))
    c.get('a')

    await expect(c.dispose()).rejects.toThrow('boom')
    await expect(c.dispose()).resolves.toBeUndefined() // second time — no-op
  })

  it('≥2 failed disposers — AggregateError with all causes; the rest are still closed', async () => {
    const okInst = new TrackableAsync()
    const c = new Container()
      .registerFactory('ok', () => okInst)
      .registerFactory('err1', () => new Throwing('boom-1'))
      .registerFactory('err2', () => new Throwing('boom-2'))

    // Resolve in ok, err1, err2 order — dispose in reverse
    c.get('ok')
    c.get('err1')
    c.get('err2')

    let caught: unknown = null
    try {
      await c.dispose()
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(AggregateError)
    const agg = caught as AggregateError
    if (runtime === 'development') {
      expect(agg.message).toMatch(/^InferDI \[TEARDOWN_FAILED\]/)
      expect(agg.message).toContain('Container.dispose: multiple teardown errors')
    } else {
      expect(agg.message).toBe('Container.dispose: multiple teardown errors')
    }
    expect(agg.errors).toHaveLength(2)
    expect(agg.errors.map((e: Error) => e.message).sort()).toEqual(['boom-1', 'boom-2'])
    // The ok resource must be closed even when others fail
    expect(okInst.asyncDisposeCalls).toBe(1)
  })
})

describe.each(runtimes)('%s — Phase 3 — duplicate dispose (Set deduplication)', (_runtime, Container) => {
  it('shared instance under two keys — dispose is called exactly ONCE', async () => {
    const shared = new TrackableAsync()
    const c = new Container()
      .registerFactory('a', () => shared)
      .registerFactory('b', () => shared)

    c.get('a')
    c.get('b')

    await c.dispose()

    expect(shared.asyncDisposeCalls).toBe(1)
  })

  it('three keys — still one dispose', async () => {
    const shared = new TrackableAsync()
    const c = new Container()
      .registerFactory('a', () => shared)
      .registerFactory('b', () => shared)
      .registerFactory('cc', () => shared)

    c.get('a')
    c.get('b')
    c.get('cc')

    await c.dispose()

    expect(shared.asyncDisposeCalls).toBe(1)
  })

  it('duplicate identity preserves first-creation LIFO order', async () => {
    const log: string[] = []
    const shared = new OrderedDisposable('A', log)
    const c = new Container()
      .registerFactory('a', () => shared)
      .registerFactory('b', () => new OrderedDisposable('B', log))
      .registerFactory('aAlias', () => shared)

    c.get('a')
    c.get('b')
    c.get('aAlias')

    await c.dispose()

    expect(log).toEqual(['B', 'A'])
  })
})

describe.each(runtimes)('%s — Phase 3 — ownership boundaries', (_runtime, Container) => {
  it('registerValue is NOT included in teardown (external ownership)', async () => {
    const external = new TrackableAsync()
    const c = new Container().registerValue('external', external)

    // Access it just in case — warms up all paths
    c.get('external')

    await c.dispose()

    expect(external.asyncDisposeCalls).toBe(0)
  })

  it('transient instances are not tracked and not closed by the container', async () => {
    let created: TrackableAsync[] = []
    const c = new Container().registerFactory(
      't',
      () => {
        const inst = new TrackableAsync()
        created.push(inst)
        return inst
      },
      'transient'
    )

    c.get('t')
    c.get('t')
    c.get('t')

    await c.dispose()

    // None of the three transient instances must be touched
    for (const inst of created) {
      expect(inst.asyncDisposeCalls).toBe(0)
    }
  })

  it('gives sibling caches distinct disposable resources even for the same registration', async () => {
    const root = new Container().registerFactory('resource', () => new TrackableSync(), 'scoped')
    const left = root.createScope()
    const right = root.createScope()
    const first = left.get('resource')
    const second = right.get('resource')
    expect(second).not.toBe(first)

    await left.dispose()
    expect(first.disposeCalls).toBe(1)
    expect(second.disposeCalls).toBe(0)
    await right.dispose()
    expect(second.disposeCalls).toBe(1)
    await root.dispose()
  })

  it('scoped instance with scope.dispose — is closed', async () => {
    const root = new Container().registerClass('s', TrackableAsync, [], 'scoped')

    const scope = root.createScope()
    const inst = scope.get('s')

    await scope.dispose()

    expect(inst.asyncDisposeCalls).toBe(1)
  })
})

describe.each(runtimes)('%s — Phase 3 — scope hierarchy', (_runtime, Container) => {
  it('child.dispose() does NOT touch resources created on parent/root', async () => {
    const root = new Container()
      .registerClass('rootSvc', TrackableAsync, [], 'singleton')
      .registerClass('scopedSvc', TrackableAsync, [], 'scoped')

    const rootInst = root.get('rootSvc')
    const child = root.createScope()
    const childScopedInst = child.get('scopedSvc')

    await child.dispose()

    expect(childScopedInst.asyncDisposeCalls).toBe(1) // child closed its own scoped resource
    expect(rootInst.asyncDisposeCalls).toBe(0) // root is untouched
  })

  it('parent.dispose() works after a previously disposed child', async () => {
    const root = new Container()
      .registerClass('rootSvc', TrackableAsync, [], 'singleton')
      .registerClass('scopedSvc', TrackableAsync, [], 'scoped')

    const rootInst = root.get('rootSvc')
    const child = root.createScope()
    child.get('scopedSvc')

    await child.dispose()
    await expect(root.dispose()).resolves.toBeUndefined()

    expect(rootInst.asyncDisposeCalls).toBe(1)
  })

  it('parent.dispose() does NOT cascade into an unclosed child (documenting behavior)', async () => {
    const root = new Container().registerClass('scopedSvc', TrackableAsync, [], 'scoped')

    const child = root.createScope()
    const childInst = child.get('scopedSvc')

    await root.dispose()

    // The child still owns its teardown
    expect(childInst.asyncDisposeCalls).toBe(0)
    expect(child.disposed).toBe(false)

    await child.dispose()
    expect(childInst.asyncDisposeCalls).toBe(1)
  })
})

describe.each(runtimes)('%s — Phase 3 — idempotency and blocking', (_runtime, Container) => {
  it('rejects reentrant disposal from a cached then getter and continues cleanup', async () => {
    const root = new Container()
    const events: string[] = []
    let nested!: Promise<void>
    const graph = root
      .registerFactory('other', () => ({dispose() { events.push('other') }}))
      .registerFactory('broken', () => ({
        get then() {
          events.push('then getter')
          nested = root.dispose()
          return nested.then.bind(nested)
        }
      }))
    graph.get('other')
    graph.get('broken')

    const closing = graph.dispose()
    expect(graph.dispose()).toBe(closing)
    expect(nested).not.toBe(closing)
    await expect(closing).rejects.toThrow('Cannot await container disposal from its own disposer')
    expect(events).toEqual(['then getter', 'other'])
  })

  it('guards the synchronous invocation of a cleanup thenable', async () => {
    const root = new Container()
    const resource = new TrackablePlain()
    const graph = root
      .registerFactory('other', () => resource)
      .registerFactory('broken', () => ({
        dispose: () => ({
          then(resolve: () => void, reject: (error: unknown) => void) {
            void root.dispose().then(resolve, reject)
          }
        })
      }))
    graph.get('other')
    graph.get('broken')

    await expect(graph.dispose()).rejects.toThrow('Cannot await container disposal from its own disposer')
    expect(resource.disposeCalls).toBe(1)
  })

  it.each(['disposer result', 'cached initialization'] as const)(
    'rejects its own disposal Promise adopted as a %s and continues cleanup', async origin => {
      const failure = new Error('other cleanup failed')
      const events: string[] = []
      let closing!: Promise<void>
      const thenable = {
        then(resolve: (value: unknown) => void) {
          expect(this).toBe(thenable)
          queueMicrotask(() => {
            resolve(closing)
            resolve(undefined)
          })
        }
      }
      const app = new Container()
        .registerFactory('first', () => ({dispose() { events.push('first') }}))
        .registerFactory('otherFailure', () => ({
          dispose() {
            events.push('otherFailure')
            throw failure
          }
        }))
        .registerFactory('cycle', () => origin === 'cached initialization' ? thenable : {dispose: () => thenable})
      app.get('first')
      app.get('otherFailure')
      app.get('cycle')

      closing = app.dispose()
      expect(app.dispose()).toBe(closing)
      const result = await closing.catch((error: unknown) => error)
      expect(result).toBeInstanceOf(AggregateError)
      const {errors} = result as AggregateError
      expect(errors).toHaveLength(2)
      expect(errors[0]).toHaveProperty('message', expect.stringContaining('Cannot await container disposal from its own disposer'))
      expect(errors[1]).toBe(failure)
      expect(events).toEqual(['otherFailure', 'first'])
      await expect(app.dispose()).resolves.toBeUndefined()
    }
  )

  it.each(['resolve', 'resolve pending', 'reject', 'throw'] as const)(
    'honors the first %s before a thenable tries to resolve with disposal', async first => {
      const failure = new Error('cleanup failed')
      let closing!: Promise<void>
      let finish!: () => void
      const pending = new Promise<void>(resolve => { finish = resolve })
      const app = new Container().registerFactory('resource', () => ({
        dispose: () => ({
          then(resolve: (value: unknown) => void, reject: (error: unknown) => void) {
            queueMicrotask(() => resolve(closing))
            if (first === 'throw') throw failure
            if (first === 'reject') reject(failure)
            else resolve(first === 'resolve pending' ? pending : undefined)
            reject(new Error('late rejection'))
            throw new Error('late exception')
          }
        })
      }))
      app.get('resource')
      closing = app.dispose()
      await Promise.resolve()
      finish()
      if (first === 'reject' || first === 'throw') await expect(closing).rejects.toBe(failure)
      else await expect(closing).resolves.toBeUndefined()
    }
  )

  it('rejects dispose from sync teardown getters and methods, restoring the guard after throws', async () => {
    const root = new Container()
    const failure = new Error('getter failed')
    const outcomes: Promise<unknown>[] = []
    const resource = new TrackableSync()
    const tryDisposing = () => { outcomes.push(root.dispose().catch((error: unknown) => error)) }
    const app = root
      .registerFactory('older', () => resource)
      .registerFactory('method', () => ({
        get [Symbol.dispose]() {
          tryDisposing()
          return tryDisposing
        }
      }))
      .registerFactory('broken', () => ({
        get then() {
          tryDisposing()
          throw failure
        }
      }))
    app.get('older')
    app.get('method')
    app.get('broken')

    expect(() => app[Symbol.dispose]()).toThrow(failure)
    expect(resource.disposeCalls).toBe(1)
    expect(outcomes).toHaveLength(3)
    for (const outcome of await Promise.all(outcomes)) {
      expect(outcome).toHaveProperty('message', expect.stringContaining('Cannot await container disposal from its own disposer'))
    }
    expect(() => app[Symbol.dispose]()).not.toThrow()
    await expect(app.dispose()).resolves.toBeUndefined()
  })

  it('leaves a lazy disposer result unstarted during sync teardown', async () => {
    const root = new Container()
    let nested: Promise<void> | undefined
    const app = root.registerFactory('resource', () => ({
      dispose: () => ({
        then(resolve: () => void, reject: (error: unknown) => void) {
          nested = root.dispose()
          void nested.then(resolve, reject)
        }
      })
    }))
    app.get('resource')
    if (_runtime === 'development') expect(() => app[Symbol.dispose]()).toThrow(/ASYNC_TEARDOWN_REQUIRED/)
    else app[Symbol.dispose]()
    await Promise.resolve()
    expect(nested).toBeUndefined()
    await expect(app.dispose()).resolves.toBeUndefined()
  })

  it('rejects reentrant async disposal through a cached factory before its first await', async () => {
    const root = new Container()
    const close = () => root[Symbol.asyncDispose]()
    const app = root.registerAsyncFactory('service', async () => {
      await close()
      return 42
    }, [])

    await expect(app.getAsync('service')).rejects.toThrow(creationDisposalError)
    expect(app.disposed).toBe(false)
    await expect(app.dispose()).rejects.toThrow(creationDisposalError)
  })

  it('rejects a factory returning its owner’s active disposal Promise', async () => {
    const root = new Container()
    let closing!: Promise<void>
    const app = root.registerAsyncFactory('service', () => closing, [])
    const initializing = app.getAsync('service')
    closing = app.dispose()

    await expect(closing).rejects.toThrow(creationDisposalError)
    await expect(initializing).rejects.toThrow(creationDisposalError)
  })

  it('lets a caller-owned transient finish after disposing its container', async () => {
    const root = new Container()
    const app = root.registerAsyncFactory('number', () => 42, [])
      .registerAsyncFactory('transient', async (number: number) => {
        await root.dispose()
        return number
      }, ['number'], 'transient')

    await expect(app.getAsync('transient')).resolves.toBe(42)
    expect(root.disposed).toBe(true)
  })

  it.each(['plain', 'symbol'] as const)('rejects reentrant disposal from a %s disposer and closes other resources', async (protocol) => {
    const root = new Container()
    const resource = new TrackablePlain()
    const recursive = protocol === 'plain'
      ? {dispose: () => root.dispose()}
      : {[Symbol.asyncDispose]: async () => { await root[Symbol.asyncDispose]() }}
    const app = root.registerFactory('resource', () => resource)
      .registerFactory('recursive', () => recursive)
    app.get('resource')
    app.get('recursive')

    await expect(app.dispose()).rejects.toThrow('Cannot await container disposal from its own disposer')
    expect(resource.disposeCalls).toBe(1)
    await expect(app.dispose()).resolves.toBeUndefined()
  })

  it('rejects the active disposal Promise returned by a later disposer', async () => {
    const root = new Container()
    let closing!: Promise<void>
    const app = root.registerFactory('recursive', () => ({dispose: () => closing}))
      .registerAsyncFactory('async', () => undefined, [])
    app.get('recursive')
    void app.getAsync('async')
    closing = app.dispose()

    await expect(closing).rejects.toThrow('Cannot await container disposal from its own disposer')
  })

  it('clears local state before invoking a disposer', async () => {
    const root = new Container()
    const c = root.registerFactory('resource', () => ({
      dispose() {
        expect(c.disposed).toBe(true)
        expect(c.has('resource')).toBe(false)
      }
    }))
    c.get('resource')

    await c.dispose()
  })

  it('empty async dispose completes after clearing container state', async () => {
    const c = new Container()

    const first = c.dispose()
    const second = c.dispose()

    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined])
    expect(c.disposed).toBe(true)
    expect(c.has('missing')).toBe(false)
  })

  it('double dispose() — the second is a no-op', async () => {
    const inst = new TrackableAsync()
    const c = new Container().registerFactory('r', () => inst)
    c.get('r')

    await c.dispose()
    await c.dispose()

    expect(inst.asyncDisposeCalls).toBe(1)
    expect(c.disposed).toBe(true)
  })

  it('concurrent dispose() calls share completion of the same teardown', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const inst = {
      calls: 0,
      async [Symbol.asyncDispose](): Promise<void> {
        this.calls++
        await gate
      }
    }
    const c = new Container().registerFactory('r', () => inst)
    c.get('r')

    const first = c.dispose()
    const second = c.dispose()
    let secondSettled = false
    void second.then(() => {
      secondSettled = true
    })

    expect(second).toBe(first)
    await Promise.resolve()
    expect(secondSettled).toBe(false)

    release()
    await first

    expect(secondSettled).toBe(true)
    expect(inst.calls).toBe(1)
  })
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Sync teardown via [Symbol.dispose]
 * ────────────────────────────────────────────────────────────────────────────
 */

describe.each(runtimes)('%s — Phase 3 — sync [Symbol.dispose]', (runtime, Container) => {
  it('empty sync dispose completes after clearing container state', () => {
    const c = new Container()

    expect(() => c[Symbol.dispose]()).not.toThrow()
    expect(c.disposed).toBe(true)
    expect(c.has('missing')).toBe(false)
  })

  it('sync dispose only invokes sync [Symbol.dispose] / plain dispose', () => {
    const sync = new TrackableSync()
    const plain = new TrackablePlain()
    const c = new Container()
      .registerFactory('s', () => sync)
      .registerFactory('p', () => plain)
    c.get('s')
    c.get('p')

    c[Symbol.dispose]()

    expect(sync.disposeCalls).toBe(1)
    expect(plain.disposeCalls).toBe(1)
  })

  it('observes a Promise returned from Symbol.dispose during async teardown', async () => {
    const failure = new Error('async Symbol.dispose failed')
    const owner = new Container().registerFactory('resource', () => ({
      async [Symbol.dispose]() {
        throw failure
      }
    }))
    owner.get('resource')

    await expect(owner.dispose()).rejects.toBe(failure)
  })

  it('does not dispose a container returned as its own resource', async () => {
    const root = new Container().registerFactory('self', (): unknown => root)
    expect(root.get('self')).toBe(root)
    await expect(root.dispose()).resolves.toBeUndefined()

    const sync = new Container().registerFactory('self', (): unknown => sync)
      .registerFactory('plain', () => ({value: 1}))
    expect(sync.get('self')).toBe(sync)
    expect(sync.get('plain').value).toBe(1)
    expect(() => sync[Symbol.dispose]()).not.toThrow()
  })

  it('double [Symbol.dispose] — no-op', () => {
    const r = new TrackableSync()
    const c = new Container().registerFactory('r', () => r)
    c.get('r')

    c[Symbol.dispose]()
    c[Symbol.dispose]()

    expect(r.disposeCalls).toBe(1)
    expect(c.disposed).toBe(true)
  })

  it('one sync disposer throws — the error is propagated as-is (not AggregateError)', () => {
    /*
     * Sync variant of an exception inside [Symbol.dispose]: covers the
     * catch → errors.push branch in Container[Symbol.dispose]
     */
    class ThrowingSync {
      public [Symbol.dispose](): void {
        throw new Error('sync-boom')
      }
    }
    const c = new Container().registerFactory('r', () => new ThrowingSync())
    c.get('r')

    expect(() => c[Symbol.dispose]()).toThrow('sync-boom')
    expect(c.disposed).toBe(true)
  })

  it('two sync disposers throw — AggregateError with all causes', () => {
    /*
     * Covers the second `if (errors.length > 1)` branch and the AggregateError throw
     * in the sync variant of Container[Symbol.dispose]
     */
    class ThrowingSync {
      constructor(private readonly msg: string) {}
      public [Symbol.dispose](): void {
        throw new Error(this.msg)
      }
    }
    const c = new Container()
      .registerFactory('a', () => new ThrowingSync('boom-1'))
      .registerFactory('b', () => new ThrowingSync('boom-2'))
    c.get('a')
    c.get('b')

    let caught: unknown = null
    try {
      c[Symbol.dispose]()
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(AggregateError)
    const agg = caught as AggregateError
    if (runtime === 'development') {
      expect(agg.message).toMatch(/^InferDI \[TEARDOWN_FAILED\]/)
      expect(agg.message).toContain('Container[Symbol.dispose]: multiple teardown errors')
    } else {
      expect(agg.message).toBe('Container[Symbol.dispose]: multiple teardown errors')
    }
    expect(agg.errors.map((e: Error) => e.message).sort()).toEqual(['boom-1', 'boom-2'])
  })
})

describe.each(runtimes)('%s cleanup guarantees after synchronous teardown misuse', (_runtime, Container) => {
  function runSyncTeardown(teardown: () => void): void {
    try {
      teardown()
    } catch {
      // These cases assert cleanup effects. Development reports the misuse separately.
    }
  }

  /*
   * Watch unhandledRejection to confirm we swallow promises from
   * an async plain .dispose() without flooding the event loop
   */
  let rejections: unknown[] = []
  let handler: (reason: unknown) => void

  beforeEach(() => {
    rejections = []
    handler = (reason) => rejections.push(reason)
    process.on('unhandledRejection', handler)
  })

  afterEach(() => {
    process.off('unhandledRejection', handler)
  })

  it('clears local state when synchronous teardown encounters an async-only resource', async () => {
    const a = new TrackableAsync()
    const c = new Container().registerFactory('a', () => a)
    c.get('a')

    c[Symbol.dispose]()
    expect(c.disposed).toBe(true)
    await c.dispose()
    expect(a.asyncDisposeCalls).toBe(0)
  })

  it('invokes a plain disposer even when it returns a Promise', () => {
    const r = new TrackableAsyncPlain()
    const c = new Container().registerFactory('r', () => r)
    c.get('r')

    runSyncTeardown(() => c[Symbol.dispose]())
    // The disposer was still invoked (it started the promise) — the counter went up
    expect(r.disposeCalls).toBe(1)
  })

  it('unhandledRejection from async-in-sync dispose is suppressed', async () => {
    /*
     * A resource whose plain dispose() returns a rejected Promise.
     * Without .catch(() => {}) inside Container — we would catch unhandledRejection
     */
    class RejectingPlain {
      public disposeCalls = 0
      public dispose(): Promise<void> {
        this.disposeCalls++
        return Promise.reject(new Error('rejected-during-dispose'))
      }
    }

    const r = new RejectingPlain()
    const c = new Container().registerFactory('r', () => r)
    c.get('r')

    runSyncTeardown(() => c[Symbol.dispose]())

    /*
     * Wait for microtasks so the promise definitely settles. The error should be
     * caught by the internal .catch(() => {}) and NOT reach process unhandledRejection
     */
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))

    expect(r.disposeCalls).toBe(1)
    expect(rejections).toHaveLength(0)
  })

  it('later rejection from a cached async-factory Promise is suppressed', async () => {
    let reject!: (reason: unknown) => void
    const pending = new Promise<TrackableAsync>((_resolve, rejectPromise) => {
      reject = rejectPromise
    })
    const c = new Container().registerAsyncFactory('r', () => pending, [])
    void c.getAsync('r')

    runSyncTeardown(() => c[Symbol.dispose]())
    reject(new Error('rejected-after-sync-dispose'))

    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))

    expect(rejections).toHaveLength(0)
  })

  it('observes a cached Promise from another realm and continues synchronous cleanup', async () => {
    const {promise, reject}: {promise: Promise<number>; reject(error: Error): void} =
      runInNewContext('(() => { let reject; const promise = new Promise((_, fail) => { reject = fail }); return {promise, reject} })()')
    let thenReads = 0
    const then = promise.then
    Object.defineProperties(promise, {
      then: {get() { thenReads++; return then }},
      catch: {get() { throw new Error('catch read') }}
    })
    const resource = new TrackableSync()
    const graph = new Container().registerFactory('resource', () => resource)
      .registerFactory('pending', () => promise)
    graph.get('resource')
    expect(graph.get('pending')).toBe(promise)

    runSyncTeardown(() => graph[Symbol.dispose]())
    reject(new Error('cross-realm rejection after synchronous teardown'))
    await new Promise(resolve => setImmediate(resolve))
    expect(rejections).toEqual([])
    expect(thenReads).toBe(1)
    expect(resource.disposeCalls).toBe(1)
  })

  it('cached legacy thenable is not assimilated during sync disposal', () => {
    let thenCalls = 0
    const thenable = {
      then() {
        thenCalls++
      }
    }
    const c = new Container().registerFactory('r', () => thenable)
    c.get('r')

    runSyncTeardown(() => c[Symbol.dispose]())
    expect(thenCalls).toBe(0)
  })

  it('continues closing synchronous resources after a disposer returns a Promise', () => {
    const okSync = new TrackableSync()
    const asyncPlain = new TrackableAsyncPlain()

    const c = new Container()
      .registerFactory('ok', () => okSync)
      .registerFactory('bad', () => asyncPlain)
    c.get('ok')
    c.get('bad')

    runSyncTeardown(() => c[Symbol.dispose]())
    expect(okSync.disposeCalls).toBe(1) // sync resource was still closed
  })

  it('observes a rejection from an already-invoked Symbol.dispose without reading its Promise catch', async () => {
    let calls = 0
    let catchReads = 0
    const owner = new Container().registerFactory('resource', () => ({
      [Symbol.dispose]() {
        calls++
        const result = Promise.reject(new Error('async Symbol.dispose failed'))
        Object.defineProperty(result, 'catch', {get() { catchReads++; throw new Error('catch read') }})
        return result
      }
    }))
    owner.get('resource')

    runSyncTeardown(() => owner[Symbol.dispose]())
    await new Promise((resolve) => setImmediate(resolve))

    expect(calls).toBe(1)
    expect(catchReads).toBe(0)
    expect(owner.disposed).toBe(true)
    expect(rejections).toHaveLength(0)
  })
})

describe.each(runtimes)('%s — Phase 3 — symbol keys', (_runtime, Container) => {
  it('LIFO order is preserved when keys mix string and symbol', async () => {
    const log: string[] = []
    const SYM_B = Symbol('B')
    const c = new Container()
      .registerFactory('a', () => new OrderedDisposable('A', log))
      .registerFactory(SYM_B, () => new OrderedDisposable('B', log))
      .registerFactory('c', () => new OrderedDisposable('C', log))

    c.get('a')
    c.get(SYM_B)
    c.get('c')

    await c.dispose()

    expect(log).toEqual(['C', 'B', 'A'])
  })

  it('Symbol.dispose on a value registered under a symbol key is still called', async () => {
    const RES = Symbol('resource')
    const inst = new TrackableSync()
    const c = new Container().registerFactory(RES, () => inst)

    c.get(RES)
    await c.dispose()

    expect(inst.disposeCalls).toBe(1)
  })

  it('symbol-keyed registerValue is NOT in the teardown queue', async () => {
    const SYM = Symbol('external')
    const ext = new TrackableAsync()
    const c = new Container().registerValue(SYM, ext)

    c.get(SYM)
    await c.dispose()

    expect(ext.asyncDisposeCalls).toBe(0)
  })
})

/*
 * ────────────────────────────────────────────────────────────────────────────
 * Phase 3 — async-factory Promise unwrap
 *
 * Async factories cache a Promise in `owned`. The async dispose() awaits it
 * before probing the resolved instance for the disposer protocol; sync
 * [Symbol.dispose] cannot await and surfaces the misuse as an Error.
 * ────────────────────────────────────────────────────────────────────────────
 */

describe.each(runtimes)('%s — Phase 3 — async-factory Promise unwrap', (_runtime, Container) => {
  let rejections: unknown[] = []
  let handler: (reason: unknown) => void

  beforeEach(() => {
    rejections = []
    handler = (reason) => rejections.push(reason)
    process.on('unhandledRejection', handler)
  })

  afterEach(() => {
    process.off('unhandledRejection', handler)
  })

  it('observes all rejected initializations while a concurrent resolve is pending', async () => {
    const firstError = new Error('first initialization')
    const secondError = new Error('second initialization')
    const resource = new TrackablePlain()
    let release!: (value: TrackablePlain) => void
    const pending = new Promise<TrackablePlain>((resolve) => { release = resolve })
    const c = new Container()
      .registerAsyncFactory('first', async (): Promise<number> => { throw firstError }, [])
      .registerAsyncFactory('dependent', (value: number) => value, ['first'])
      .registerAsyncFactory('second', async () => { throw secondError }, [])
      .registerAsyncFactory('pending', () => pending, [])
    void c.getAsync('dependent')
    void c.getAsync('second')
    const initializing = c.getAsync('pending')
    expect(c.getAsync('pending')).toBe(initializing)
    const closing = c.dispose()
    const outcome = closing.catch((error: unknown) => error)
    expect(c.dispose()).toBe(closing)

    await new Promise<void>((resolve) => setImmediate(resolve))
    release(resource)
    const error = await outcome
    expect(rejections).toEqual([])
    expect(error).toBeInstanceOf(AggregateError)
    expect((error as AggregateError).errors).toEqual([secondError, firstError])
    expect(await initializing).toBe(resource)
    expect(resource.disposeCalls).toBe(1)
  })

  it.each(['sync', 'async'] as const)('keeps the first ownership position when a %s alias follows a consumer', async (aliasType) => {
    const order: string[] = []
    const dependency = new OrderedDisposable('dependency', order)
    const c = new Container()
      .registerFactory('dependency', () => dependency)
      .registerFactory('consumer', (r) => {
        r.get('dependency')
        return new OrderedDisposable('consumer', order)
      })
      .registerFactory('syncAlias', () => dependency)
      .registerAsyncFactory('asyncAlias', (value: OrderedDisposable) => value, ['dependency'])

    c.get('consumer')
    if (aliasType === 'sync') {
      await c.getAsync('asyncAlias')
      c.get('syncAlias')
    } else {
      c.get('syncAlias')
      await c.getAsync('asyncAlias')
    }
    await c.dispose()
    expect(order).toEqual(['consumer', 'dependency'])
  })

  it('collects a throwing then getter without skipping other resources', async () => {
    const error = new Error('then getter')
    const resource = new TrackablePlain()
    const c = new Container().registerFactory('resource', () => resource)
      .registerFactory('broken', () => ({get then() { throw error }}))
    c.get('resource')
    c.get('broken')

    await expect(c.dispose()).rejects.toBe(error)
    expect(resource.disposeCalls).toBe(1)
  })

  it('reads the then method of a cached thenable once during async teardown', async () => {
    const resource = new TrackableSync()
    let reads = 0
    let calls = 0
    const initialized = {
      get then() {
        reads++
        return function (this: object, resolve: (value: TrackableSync) => void): void {
          expect(this).toBe(initialized)
          calls++
          resolve(resource)
        }
      }
    }
    const container = new Container().registerFactory('resource', () => initialized)
    expect(container.get('resource')).toBe(initialized)
    expect(reads).toBe(0)

    await container.dispose()
    expect(reads).toBe(1)
    expect(calls).toBe(1)
    expect(resource.disposeCalls).toBe(1)
  })

  it('async dispose unwraps Promise<TrackableAsync> and calls [Symbol.asyncDispose]', async () => {
    const inst = new TrackableAsync()
    const c = new Container().registerFactory('r', async () => inst)
    c.get('r')

    await c.dispose()

    expect(inst.asyncDisposeCalls).toBe(1)
  })

  it('async dispose unwraps Promise<TrackableSync> and calls [Symbol.dispose]', async () => {
    const inst = new TrackableSync()
    const c = new Container().registerFactory('r', async () => inst)
    c.get('r')

    await c.dispose()

    expect(inst.disposeCalls).toBe(1)
  })

  it('async dispose unwraps Promise<TrackablePlain> and calls .dispose()', async () => {
    const inst = new TrackablePlain()
    const c = new Container().registerFactory('r', async () => inst)
    c.get('r')

    await c.dispose()

    expect(inst.disposeCalls).toBe(1)
  })

  it('async dispose unwraps Promise<TrackableAsyncPlain> and awaits the plain async dispose()', async () => {
    const inst = new TrackableAsyncPlain()
    const c = new Container().registerFactory('r', async () => inst)
    c.get('r')

    await c.dispose()

    expect(inst.disposeCalls).toBe(1)
    expect(rejections).toHaveLength(0)
  })

  it('async dispose: Promise<null> from async factory is skipped without error', async () => {
    const c = new Container().registerFactory('r', async () => null)
    c.get('r')

    await expect(c.dispose()).resolves.toBeUndefined()
    expect(c.disposed).toBe(true)
  })

  it('async dispose: Promise<undefined> from async factory is skipped without error', async () => {
    const c = new Container().registerFactory('r', async () => undefined)
    c.get('r')

    await expect(c.dispose()).resolves.toBeUndefined()
    expect(c.disposed).toBe(true)
  })

  it('async dispose: rejecting async factory — rejection propagates as the single error', async () => {
    const c = new Container().registerFactory('r', () =>
      Promise.reject(new Error('factory-boom')) as Promise<TrackableAsync>
    )
    c.get('r')

    await expect(c.dispose()).rejects.toThrow('factory-boom')
  })

  it('async dispose: rejecting async factory + throwing sync resource — AggregateError aggregates both', async () => {
    const c = new Container()
      .registerFactory('rej', () =>
        Promise.reject(new Error('factory-boom')) as Promise<TrackableAsync>
      )
      .registerFactory('thr', () => new Throwing('disposer-boom'))

    c.get('rej')
    c.get('thr')

    let caught: unknown = null
    try {
      await c.dispose()
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(AggregateError)
    const agg = caught as AggregateError
    expect(agg.errors).toHaveLength(2)
    expect(agg.errors.map((e: Error) => e.message).sort()).toEqual(['disposer-boom', 'factory-boom'])
  })

  it('async dispose: LIFO order is preserved across a mix of sync and async-cached resources', async () => {
    const log: string[] = []
    const c = new Container()
      .registerFactory('a', () => new OrderedDisposable('A', log))
      .registerFactory('b', async () => new OrderedDisposable('B', log))
      .registerFactory('cc', () => new OrderedDisposable('C', log))

    c.get('a')
    c.get('b')
    c.get('cc')

    await c.dispose()

    expect(log).toEqual(['C', 'B', 'A'])
  })

  it('async dispose: shared Promise reference under two keys — dispose runs exactly once', async () => {
    const inst = new TrackableAsync()
    const shared = Promise.resolve(inst)
    const c = new Container()
      .registerFactory('a', () => shared)
      .registerFactory('b', () => shared)

    c.get('a')
    c.get('b')

    await c.dispose()

    expect(inst.asyncDisposeCalls).toBe(1)
  })

  it('async dispose: distinct Promises resolving to one instance dispose it once', async () => {
    const inst = new TrackableAsync()
    const c = new Container()
      .registerFactory('a', async () => inst)
      .registerFactory('b', async () => inst)

    c.get('a')
    c.get('b')

    await c.dispose()

    expect(inst.asyncDisposeCalls).toBe(1)
  })

  it('async dispose skips a direct null factory result', async () => {
    const c = new Container().registerFactory('nil', () => null)
    c.get('nil')

    await expect(c.dispose()).resolves.toBeUndefined()
  })

  it('sync dispose skips a direct undefined factory result', () => {
    const c = new Container().registerFactory('nil', () => undefined)
    c.get('nil')

    expect(() => c[Symbol.dispose]()).not.toThrow()
  })

  it('async dispose: resolved instance throws inside [Symbol.asyncDispose] — error is collected', async () => {
    const c = new Container().registerFactory('r', async () => new Throwing('post-await-boom'))
    c.get('r')

    await expect(c.dispose()).rejects.toThrow('post-await-boom')
  })
})

describe.each(runtimes)('%s — Phase 3 — TC39 using / await using', (_runtime, Container) => {
  it('await using correctly invokes asyncDispose on block exit', async () => {
    const inst = new TrackableAsync()
    const outer = new Container().registerFactory('r', () => inst)

    {
      await using scope = outer.createScope()
      // scope creates its own scoped instance (NOT the same one as outer)
      scope.get('r') // resolves via parent, singleton lives on outer → not in owned scope
      // Explicitly verify that scope's dispose runs even when it has no owned resources
      void scope
    }
    // At this point scope must be disposed. inst belongs to outer — not yet closed
    expect(inst.asyncDisposeCalls).toBe(0)

    await outer.dispose()
    expect(inst.asyncDisposeCalls).toBe(1)
  })
})

describe('development teardown diagnostics', () => {
  const Container = Development

  it.each([
    {resource: new TrackableAsyncPlain(), message: /await using/i},
    {resource: {
      async [Symbol.dispose]() { throw new Error('async Symbol.dispose failed') }
    }, message: /Symbol.dispose.*returned a Promise/}
  ])('reports incompatible synchronous teardown protocols ($message)', ({resource, message}) => {
    const owner = new Container().registerFactory('resource', () => resource)
    owner.get('resource')

    expect(() => owner[Symbol.dispose]()).toThrow(message)
  })

  it('rejects a disposable object returned to a second cache owner', async () => {
    const resource = new TrackableSync()
    const first = new Container().registerFactory('original', () => resource)
    const second = new Container().registerFactory('duplicate', () => resource)
    expect(first.get('original')).toBe(resource)

    expect(second.get('duplicate')).toBe(resource)
    await expect(second.dispose()).rejects.toThrow(/"duplicate".*already owned by another container as "original"/)
    expect(resource.disposeCalls).toBe(0)
    await first.dispose()
    expect(resource.disposeCalls).toBe(1)
  })

  it.each(['direct', 'declarative', 'adopted'] as const)(
    'retains the original owner through an observable %s read and a child alias', async mode => {
      const resource = new TrackableSync()
      const factory = mode === 'direct' ? () => resource : () => Promise.resolve(resource)
      const root = new Container().registerAsyncFactory('resource', factory, [])
      const scope = root.createScope()
        .registerAsyncFactory('declarative', value => value, ['resource'], 'scoped')
        .registerAsyncFactory('adopted', () => root.getAsync('resource'), [], 'scoped')
      const initializing = mode === 'direct' ? root.getAsync('resource') : scope.getAsync(mode)
      expect(mode === 'direct' ? root.getAsync('resource') : scope.getAsync(mode)).toBe(initializing)
      const value = await initializing
      const aliases = scope.registerFactory('alias', () => value, 'scoped')
      expect(aliases.get('alias')).toBe(resource)
      await expect(aliases.dispose()).rejects.toThrow(/already owned by another container as "resource"/)
      expect(resource.disposeCalls).toBe(0)
      await root.dispose()
      expect(resource.disposeCalls).toBe(1)
    }
  )

  it.each(['ordinary Promise factory', 'commented async arrow', 'bound async function'] as const)(
    'propagates ownership from a %s when a declared dependency observes its result', async mode => {
      const resource = new TrackableSync()
      const factory = mode === 'ordinary Promise factory' ? () => Promise.resolve(resource)
        : mode === 'commented async arrow' ? async /* factory */ () => resource
          : (async function create() { return resource }).bind(undefined)
      const root = new Container().registerAsyncFactory('resource', factory, [])
        .registerAsyncFactory('observe', value => value, ['resource'])
      const initializing = root.getAsync('resource')
      expect(root.getAsync('resource')).toBe(initializing)
      expect(await initializing).toBe(resource)
      await root.getAsync('observe')
      const scope = root.createScope().registerFactory('alias', () => resource, 'scoped')
      expect(scope.get('alias')).toBe(resource)
      await expect(scope.dispose()).rejects.toThrow(/already owned by another container as "resource"/)
      expect(resource.disposeCalls).toBe(0)
      await root.dispose()
      expect(resource.disposeCalls).toBe(1)
    }
  )

  it('uses the origin discovered after teardown starts waiting on initialization', async () => {
    const resource = new TrackableSync()
    const root = new Container().registerValue('external', Promise.resolve(resource))
    const scope = root.createScope()
      .registerAsyncFactory('alias', () => root.get('external'), [], 'scoped')
    const pending = scope.getAsync('alias')
    const closing = scope.dispose()

    await expect(pending).resolves.toBe(resource)
    await expect(closing).rejects.toThrow(/externally owned/)
    expect(resource.disposeCalls).toBe(0)
    await root.dispose()
  })

  it('keeps an externally owned thenable result out of cached factory teardown', async () => {
    const resource = new TrackableSync()
    const thenable = {then(fulfill: (value: TrackableSync) => void) { fulfill(resource) }}
    const external = new Container().registerValue('external', thenable)
    const cached = new Container().registerFactory('cached', () => external.get('external'))
    expect(cached.get('cached')).toBe(thenable)

    await expect(cached.dispose()).rejects.toThrow(/externally owned/)
    await external.dispose()
    expect(resource.disposeCalls).toBe(0)
    resource[Symbol.dispose]()
  })

  it('register* methods reject a disposed container', async () => {
    class Service {}
    const c = new Container()
    await c.dispose()

    expect(() => c.registerClass('class', Service, [])).toThrow(/Cannot register on a disposed container/)
    expect(() => c.registerFactory('factory', () => new Service())).toThrow(/Cannot register on a disposed container/)
    expect(() => c.registerValue('value', 1)).toThrow(/Cannot register on a disposed container/)
    expect(c.has('value')).toBe(false)
  })

  it('get() after dispose — throws', async () => {
    const c = new Container().registerFactory('r', () => new TrackableAsync())
    await c.dispose()

    expect(() => c.get('r')).toThrow(/Container is disposed/)
    await expect(c.getAsync('r')).rejects.toThrow(/Container is disposed/)
  })

  it('createScope() after dispose — throws', async () => {
    const c = new Container().registerFactory('r', () => new TrackableAsync())
    await c.dispose()

    expect(() => c.createScope()).toThrow(/Cannot create scope from a disposed container/)
  })

  it('re-entrancy: disposer calls container.get and receives the disposal diagnostic', async () => {
    let disposerCalled = 0
    let caughtInDisposer: unknown = null
    const saved: {container?: ReturnType<typeof build>} = {}
    class Reentrant {
      async [Symbol.asyncDispose](): Promise<void> {
        disposerCalled++
        try {
          saved.container!.get('r')
        } catch (e) {
          caughtInDisposer = e
        }
      }
    }
    function build() {
      return new Container().registerFactory('r', () => new Reentrant())
    }
    const c = build()
    saved.container = c
    c.get('r')

    await c.dispose()

    expect(disposerCalled).toBe(1)
    expect(caughtInDisposer).toBeInstanceOf(Error)
    expect((caughtInDisposer as Error).message).toMatch(/Container is disposed/)
  })

  it('[Symbol.dispose] diagnoses a cached Promise', () => {
    const c = new Container().registerFactory('r', async () => new TrackableAsync())
    c.get('r')

    expect(() => c[Symbol.dispose]()).toThrow(/await using/i)
    expect(c.disposed).toBe(true)
  })

  it('[Symbol.dispose] diagnoses a cached Promise and closes other resources', () => {
    const okSync = new TrackableSync()
    const c = new Container()
      .registerFactory('async', async () => new TrackableAsync())
      .registerFactory('sync', () => okSync)

    c.get('async')
    c.get('sync')

    expect(() => c[Symbol.dispose]()).toThrow(/await using/i)
    expect(okSync.disposeCalls).toBe(1)
  })

  it('[Symbol.dispose] aggregates diagnostics for cached Promises', () => {
    const c = new Container()
      .registerFactory('a', async () => new TrackableAsync())
      .registerFactory('b', async () => new TrackableAsync())

    c.get('a')
    c.get('b')

    let caught: unknown = null
    try {
      c[Symbol.dispose]()
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(AggregateError)
    const agg = caught as AggregateError
    expect(agg.errors).toHaveLength(2)
    for (const e of agg.errors) {
      expect((e as Error).message).toMatch(/await using/i)
    }
  })
})
