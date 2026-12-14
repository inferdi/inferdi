import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {runInNewContext} from 'node:vm'
import {Container as Development} from '../src/development'
import type {Container} from '../src/production'
import {
  OrderedDisposable,
  runtimes,
  Throwing,
  TrackableAsync
} from './helpers'

class Database {
  constructor(public readonly id = 1) {}
}

class Repository {
  constructor(public readonly db: Database) {}
}

class Service {
  constructor(public readonly repository: Repository) {}
}

interface AssimilatedService {
  readonly assimilated: number
}

class ThenableService implements PromiseLike<AssimilatedService> {
  constructor(public readonly seed: number) {}

  public then<TResult1 = AssimilatedService, TResult2 = never>(
    onfulfilled?: ((value: AssimilatedService) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve({assimilated: this.seed}).then(onfulfilled, onrejected)
  }
}

class AssimilatedConsumer {
  constructor(public readonly service: AssimilatedService) {}
}

function deferred<T>(): {
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
  readonly reject: (reason: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return {promise, resolve, reject}
}

const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

describe.each(runtimes)('%s — compact async dependency graph — resolution', (_runtime, Container) => {
  it('always defers user factory code behind a native Promise', async () => {
    let calls = 0
    const c = new Container().registerAsyncFactory(
      'db',
      () => {
        calls++
        return new Database()
      },
      []
    )

    const pending = c.getAsync('db')

    expect(pending).toBeInstanceOf(Promise)
    expect(calls).toBe(0)
    await expect(pending).resolves.toBeInstanceOf(Database)
    expect(calls).toBe(1)
  })

  it(
    'preserves the zero-async continuation order',
    async () => {
      const events: string[] = []
      const c = new Container()
        .registerValue('dependency', 1)
        .registerAsyncFactory('value', (dependency) => {
          events.push(`factory:${dependency}`)
          return dependency
        }, ['dependency'])

      const pending = c.getAsync('value')
      events.push('returned')
      queueMicrotask(() => events.push('queued'))
      void pending.then(() => events.push('settled'))

      await pending
      await Promise.resolve()

      expect(events).toEqual([
        'returned',
        'factory:1',
        'queued',
        'settled'
      ])
    }
  )

  it(
    'preserves the one-async continuation order',
    async () => {
      const events: string[] = []
      const c = new Container()
        .registerAsyncFactory('dependency', () => 1, [])
        .registerAsyncFactory('value', (dependency) => {
          events.push(`factory:${dependency}`)
          return dependency
        }, ['dependency'])

      await c.getAsync('dependency')
      const pending = c.getAsync('value')
      events.push('returned')
      queueMicrotask(() => events.push('queued'))
      void pending.then(() => events.push('settled'))

      await pending
      await Promise.resolve()

      expect(events).toEqual([
        'returned',
        'queued',
        'factory:1',
        'settled'
      ])
    }
  )

  it(
    'preserves the multi-async continuation order',
    async () => {
      const events: string[] = []
      const c = new Container()
        .registerAsyncFactory('first', () => 1, [])
        .registerAsyncFactory('second', () => 2, [])
        .registerAsyncFactory('value', (first, second) => {
          events.push(`factory:${first + second}`)
          return first + second
        }, ['first', 'second'])

      await Promise.all([
        c.getAsync('first'),
        c.getAsync('second')
      ])
      const pending = c.getAsync('value')
      events.push('returned')
      queueMicrotask(() => events.push('queued'))
      void pending.then(() => events.push('settled'))

      await pending
      await Promise.resolve()

      expect(events).toEqual([
        'returned',
        'queued',
        'factory:3',
        'settled'
      ])
    }
  )

  it('injects sync and async dependencies in positional order', async () => {
    const db = new Database()
    const c = new Container()
      .registerValue('config', {url: 'postgres://localhost/app'})
      .registerAsyncFactory('db', async () => db, [])
      .registerAsyncFactory(
        'service',
        (config, resolvedDb) => ({config, resolvedDb}),
        ['config', 'db']
      )

    await expect(c.getAsync('service')).resolves.toEqual({
      config: {url: 'postgres://localhost/app'},
      resolvedDb: db
    })
  })

  it('starts independent dependencies before waiting for all of them', async () => {
    const a = deferred<number>()
    const b = deferred<number>()
    const started: string[] = []
    const c = new Container()
      .registerAsyncFactory('a', (_prelude: number) => {
        started.push('a')
        return a.promise
      }, [])
      .registerAsyncFactory('b', () => {
        started.push('b')
        return b.promise
      }, [])
      .registerAsyncFactory('sum', (av, bv) => av + bv, ['a', 'b'])

    const result = c.getAsync('sum')
    await Promise.resolve()
    await Promise.resolve()
    expect(started).toEqual(['a', 'b'])

    a.resolve(2)
    b.resolve(3)
    await expect(result).resolves.toBe(5)
  })

  it('assimilates a custom factory result thenable', async () => {
    const db = new Database()
    const events: string[] = []
    const thenable = {
      get then() {
        events.push('get then')
        return (resolve: (value: Database) => void) => {
          events.push('call then')
          resolve(db)
        }
      }
    } as unknown as PromiseLike<Database>
    const c = new Container().registerAsyncFactory('db', () => thenable, [])

    await expect(c.getAsync('db')).resolves.toBe(db)
    expect(events).toEqual(['get then', 'call then'])
  })

  it('passes an unmarked legacy Promise through by identity during injection', async () => {
    const legacy = Promise.resolve(new Database())
    let injected: Promise<Database> | undefined
    const c = new Container()
      .registerFactory('legacy', () => legacy)
      .registerAsyncFactory(
        'service',
        (value: Promise<Database>) => {
          injected = value
          return {value}
        },
        ['legacy']
      )

    const service = await c.getAsync('service')

    expect(injected).toBe(legacy)
    expect(service.value).toBe(legacy)
    expect(c.get('legacy')).toBe(legacy)
  })

  it('passes an unmarked legacy Promise through an async class by identity', async () => {
    class Holder {
      constructor(
        public readonly db: Database,
        public readonly legacy: Promise<Database>
      ) {}
    }
    const db = new Database()
    const legacy = Promise.resolve(new Database(2))
    const c = new Container()
      .registerAsyncFactory('db', async () => db, [])
      .registerFactory('legacy', () => legacy)
      .registerClass('holder', Holder, ['db', 'legacy'])

    const holder = await c.getAsync('holder')

    expect(holder.db).toBe(db)
    expect(holder.legacy).toBe(legacy)
  })

  it('applies normal await semantics to a top-level Promise-valued sync key', async () => {
    const db = new Database()
    const c = new Container().registerFactory('legacy', () => Promise.resolve(db))

    await expect(c.getAsync('legacy')).resolves.toBe(db)
  })

  it('turns synchronous factory and lookup errors into rejections', async () => {
    const factoryError = new Error('factory failed')
    const c = new Container().registerAsyncFactory('db', () => {
      throw factoryError
    }, [])

    await expect(c.getAsync('db')).rejects.toBe(factoryError)
    await expect(c.getAsync('db')).rejects.toBe(factoryError)

    await expect(
      (new Container() as unknown as {getAsync(key: string): Promise<unknown>})
        .getAsync('missing')
    ).rejects.toThrow('Key "missing" not found')
  })
})

describe.each(runtimes)('%s — compact async dependency graph — single-flight and lifetimes', (_runtime, Container) => {
  it('shares one singleton initialization across 100 callers', async () => {
    let calls = 0
    const c = new Container().registerAsyncFactory('db', async () => {
      calls++
      await Promise.resolve()
      return new Database()
    }, [])

    const values = await Promise.all(
      Array.from({length: 100}, () => c.getAsync('db'))
    )

    expect(calls).toBe(1)
    expect(new Set(values).size).toBe(1)
  })

  it('shares scoped initialization inside one scope and isolates two scopes', async () => {
    let singletonCalls = 0
    let scopedCalls = 0
    const root = new Container()
      .registerAsyncFactory('db', async () => {
        singletonCalls++
        return new Database(singletonCalls)
      }, [])
      .registerAsyncFactory('repository', async (db) => {
        scopedCalls++
        return {db, id: scopedCalls}
      }, ['db'], 'scoped')
    const a = root.createScope()
    const b = root.createScope()

    const [a1, a2, b1] = await Promise.all([
      a.getAsync('repository'),
      a.getAsync('repository'),
      b.getAsync('repository')
    ])

    expect(singletonCalls).toBe(1)
    expect(scopedCalls).toBe(2)
    expect(a1).toBe(a2)
    expect(a1).not.toBe(b1)
    expect(a1.db).toBe(b1.db)
  })

  it('runs transient initialization per resolve and leaves ownership to the caller', async () => {
    const created: TrackableAsync[] = []
    const c = new Container().registerAsyncFactory('resource', () => {
      const value = new TrackableAsync()
      created.push(value)
      return value
    }, [], 'transient')

    const [a, b] = await Promise.all([
      c.getAsync('resource'),
      c.getAsync('resource')
    ])
    await c.dispose()

    expect(created).toHaveLength(2)
    expect(a).not.toBe(b)
    expect(created.map((value) => value.asyncDisposeCalls)).toEqual([0, 0])
  })

  it('keeps a rejected singleton Promise as stable failed state', async () => {
    const error = new Error('connect failed')
    let calls = 0
    const c = new Container().registerAsyncFactory('db', async () => {
      calls++
      throw error
    }, [])

    const first = c.getAsync('db')
    const second = c.getAsync('db')

    expect(first).toBe(second)
    await expect(first).rejects.toBe(error)
    await expect(second).rejects.toBe(error)
    expect(calls).toBe(1)
  })

  it('joins a shared pending dependency through a nested scope', async () => {
    const c = new Container()
      .registerAsyncFactory('db', async () => new Database(), [])
      .registerClass('repository', Repository, ['db'])

    await expect(c.getAsync('repository')).resolves.toBeInstanceOf(Repository)
  })
})

describe.each(runtimes)('%s — compact async dependency graph — aborted preflight', (_runtime, Container) => {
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

  it('stops at a synchronous sibling error and observes an earlier async rejection', async () => {
    const asyncError = new Error('async dependency failed')
    const siblingError = new Error('sibling failed')
    const visited: string[] = []
    const gate = deferred<Database>()
    const c = new Container()
      .registerFactory('aPrelude', () => {
        visited.push('a')
        return 1
      })
      .registerAsyncFactory('a', () => {
        return gate.promise
      }, ['aPrelude'])
      .registerFactory('b', (): number => {
        visited.push('b')
        throw siblingError
      }, 'transient')
      .registerFactory('c', () => {
        visited.push('c')
        return 3
      }, 'transient')
      .registerAsyncFactory(
        'parent',
        (_a: Database, _b: number, _c: number) => 'unreachable',
        ['a', 'b', 'c'],
        'transient'
      )

    await expect(c.getAsync('parent')).rejects.toBe(siblingError)
    expect(visited).toEqual(['a', 'b'])

    gate.reject(asyncError)
    await turn()
    await turn()

    expect(rejections).toEqual([])
    await expect(c.getAsync('a')).rejects.toBe(asyncError)
    await expect(c.dispose()).rejects.toBe(asyncError)
  })

  it('observes an earlier legacy Promise without replacing its identity', async () => {
    const asyncError = new Error('legacy failed')
    const siblingError = new Error('sibling failed')
    const legacy = deferred<Database>()
    const c = new Container()
      .registerFactory('legacy', () => legacy.promise)
      .registerFactory('b', (): number => {
        throw siblingError
      }, 'transient')
      .registerAsyncFactory(
        'parent',
        (_legacy: Promise<Database>, _b: number) => 'unreachable',
        ['legacy', 'b'],
        'transient'
      )

    await expect(c.getAsync('parent')).rejects.toBe(siblingError)
    expect(c.get('legacy')).toBe(legacy.promise)

    legacy.reject(asyncError)
    await turn()
    await turn()

    expect(rejections).toEqual([])
    await expect(c.get('legacy')).rejects.toBe(asyncError)
    await expect(c.dispose()).rejects.toBe(asyncError)
  })

  it.each([1, 2])('observes undelivered sync Promises on failure with %i async positions', async count => {
    const legacy = deferred<number>()
    const failure = new Error('async dependency')
    const external = Promise.resolve(7)
    let probes = 0
    Object.defineProperty(external, 'constructor', {get() { probes++; return Promise }})
    let calls = 0
    const deps = count === 1
      ? ['legacy', 'input', 'value', 'fail'] as const
      : ['legacy', 'input', 'value', 'ok', 'fail'] as const
    const graph = new Container()
      .declareScopeInputs<{input: Promise<number>}>()
      .registerValue('value', external)
      .registerFactory('legacy', () => legacy.promise, 'transient')
      .registerAsyncFactory('ok', () => 1, [], 'transient')
      .registerAsyncFactory('fail', (): number => { throw failure }, [], 'transient')
      .registerAsyncFactory('consumer', (..._args) => ++calls, deps, 'transient')
      .createScope({input: external}).createScope()

    const pending = graph.getAsync('consumer')
    if (count === 1) legacy.reject(new Error('undelivered'))
    await expect(pending).rejects.toBe(failure)
    if (count === 2) legacy.reject(new Error('undelivered'))
    await turn()
    expect(rejections).toEqual([])
    expect([calls, probes]).toEqual([0, 0])
    await graph.dispose()
  })

  it('observes an undelivered Promise after a queued microtask and preserves the original error', async () => {
    const order: string[] = []
    const legacy = Promise.resolve(1)
    Object.defineProperty(legacy, 'constructor', {get() {
      order.push('observe')
      throw new Error('cannot subscribe')
    }})
    const error = new Error('failed join')
    const graph = new Container()
      .registerFactory('job', () => legacy, 'transient')
      .registerAsyncFactory('fail', (): number => { throw error }, [])
      .registerAsyncFactory('consumer', (_job, _fail) => 1, ['job', 'fail'], 'transient')

    await expect(graph.getAsync('fail')).rejects.toBe(error)
    const pending = graph.getAsync('consumer')
    queueMicrotask(() => order.push('queued'))
    await expect(pending).rejects.toBe(error)
    expect(order).toEqual(['queued', 'observe'])
    await expect(graph.dispose()).rejects.toBe(error)
  })

  it('does not resubscribe to joined Promises when a dependency rejects with undefined', async () => {
    const graph = new Container()
      .registerFactory('job', () => Promise.resolve(7))
      .registerAsyncFactory('fail', (): number => { throw undefined }, [])
      .registerAsyncFactory('other', () => 1, [], 'transient')
      .registerAsyncFactory('consumer', (_fail, _job, _other) => 0, ['fail', 'job', 'other'], 'transient')
    const failed = graph.getAsync('fail')
    await expect(failed).rejects.toBeUndefined()
    let probes = 0
    Object.defineProperty(failed, 'constructor', {get() { probes++; return Promise }})
    const pending = graph.getAsync('consumer')
    const joined = probes
    await expect(pending).rejects.toBeUndefined()
    expect(probes).toBe(joined)
    await expect(graph.dispose()).rejects.toBeUndefined()
  })

  it('passes a rejected sync Promise by identity after a successful wait', async () => {
    const legacy = deferred<number>()
    const sibling = deferred<number>()
    const error = new Error('early')
    const observed = legacy.promise.catch(reason => reason)
    let probes = 0
    Object.defineProperty(legacy.promise, 'constructor', {get() { probes++; return Promise }})
    const graph = new Container()
      .registerFactory('legacy', () => legacy.promise, 'transient')
      .registerAsyncFactory('sibling', () => sibling.promise, [])
      .registerAsyncFactory('consumer', (job, value) => ({job, value}), ['legacy', 'sibling'], 'transient')
    const pending = graph.getAsync('consumer')
    legacy.reject(error)
    await turn()
    sibling.resolve(2)
    const result = await pending
    expect(result.job).toBe(legacy.promise)
    expect(probes).toBe(0)
    expect(result.value).toBe(2)
    await expect(result.job).rejects.toBe(error)
    await expect(observed).resolves.toBe(error)
    await graph.dispose()
  })

  it('observes every rejected async sibling while preserving the first error', async () => {
    const firstError = new Error('first dependency failed')
    const secondError = new Error('second dependency failed')
    const first = deferred<number>()
    const second = deferred<number>()
    const c = new Container()
      .registerAsyncFactory('first', () => first.promise, [])
      .registerAsyncFactory('second', () => second.promise, [])
      .registerAsyncFactory(
        'parent',
        (_first: number, _second: number) => 'unreachable',
        ['first', 'second'],
        'transient'
      )

    const pending = c.getAsync('parent')
    first.reject(firstError)
    second.reject(secondError)

    await expect(pending).rejects.toBe(firstError)
    await turn()
    await turn()

    expect(rejections).toEqual([])
  })

  it('does not roll back or take ownership of an earlier async transient', async () => {
    const siblingError = new Error('sibling failed')
    const gate = deferred<TrackableAsync>()
    const resource = new TrackableAsync()
    let starts = 0
    const c = new Container()
      .registerAsyncFactory('a', () => {
        starts++
        return gate.promise
      }, [], 'transient')
      .registerFactory('b', (): number => {
        throw siblingError
      }, 'transient')
      .registerAsyncFactory(
        'parent',
        (_a: TrackableAsync, _b: number) => 'unreachable',
        ['a', 'b'],
        'transient'
      )

    await expect(c.getAsync('parent')).rejects.toBe(siblingError)
    gate.resolve(resource)
    await turn()
    await c.dispose()

    expect(starts).toBe(1)
    expect(resource.asyncDisposeCalls).toBe(0)
  })

  it('retries synchronous parent preflight without caching a failed parent state', async () => {
    let siblingCalls = 0
    let parentCalls = 0
    const c = new Container()
      .registerFactory('bad', (): number => {
        siblingCalls++
        throw new Error('bad dependency')
      })
      .registerAsyncFactory('parent', (_bad: number) => {
        parentCalls++
        return 'unreachable'
      }, ['bad'])

    await expect(c.getAsync('parent')).rejects.toThrow('bad dependency')
    await expect(c.getAsync('parent')).rejects.toThrow('bad dependency')

    expect(siblingCalls).toBe(2)
    expect(parentCalls).toBe(0)
  })

  it('leaves already-collected ready values untouched on aborted preflight', async () => {
    const error = new Error('sibling failed')
    const c = new Container()
      .registerValue('ready', 1)
      .registerFactory('bad', (): number => {
        throw error
      })
      .registerAsyncFactory(
        'parent',
        (_ready: number, _bad: number) => 'unreachable',
        ['ready', 'bad']
      )

    await expect(c.getAsync('parent')).rejects.toBe(error)
    expect(c.get('ready')).toBe(1)
  })

  it('keeps the original error and observes later initializations without subscribing to external Promises', async () => {
    const original = new Error('lookup failed')
    const observation = new Error('constructor failed')
    const trace: string[] = []
    const proxy = new Proxy({}, {
      getPrototypeOf() { trace.push('proxy prototype'); throw observation },
      get() { trace.push('proxy property'); throw observation }
    })
    const opaque = Promise.resolve(1)
    Object.defineProperty(opaque, 'constructor', {
      get() { trace.push('constructor'); throw observation }
    })
    const ready = {}
    const fulfilled = Promise.resolve(ready)
    Object.defineProperty(ready, 'then', {
      get() { trace.push('fulfilled then'); throw observation }
    })
    Object.defineProperty(fulfilled, 'constructor', {
      get() { trace.push('input constructor'); throw observation }
    })
    const graph = new Container()
      .registerValue('proxy', proxy)
      .registerValue('opaque', opaque)
      .declareScopeInputs<{fulfilled: Promise<object>}>()
      .registerFactory('started', () => runInNewContext('Promise.reject(new Error("cross-realm failure"))') as Promise<number>)
      .registerFactory('bad', (): number => { throw original })
      .registerAsyncFactory('consumer', (_proxy, _opaque, _fulfilled, _started, _bad) => 1,
        ['proxy', 'opaque', 'fulfilled', 'started', 'bad'], 'scoped')
    const scope = graph.createScope({fulfilled})

    await expect(scope.getAsync('consumer')).rejects.toBe(original)
    await turn()
    expect(trace).toEqual([])
    expect(rejections).toEqual([])
  })

  it('uses the origin at the read even when the failing dependency closes the scope', async () => {
    const failure = new Error('later dependency failed')
    const external = Promise.resolve(7)
    let reads = 0
    Object.defineProperty(external, 'constructor', {get() { reads++; return Promise }})
    const root = new Container()
    const scope = root.createScope().registerValue('external', external)
    const graph = scope.registerFactory('bad', (): number => {
      scope[Symbol.dispose]()
      throw failure
    }, 'transient').registerAsyncFactory('consumer', (_external, _bad) => 1, ['external', 'bad'], 'transient')

    await expect(graph.getAsync('consumer')).rejects.toBe(failure)
    expect(graph.disposed).toBe(true)
    expect(reads).toBe(0)
  })

  it('observes earlier transient and warm scoped initialization without changing their result', async () => {
    const pending = deferred<number>()
    const legacy = deferred<number>()
    const failure = new Error('later dependency failed')
    const rejected = new Error('earlier rejections')
    const root = new Container()
      .registerFactory('legacy', () => legacy.promise, 'scoped')
      .registerAsyncFactory('transient', () => pending.promise, [], 'transient')
      .registerFactory('bad', (): number => { throw failure })
      .registerAsyncFactory('consumer', (_legacy, _transient, _bad) => 1, ['legacy', 'transient', 'bad'], 'transient')
    const scope = root.createScope()
    expect(scope.get('legacy')).toBe(legacy.promise)

    await expect(scope.getAsync('consumer')).rejects.toBe(failure)
    legacy.reject(rejected)
    pending.reject(rejected)
    await turn()
    expect(rejections).toEqual([])
    await expect(scope.dispose()).rejects.toBe(rejected)
  })

  it.each([false, true])('distinguishes late value and factory registrations with scope input=%s', async withInput => {
    const external = Promise.resolve(1)
    let reads = 0
    Object.defineProperty(external, 'constructor', {get() { reads++; return Promise }})
    const lateInitialization = deferred<number>()
    const failure = new Error('later dependency failed')
    const deps = withInput ? ['input', 'lateValue', 'lateFactory', 'bad'] : ['lateValue', 'lateFactory', 'bad']
    const root = new Container().declareScopeInputs<{input: Promise<number>}>()
      .registerFactory('bad', (): number => { throw failure })
      .registerAsyncFactory('consumer', () => 1, deps as never, 'transient')
    const scope = root.createScope(withInput ? {input: external} : {})
      .registerValue('lateValue', external)
      .registerFactory('lateFactory', () => lateInitialization.promise, 'transient')

    await expect(scope.getAsync('consumer')).rejects.toBe(failure)
    lateInitialization.reject(new Error('late factory rejection'))
    await turn()
    expect(rejections).toEqual([])
    expect(reads).toBe(0)
    await scope.dispose()
    await root.dispose()
  })
})

it('leaves promises stored in local and inherited development overrides unobserved by aborted preflight', async () => {
  const failure = new Error('later dependency failed')
  const value = Promise.resolve(1)
  let reads = 0
  Object.defineProperty(value, 'constructor', {get() { reads++; return Promise }})
  const root = new Development()
    .registerFactory('scoped', () => value, 'scoped')
    .registerAsyncFactory('singleton', () => 1, [])
    .registerFactory('bad', (): number => { throw failure })
    .registerAsyncFactory('consumer', (_scope, _singleton, _bad) => 1, ['scoped', 'singleton', 'bad'], 'scoped')
    .override('singleton', 2)
  const asyncOverride = root.getAsync('singleton')
  Object.defineProperty(asyncOverride, 'constructor', {get() { reads++; return Promise }})
  const scope = root.createScope().override('scoped', value)

  for (const consumer of [scope, scope.createScope()]) {
    await expect(consumer.getAsync('consumer')).rejects.toBe(failure)
    await expect(consumer.getAsync('consumer')).rejects.toBe(failure)
  }
  expect(reads).toBe(0)
})

describe.each(runtimes)('%s — async class resolution', (_runtime, Container) => {
  it('resolves optional and rest selections in either mode and propagates that mode', async () => {
    class Optional {
      constructor(readonly value = 5, ...rest: number[]) {}
    }
    class Consumer {
      constructor(readonly input: Optional) {}
    }

    async function resolve(deps: readonly ('ready' | 'async')[]) {
      const app = new Container()
        .registerValue('ready', 2)
        .registerAsyncFactory('async', async () => 3, [])
        .registerClass('service', Optional, deps, undefined, 'lazy')
        .registerClass('consumer', Consumer, ['service'])

      const value = app.get('lazy').get()
      expect(value instanceof Promise).toBe(deps.includes('async'))
      expect((await app.getAsync('consumer')).input).toBe(await value)
      return (await value).value
    }

    await expect(resolve([])).resolves.toBe(5)
    await expect(resolve(['ready'])).resolves.toBe(2)
    await expect(resolve(['async', 'ready'])).resolves.toBe(3)
  })

  it('propagates async values through multiple class levels', async () => {
    const db = new Database()
    const c = new Container()
      .registerAsyncFactory('db', async () => db, [])
      .registerClass('repository', Repository, ['db'])
      .registerClass('service', Service, ['repository'])

    const service = await c.getAsync('service')

    expect(service).toBeInstanceOf(Service)
    expect(service.repository).toBeInstanceOf(Repository)
    expect(service.repository.db).toBe(db)
  })

  it('assimilates an async class thenable before downstream injection', async () => {
    const c = new Container()
      .registerAsyncFactory('seed', async () => 1, [])
      .registerClass('service', ThenableService, ['seed'])
      .registerClass('consumer', AssimilatedConsumer, ['service'])

    const service = await c.getAsync('service')
    const consumer = await c.getAsync('consumer')

    expect(service).toEqual({assimilated: 1})
    expect(service).not.toBeInstanceOf(ThenableService)
    expect(consumer.service).toBe(service)
  })

  it('shares a pending singleton in a diamond graph without a false cycle', async () => {
    let sharedCalls = 0
    const c = new Container()
      .registerAsyncFactory('shared', async () => {
        sharedCalls++
        return new Database()
      }, [])
      .registerAsyncFactory('left', (shared) => ({shared, side: 'left'}), ['shared'])
      .registerAsyncFactory('right', (shared) => ({shared, side: 'right'}), ['shared'])
      .registerAsyncFactory('top', (left, right) => ({left, right}), ['left', 'right'])

    const top = await c.getAsync('top')

    expect(sharedCalls).toBe(1)
    expect(top.left.shared).toBe(top.right.shared)
  })

  it('accepts a synchronous Lazy singleton dependency', async () => {
    const c = new Container()
      .registerClass('db', Database, [], 'singleton', 'dbLazy')
      .registerAsyncFactory('holder', (lazy) => ({lazy}), ['dbLazy'])

    const holder = await c.getAsync('holder')

    expect(holder.lazy.get()).toBe(c.get('db'))
  })

  it('defers an async-propagated class behind AsyncLazy', async () => {
    let calls = 0
    const c = new Container()
      .registerAsyncFactory('db', async () => {
        calls++
        return new Database()
      }, [])
      .registerClass(
        'repository',
        Repository,
        ['db'],
        'singleton',
        'repositoryLazy'
      )

    const wrapper = c.get('repositoryLazy')

    expect(calls).toBe(0)
    const pending = wrapper.get()
    expect(pending).toBeInstanceOf(Promise)
    await expect(pending).resolves.toBeInstanceOf(Repository)
    expect(calls).toBe(1)
  })

  it('does not synthesize a runtime marker for a conservative sync union branch', () => {
    const c = new Container()
      .registerValue('localDb', new Database())
      .registerAsyncFactory('remoteDb', async () => new Database(2), [])
    const selected = 'localDb' as 'localDb' | 'remoteDb'
    const unsafe = c as unknown as {
      registerClass(
        key: string,
        Ctor: new (...args: unknown[]) => unknown,
        deps: (string | symbol)[],
        kind: 'singleton',
        lazyKey: string
      ): void
    }

    unsafe.registerClass(
      'repository',
      Repository as unknown as new (...args: unknown[]) => unknown,
      [selected],
      'singleton',
      'repositoryLazy'
    )

    expect(c.has('repository')).toBe(true)
    expect(c.has('repositoryLazy')).toBe(true)
    const wrapper = (c as unknown as {
      get(key: string): {get(): Repository | Promise<Repository>}
    }).get('repositoryLazy')
    const repository = wrapper.get()

    expect(repository).toBeInstanceOf(Repository)
    expect(repository).not.toBeInstanceOf(Promise)
  })

  it('uses the async runtime branch for a conservative mixed companion', async () => {
    let calls = 0
    const c = new Container()
      .registerValue('localDb', new Database())
      .registerAsyncFactory('remoteDb', async () => {
        calls++
        return new Database(2)
      }, [])
    const selected = 'remoteDb' as 'localDb' | 'remoteDb'
    const mixed = c.registerClass(
      'repository',
      Repository,
      [selected],
      'singleton',
      'repositoryLazy'
    )
    const wrapper = mixed.get('repositoryLazy')

    expect(calls).toBe(0)
    const repository = wrapper.get()
    expect(repository).toBeInstanceOf(Promise)
    await expect(repository).resolves.toBeInstanceOf(Repository)
    expect(calls).toBe(1)
  })
})

describe.each(runtimes)('%s — AsyncLazy companions', (_runtime, Container) => {
  it('injects a lazy async factory into a synchronous consumer without starting it', async () => {
    class Holder {
      constructor(
        public readonly lazy: {get: () => Promise<Database>}
      ) {}
    }
    let calls = 0
    const c = new Container()
      .registerAsyncFactory('db', async () => {
        calls++
        return new Database()
      }, [], undefined, 'dbLazy')
      .registerClass('holder', Holder, ['dbLazy'])

    const wrapper = c.get('dbLazy')
    const holder = c.get('holder')

    expect(calls).toBe(0)
    expect(holder.lazy).not.toBe(wrapper)
    await expect(holder.lazy.get()).resolves.toBeInstanceOf(Database)
    expect(calls).toBe(1)
  })

  it('preserves native Promise identity and singleton single-flight', async () => {
    const gate = deferred<Database>()
    let calls = 0
    const c = new Container().registerAsyncFactory('db', () => {
      calls++
      return gate.promise
    }, [], undefined, 'dbLazy')
    const wrapper = c.get('dbLazy')

    const first = wrapper.get()
    const second = wrapper.get()

    expect(first).toBe(second)
    expect(calls).toBe(0)
    await Promise.resolve()
    expect(calls).toBe(1)

    const db = new Database()
    gate.resolve(db)
    await expect(first).resolves.toBe(db)
    expect(wrapper.get()).toBe(first)
  })

  it('keeps a rejected singleton Promise behind the wrapper', async () => {
    const error = new Error('connect failed')
    let calls = 0
    const c = new Container().registerAsyncFactory('db', async () => {
      calls++
      throw error
    }, [], undefined, 'dbLazy')
    const wrapper = c.get('dbLazy')

    const first = wrapper.get()
    const second = wrapper.get()

    expect(first).toBe(second)
    await expect(first).rejects.toBe(error)
    expect(wrapper.get()).toBe(first)
    expect(calls).toBe(1)
  })

  it('isolates scoped targets and shares one initialization per captured scope', async () => {
    let calls = 0
    const root = new Container().registerAsyncFactory('db', async () => {
      return new Database(++calls)
    }, [], 'scoped', 'dbLazy')
    const firstScope = root.createScope()
    const firstWrapper = firstScope.get('dbLazy')
    const firstPending = firstWrapper.get()
    const samePending = firstWrapper.get()
    const secondScope = root.createScope()
    const secondPending = secondScope.get('dbLazy').get()

    expect(firstPending).toBe(samePending)
    const [first, same, second] = await Promise.all([
      firstPending,
      samePending,
      secondPending
    ])
    expect(first).toBe(same)
    expect(first).not.toBe(second)
    expect(calls).toBe(2)
  })

  it('runs transient targets per call and leaves them caller-owned', async () => {
    const resources: TrackableAsync[] = []
    const c = new Container().registerAsyncFactory('resource', async () => {
      const resource = new TrackableAsync()
      resources.push(resource)
      return resource
    }, [], 'transient', 'resourceLazy')
    const wrapper = c.get('resourceLazy')

    const [first, second] = await Promise.all([
      wrapper.get(),
      wrapper.get()
    ])
    await c.dispose()

    expect(first).not.toBe(second)
    expect(resources).toHaveLength(2)
    expect(resources.map((resource) => resource.asyncDisposeCalls)).toEqual([0, 0])
  })

  it('keeps the first child scope captured after a second child is created', async () => {
    let calls = 0
    const root = new Container().registerAsyncFactory(
      'db',
      async () => new Database(++calls),
      [],
      'scoped',
      'dbLazy'
    )
    const firstScope = root.createScope()
    const firstWrapper = firstScope.get('dbLazy')
    const secondScope = root.createScope()

    const first = await firstWrapper.get()
    const second = await secondScope.get('dbLazy').get()

    expect(first.id).toBe(1)
    expect(second.id).toBe(2)
    expect(await firstWrapper.get()).toBe(first)
  })

  it('does not start a target when disposed before the first lazy access', async () => {
    let calls = 0
    const c = new Container().registerAsyncFactory('db', async () => {
      calls++
      return new Database()
    }, [], undefined, 'dbLazy')
    expect(c.get('dbLazy')).toHaveProperty('get')

    await c.dispose()

    expect(calls).toBe(0)
  })

  it('waits for initialization started through AsyncLazy during disposal', async () => {
    const gate = deferred<TrackableAsync>()
    const resource = new TrackableAsync()
    const c = new Container().registerAsyncFactory(
      'resource',
      () => gate.promise,
      [],
      undefined,
      'resourceLazy'
    )
    const initialization = c.get('resourceLazy').get()
    const disposal = c.dispose()

    gate.resolve(resource)

    await expect(initialization).resolves.toBe(resource)
    await expect(disposal).resolves.toBeUndefined()
    expect(resource.asyncDisposeCalls).toBe(1)
  })

  it.each(['singleton', 'scoped'] as const)(
    'disposes a resolved %s target through its owning container',
    async (kind) => {
      const resource = new TrackableAsync()
      const root = new Container().registerAsyncFactory(
        'resource',
        async () => resource,
        [],
        kind,
        'resourceLazy'
      )
      const owner = kind === 'scoped' ? root.createScope() : root

      await owner.get('resourceLazy').get()
      await owner.dispose()

      expect(resource.asyncDisposeCalls).toBe(1)
    }
  )
})

describe.each(runtimes)('%s — compact async dependency graph — PromiseLike reentrancy', (_runtime, Container) => {
  it.each(['singleton', 'scoped'] as const)(
    'writes the pending %s Promise before reading the result thenable',
    async (kind) => {
      let calls = 0
      let reentrant: Promise<{readonly id: number}> | undefined
      let c!: {getAsync(key: 'value'): Promise<{readonly id: number}>}
      const root = new Container().registerAsyncFactory(
        'value',
        () => {
          calls++
          const value = {id: calls}
          return {
            get then() {
              reentrant = c.getAsync('value')
              return (resolve: (result: {readonly id: number}) => void) => resolve(value)
            }
          }
        },
        [],
        kind
      )
      c = kind === 'scoped' ? root.createScope() : root

      const first = c.getAsync('value')
      const value = await first

      expect(reentrant).toBe(first)
      expect(await reentrant!).toBe(value)
      expect(calls).toBe(1)
    }
  )

  it('writes the pending Promise before a one-async result thenable is read', async () => {
    let calls = 0
    let reentrant: Promise<{readonly id: number}> | undefined
    let c!: {getAsync(key: 'value'): Promise<{readonly id: number}>}
    const root = new Container()
      .registerAsyncFactory('dependency', () => 1, [])
      .registerAsyncFactory('value', () => {
        const value = {id: ++calls}

        return {
          get then() {
            reentrant = c.getAsync('value')
            return (resolve: (result: {readonly id: number}) => void) => resolve(value)
          }
        }
      }, ['dependency'])
    c = root

    const first = c.getAsync('value')
    const value = await first

    expect(reentrant).toBe(first)
    expect(await reentrant!).toBe(value)
    expect(calls).toBe(1)
  })

  it('starts fresh async transient preflights during deferred execution, including via lazy', async () => {
    let calls = 0
    const nested: Promise<number>[] = []
    const graph = new Container()
      .registerFactory('id', () => ++calls, 'transient')
      .registerAsyncFactory('task', (id): number => {
        if (id === 1) nested.push(graph.get('lazy').get())
        if (id === 2) nested.push(graph.getAsync('task'))
        return id
      }, ['id'], 'transient', 'lazy')
    const first = graph.getAsync('task')
    await expect(first).resolves.toBe(1)
    await expect(nested[0]).resolves.toBe(2)
    await expect(nested[1]).resolves.toBe(3)
    expect(calls).toBe(3)
    await graph.dispose()
  })

  it('starts a second transient initialization on controlled reentry', async () => {
    let calls = 0
    let reentrant: Promise<{readonly id: number}> | undefined
    let c!: {getAsync(key: 'value'): Promise<{readonly id: number}>}
    const build = () => new Container().registerAsyncFactory(
      'value',
      () => {
        const id = ++calls
        const value = {id}
        return {
          get then() {
            if (id === 1) {
              reentrant = c.getAsync('value')
            }
            return (resolve: (result: {readonly id: number}) => void) => resolve(value)
          }
        }
      },
      [],
      'transient'
    )
    c = build()

    const first = c.getAsync('value')
    const firstValue = await first
    expect(reentrant).toBeDefined()
    const secondValue = await reentrant!

    expect(reentrant).not.toBe(first)
    expect(firstValue).not.toBe(secondValue)
    expect(calls).toBe(2)
  })

  it('caches a throwing then getter for singleton and retries it for transient', async () => {
    const error = new Error('then getter failed')
    let singletonCalls = 0
    const singleton = new Container().registerAsyncFactory('value', () => {
      singletonCalls++
      return Object.defineProperty({}, 'then', {
        get() {
          throw error
        }
      }) as PromiseLike<unknown>
    }, [])

    await expect(singleton.getAsync('value')).rejects.toBe(error)
    await expect(singleton.getAsync('value')).rejects.toBe(error)
    expect(singletonCalls).toBe(1)

    let transientCalls = 0
    const transient = new Container().registerAsyncFactory('value', () => {
      transientCalls++
      return Object.defineProperty({}, 'then', {
        get() {
          throw error
        }
      }) as PromiseLike<unknown>
    }, [], 'transient')

    await expect(transient.getAsync('value')).rejects.toBe(error)
    await expect(transient.getAsync('value')).rejects.toBe(error)
    expect(transientCalls).toBe(2)
  })
})

describe.each(runtimes)('%s — async scope resolution and disposal', (_runtime, Container) => {
  it('propagates scope inputs into nested async graphs with isolated scoped values', async () => {
    class RequestContext {
      constructor(public readonly id: string) {}
    }
    class Session {
      constructor(public readonly request: RequestContext, public readonly sequence: number) {}
    }
    class RequestService {
      constructor(public readonly session: Session) {}
    }
    const request = new RequestContext('request-1')
    let calls = 0
    const root = new Container()
      .declareScopeInputs<{request: RequestContext}>()
      .registerAsyncFactory(
        'session',
        async (input) => new Session(input, ++calls),
        ['request'],
        'scoped'
      )
      .registerClass('service', RequestService, ['session'], 'scoped')
    const scope = root.createScope({request})
    const nested = scope.createScope()

    const first = await scope.getAsync('service')
    const second = await nested.getAsync('service')

    expect(first).not.toBe(second)
    expect(first.session).not.toBe(second.session)
    expect(first.session.request).toBe(request)
    expect(second.session.request).toBe(request)
    expect(calls).toBe(2)
  })

  it('has() sees async keys without starting them and forgets them on disposal', async () => {
    let calls = 0
    const c = new Container().registerAsyncFactory('db', async () => {
      calls++
      return new Database()
    }, [])

    expect(c.has('db')).toBe(true)
    expect(calls).toBe(0)
    await c.dispose()
    expect(c.has('db')).toBe(false)
    expect(calls).toBe(0)
  })

  it('waits for a pending owned initialization and disposes its result', async () => {
    const gate = deferred<TrackableAsync>()
    const resource = new TrackableAsync()
    const c = new Container().registerAsyncFactory('resource', () => gate.promise, [])
    const initialization = c.getAsync('resource')
    const disposal = c.dispose()

    expect(resource.asyncDisposeCalls).toBe(0)
    gate.resolve(resource)

    await expect(initialization).resolves.toBe(resource)
    await expect(disposal).resolves.toBeUndefined()
    expect(resource.asyncDisposeCalls).toBe(1)
  })

  it('surfaces the same rejected owned initialization again during disposal', async () => {
    const error = new Error('connect failed')
    const c = new Container().registerAsyncFactory('resource', async () => {
      throw error
    }, [])

    await expect(c.getAsync('resource')).rejects.toBe(error)
    await expect(c.dispose()).rejects.toBe(error)
  })

  it('reports a shared async dependency failure once during disposal', async () => {
    const error = new Error('connect failed')
    const c = new Container()
      .registerAsyncFactory('dependency', async (): Promise<Database> => {
        throw error
      }, [])
      .registerAsyncFactory('dependent', async (dependency: Database) => {
        return dependency
      }, ['dependency'])

    await expect(c.getAsync('dependent')).rejects.toBe(error)
    await expect(c.dispose()).rejects.toBe(error)
  })

  it('preserves distinct rejected initialization errors with equal messages', async () => {
    const firstError = new Error('connect failed')
    const secondError = new Error('connect failed')
    const c = new Container()
      .registerAsyncFactory('first', async (): Promise<Database> => {
        throw firstError
      }, [])
      .registerAsyncFactory('second', async (): Promise<Database> => {
        throw secondError
      }, [])

    await Promise.allSettled([
      c.getAsync('first'),
      c.getAsync('second')
    ])
    const error = await c.dispose().catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(AggregateError)
    expect((error as AggregateError).errors).toEqual([
      secondError,
      firstError
    ])
  })

  it('supports Symbol.asyncDispose and await using for owned async resources', async () => {
    const explicit = new TrackableAsync()
    const c = new Container()
      .registerAsyncFactory('resource', async () => explicit, [])
    await c.getAsync('resource')
    await c[Symbol.asyncDispose]()
    expect(explicit.asyncDisposeCalls).toBe(1)

    const block = new TrackableAsync()
    {
      await using scope = new Container()
        .registerAsyncFactory('resource', async () => block, [])
      await scope.getAsync('resource')
    }
    expect(block.asyncDisposeCalls).toBe(1)
  })

  it('preserves LIFO and resolved-instance de-duplication for declarative async resources', async () => {
    const log: string[] = []
    const shared = new OrderedDisposable('A', log)
    const c = new Container()
      .registerAsyncFactory('a', async () => shared, [])
      .registerFactory('sync', () => new OrderedDisposable('S', log))
      .registerAsyncFactory('b', async () => new OrderedDisposable('B', log), [])
      .registerAsyncFactory('aAlias', async () => shared, [])

    await c.getAsync('a')
    c.get('sync')
    await c.getAsync('b')
    await c.getAsync('aAlias')
    await c.dispose()

    expect(log).toEqual(['B', 'S', 'A'])
  })

  it('keeps dependencies alive when the last async service is an alias', async () => {
    const log: string[] = []
    const c = new Container()
      .registerAsyncFactory('dependency', () => new OrderedDisposable('dependency', log), [])
      .registerAsyncFactory('consumer', (dependency: OrderedDisposable) => ({
        dependency,
        dispose: () => { log.push('consumer') }
      }), ['dependency'])
      .registerAsyncFactory('alias', (dependency: OrderedDisposable) => dependency, ['dependency'])

    const consumer = c.getAsync('consumer')
    const alias = c.getAsync('alias')
    const closing = c.dispose()

    expect((await consumer).dependency).toBe(await alias)
    await closing
    expect(log).toEqual(['consumer', 'dependency'])
  })

  it('aggregates declarative async teardown failures without skipping resources', async () => {
    const ok = new TrackableAsync()
    const c = new Container()
      .registerAsyncFactory('first', async () => new Throwing('first failed'), [])
      .registerAsyncFactory('ok', async () => ok, [])
      .registerAsyncFactory('second', async () => new Throwing('second failed'), [])

    await c.getAsync('first')
    await c.getAsync('ok')
    await c.getAsync('second')

    const error = await c.dispose().catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(AggregateError)
    expect((error as AggregateError).errors.map((reason: Error) => reason.message)).toEqual([
      'second failed',
      'first failed'
    ])
    expect(ok.asyncDisposeCalls).toBe(1)
  })

})

describe('development async graph diagnostics and overrides', () => {
  const Container = Development

  it.each([{invalid: [undefined]}, {invalid: Array(1)}])('rejects invalid positional keys before committing a registration', ({invalid}) => {
    class Optional {
      constructor(readonly value = 5) {}
    }
    const c = new Container().registerValue('n', 1)
    expect(() => Reflect.apply(c.registerClass, c, ['service', Optional, invalid, undefined, 'lazy']))
      .toThrow(/Invalid dependency key at position 0: "undefined"/)
    expect(() => Reflect.apply(c.registerAsyncFactory, c, ['service', () => 1, invalid, undefined, 'lazy']))
      .toThrow(/Invalid dependency key at position 0: "undefined"/)
    expect(c.has('service')).toBe(false)
    expect(c.has('lazy')).toBe(false)
    expect(c.registerClass('service', Optional, ['n']).get('service').value).toBe(1)
  })

  it('skips overridden sync Promises when a joined dependency fails', async () => {
    const external = Promise.resolve(7)
    let probes = 0
    Object.defineProperty(external, 'constructor', {get() { probes++; return Promise }})
    const error = new Error('failed join')
    const root = new Development()
      .registerFactory('job', () => Promise.resolve(1), 'scoped')
      .registerAsyncFactory('ready', () => 1, [])
      .registerAsyncFactory('fail', (): number => { throw error }, [], 'transient')
      .registerAsyncFactory('consumer', (_ready, _job, _fail) => 1, ['ready', 'job', 'fail'], 'transient')
      .override('ready', 2)
    const scope = root.createScope().override('job', external).createScope()
    await expect(scope.getAsync('consumer')).rejects.toBe(error)
    expect(probes).toBe(0)
    await scope.dispose()
    await root.dispose()
  })

  it('detects a fresh synchronous preflight cycle from a deferred transient', async () => {
    let nested = false
    const graph = new Development()
      .registerFactory('id', (): number => {
        if (nested) return graph.get('id')
        return 1
      }, 'transient')
      .registerAsyncFactory('task', (_id): Promise<number> => {
        nested = true
        return graph.get('lazy').get()
      }, ['id'], 'transient', 'lazy')
    await expect(graph.getAsync('task')).rejects.toThrow(/SYNC_CYCLE/)
  })

  it('tracks adoption through a nested transient and an AsyncLazy wrapper', async () => {
    const graph = new Development()
      .registerAsyncFactory('task', (): Promise<number> => graph.get('lazy').get(), [], 'transient')
      .registerAsyncFactory('cached', (): Promise<number> => graph.getAsync('task'), [], 'scoped', 'lazy')
      .createScope()
    await expect(graph.getAsync('cached')).rejects.toThrow(/PROMISE_WAIT_CYCLE/)
    await expect(graph.dispose()).rejects.toThrow(/PROMISE_WAIT_CYCLE/)
  })

  it('detects a declared async cycle during synchronous preflight', async () => {
    const c = new Container() as unknown as {
      registerAsyncFactory(
        key: string,
        factory: (...args: unknown[]) => unknown,
        deps: string[]
      ): unknown
      getAsync(key: string): Promise<unknown>
    }

    c.registerAsyncFactory('a', (b) => b, ['b'])
    c.registerAsyncFactory('b', (a) => a, ['a'])

    await expect(c.getAsync('a')).rejects.toThrow(/"b" was planned as synchronous/)
    await expect(c.getAsync('b')).rejects.toThrow(
      /Circular dependency detected: "b" -> "a" -> "b"/
    )
  })

  it('rejects a cold async scoped dependency captured by a cast singleton', async () => {
    const root = new Container()
      .registerAsyncFactory('requestDb', async () => new Database(), [], 'scoped')
    const scope = root.createScope()
    const unsafe = scope as unknown as {
      registerAsyncFactory(
        key: string,
        factory: (...args: unknown[]) => unknown,
        deps: string[],
        kind: 'singleton'
      ): void
      getAsync(key: string): Promise<unknown>
    }

    unsafe.registerAsyncFactory('bad', (db) => db, ['requestDb'], 'singleton')

    await expect(unsafe.getAsync('bad')).rejects.toThrow(
      /Singleton "bad" cannot depend on scoped "requestDb"/
    )
  })

  it('rejects a warmed scoped async dependency captured by a cast singleton', async () => {
    const root = new Container()
      .registerAsyncFactory('requestDb', async () => new Database(), [], 'scoped')
    const scope = root.createScope()
    await scope.getAsync('requestDb')
    const unsafe = scope as unknown as {
      registerAsyncFactory(
        key: string,
        factory: (...args: unknown[]) => unknown,
        deps: string[],
        kind: 'singleton'
      ): void
      getAsync(key: string): Promise<unknown>
    }

    unsafe.registerAsyncFactory('bad', (db) => db, ['requestDb'], 'singleton')

    await expect(unsafe.getAsync('bad')).rejects.toThrow(/cannot depend on scoped "requestDb"/)
  })

  it('retains strict lifetime defense after a cast bypass', () => {
    class Holder {
      constructor(
        public readonly lazy: {get: () => Promise<Database>}
      ) {}
    }
    const c = new Container().registerAsyncFactory(
      'db',
      async () => new Database(),
      [],
      'transient',
      'dbLazy'
    )
    const unsafe = c as unknown as {
      registerClass(
        key: string,
        Ctor: new (lazy: {get: () => Promise<Database>}) => Holder,
        deps: string[],
        kind: 'singleton'
      ): {get(key: string): Holder}
    }
    const registered = unsafe.registerClass('holder', Holder, ['dbLazy'], 'singleton')

    expect(() => registered.get('holder')).toThrow(
      /Singleton "holder" cannot depend on lazy companion "dbLazy" for transient "db"/
    )
  })

  it('observes target overrides before or after wrapper creation', async () => {
    const beforeMock = new Database(1)
    let beforeCalls = 0
    const before = new Container()
      .registerAsyncFactory('db', async () => {
        beforeCalls++
        return new Database(2)
      }, [], undefined, 'dbLazy')
      .override('db', beforeMock)

    await expect(before.get('dbLazy').get()).resolves.toBe(beforeMock)
    expect(beforeCalls).toBe(0)

    const afterMock = new Database(3)
    let afterCalls = 0
    const after = new Container().registerAsyncFactory('db', async () => {
      afterCalls++
      return new Database(4)
    }, [], undefined, 'dbLazy')
    const wrapper = after.get('dbLazy')
    after.override('db', afterMock)

    await expect(wrapper.get()).resolves.toBe(afterMock)
    expect(afterCalls).toBe(0)
  })

  it('leaves an issued wrapper unchanged when its companion key is overridden', async () => {
    const original = new Database(1)
    const replacement = new Database(2)
    const c = new Container().registerAsyncFactory(
      'db',
      async () => original,
      [],
      undefined,
      'dbLazy'
    )
    const issued = c.get('dbLazy')

    c.override('dbLazy', {get: async () => replacement})

    await expect(issued.get()).resolves.toBe(original)
    await expect(c.get('dbLazy').get()).resolves.toBe(replacement)
  })

  it('rejects an async lazy read after the captured scope is disposed', async () => {
    const root = new Container().registerAsyncFactory(
      'db',
      async () => new Database(),
      [],
      'scoped',
      'dbLazy'
    )
    const scope = root.createScope()
    const wrapper = scope.get('dbLazy')
    await scope.dispose()

    await expect(wrapper.get()).rejects.toThrow(/Container is disposed/)
    await root.dispose()
  })

  it('preserves the runtime marker and external ownership through ready override', async () => {
    class Holder {
      constructor(public readonly db: TrackableAsync) {}
    }
    const mock = new TrackableAsync()
    const c = new Container()
      .registerAsyncFactory('db', async () => mock, [])
      .override('db', mock)
      .registerClass('dependent', Holder, ['db'])

    await expect(c.getAsync('dependent')).resolves.toMatchObject({db: mock})
    await c.dispose()

    expect(mock.asyncDisposeCalls).toBe(0)
  })

  it('requires a child to override a scoped async registration', async () => {
    const mock = new Database()
    const root = new Container()
      .registerAsyncFactory('requestDb', async () => new Database(2), [], 'scoped')
    expect(() => root.override('requestDb' as never, mock)).toThrow(/Cannot override scoped/)
    const child = root.createScope().override('requestDb', mock)
    const first = child.getAsync('requestDb')
    expect(child.getAsync('requestDb')).toBe(first)
    await expect(first).resolves.toBe(mock)
  })

  it('diagnoses sync disposal even after an owned async resource is fulfilled', async () => {
    const resource = new TrackableAsync()
    const c = new Container().registerAsyncFactory('resource', async () => resource, [])

    await c.getAsync('resource')

    expect(() => c[Symbol.dispose]()).toThrow(/cached a Promise from an async factory/)
    expect(resource.asyncDisposeCalls).toBe(0)
  })

  it('rejects registration on a disposed container', async () => {
    const c = new Container()
    await c.dispose()

    expect(() => c.registerAsyncFactory('db', async () => new Database(), []))
      .toThrow(/Cannot register on a disposed container/)
  })
})
