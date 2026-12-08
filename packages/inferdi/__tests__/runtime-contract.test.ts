import {runInNewContext} from 'node:vm'
import {describe, expect, it} from 'vitest'
import {Container as Root} from '../src/index'
import {Container as Production, type Lifetime, type Module, type ScopeInputMap, type Spec, type WithRequirements} from '../src/production'
import {Container as Development} from '../src/development'
import {Container as Testing} from '../src/testing'
import {runtimes, TrackableSync} from './helpers'

it.each(['ordinary Promise factory', 'commented async arrow'] as const)(
  'preserves Promise adoption timing and probes for %s in both runtimes', async form => {
    async function trace(Container: typeof Production | typeof Development) {
      const events: string[] = []
      const resource = {
        get then() {
          events.push('then probe')
          return undefined
        }
      }
      const factory = form === 'ordinary Promise factory'
        ? () => {
            events.push('factory')
            return Promise.resolve().then(() => resource)
          }
        : async /* factory */ () => {
            events.push('factory')
            await Promise.resolve()
            return resource
          }
      const root = new Container().registerAsyncFactory('source', factory, [])
      const graph = root.registerAsyncFactory('alias', () => root.getAsync('source'), [])
      const work = graph.getAsync('alias')
      expect(graph.getAsync('alias')).toBe(work)
      void work.then(value => {
        expect(value).toBe(resource)
        events.push('published')
      })
      for (let i = 0; i < 10; i++) {
        await Promise.resolve()
        events.push('tick ' + i)
      }
      await graph.dispose()
      return events
    }
    expect(await trace(Development)).toEqual(await trace(Production))
  }
)

describe.each(runtimes)('%s application contract', (_name, Container) => {
  it('reads named interface outputs and supplies exact inputs through a nested module', async () => {
    interface RequestData {id: string}
    interface Reply {id: string}
    type Inputs = ScopeInputMap<{request: RequestData}>
    type Outputs = Inputs & {reply: WithRequirements<Spec<Reply, 'scoped'>, 'request'>}
    const module: Module<{}, Outputs> = view => view
      .declareScopeInputs<{request: RequestData}>()
      .registerFactory('reply', reader => ({
        id: reader.get('request').id, status: 200
      }), ['request'], 'scoped')

    await using root = new Container().use(view => view.use(module))
    await using scope = root.createScope({request: {id: 'request'}})
    expect(scope.get('reply')).toEqual({id: 'request', status: 200})
    expect(scope.get('reply')).toBe(scope.get('reply'))
  })

  it.each([undefined, 'scoped', 'transient'] satisfies (Lifetime | undefined)[])(
    'resolves registrations with an optional lifetime of %s', async lifetime => {
      const option: Lifetime | undefined = lifetime
      class Consumer {
        constructor(readonly value: number) {}
      }

      await using root = new Container()
        .registerValue<'config', number>('config', 3)
        .registerClass('class', Consumer, ['config'], option)
        .registerFactory('factory', reader => new Consumer(reader.get('config')), ['config'], option)
        .registerAsyncFactory('async', value => new Consumer(value), ['config'], option)
      await using first = root.createScope()
      await using second = root.createScope()

      const sync = first.get('class')
      const selected = first.get('factory')
      const async = first.getAsync('async')
      expect([sync.value, selected.value, (await async).value]).toEqual([3, 3, 3])
      expect(second.get('class') === sync).toBe(option === undefined)
      expect(second.get('factory') === selected).toBe(option === undefined)
      expect(second.getAsync('async') === async).toBe(option === undefined)
      expect(first.getAsync('async') === async).toBe(option !== 'transient')
    }
  )

  it('lets the engine probe an opaque initialization result once', async () => {
    const probes: PropertyKey[] = []
    const result = new Proxy({}, {
      get(target, key, receiver) {
        probes.push(key)
        return Reflect.get(target, key, receiver)
      },
      getOwnPropertyDescriptor(target, key) {
        probes.push('descriptor')
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
      getPrototypeOf(target) {
        probes.push('prototype')
        return Reflect.getPrototypeOf(target)
      }
    })
    const root = new Container().registerAsyncFactory('opaque', () => result, [])
    const pending = root.getAsync('opaque')
    expect(root.getAsync('opaque')).toBe(pending)
    const value = await pending
    expect(value === result).toBe(true)
    expect(probes).toEqual(['then'])
    await root.dispose()
  })

  it('uses the live chain and preserves branch-local state after cache hits', async () => {
    const service = Symbol('service')
    const events: string[] = []
    const root = new Container()
      .registerValue('empty', undefined)
      .declareScopeInputs<{request: {id: number}}>()
      .registerFactory('requestId', (r) => r.get('request').id, ['request'], 'scoped')
      .registerFactory('transient', () => ({}), 'transient', 'lazy')
    const left = root.createScope({request: {id: 1}})
    const right = root.createScope({request: {id: 2}})
    const leaf = left.createScope()
    expect(leaf.get('empty')).toBeUndefined()
    expect(leaf.get('requestId')).toBe(1)
    expect(right.get('requestId')).toBe(2)
    expect(leaf.has(service)).toBe(false)
    expect(leaf.has('late')).toBe(false)

    root.registerValue('late', 'visible')
    const local = left.registerFactory(service, (owner) => {
      expect(owner).not.toBeInstanceOf(Container)
      expect(owner.get('empty')).toBeUndefined()
      return {dispose: () => events.push('left')}
    })
    const other = right.registerFactory(service, () => ({
      dispose: () => events.push('right')
    }))
    expect(leaf.has('late')).toBe(true)
    expect(leaf.get('late' as never)).toBe('visible')
    expect(leaf.has(service)).toBe(true)
    expect(leaf.get(service as never)).toBe(local.get(service))
    expect(local.get(service)).not.toBe(other.get(service))
    const lazy = leaf.get('lazy')
    expect(lazy).not.toBe(leaf.get('lazy'))
    expect(lazy.get()).not.toBe(lazy.get())

    await leaf.dispose()
    expect(events).toEqual([])
    await Promise.all([left.dispose(), right.dispose()])
    expect(events).toEqual(['left', 'right'])
    await root.dispose()
  })

  it('preserves module and resolver identities and resolves only demanded sync deps', async () => {
    const phases: string[] = []
    const promised = Promise.resolve({id: 2})
    const root = new Container().registerFactory('legacy', () => promised)
      .registerFactory('unused', () => { phases.push('unused'); return true })
      .use((view) => {
        view.use((nested) => {
          expect(nested).toBe(view)
          return nested
        })
        return view.registerFactory('selected', (r) => r, ['legacy', 'unused'])
          .registerFactory('moduleReader', (r) => r)
      })
      .registerFactory('second', (r) => r, ['legacy', 'unused'])
      .registerFactory('closure', (r) => r, 'transient')
    expect(root.get('selected')).toBe(root.get('selected'))
    expect(root.get('selected')).not.toBe(root.get('second'))
    expect(root.get('closure')).not.toBeInstanceOf(Container)
    expect(root.get('closure')).toBe(root.get('moduleReader'))
    expect(root.get('selected').get).not.toBe(root.get('moduleReader').get)
    expect(root.get('selected').has).not.toBe(root.get('moduleReader').has)
    expect(root.get('selected').get('legacy')).toBe(promised)
    expect(root.getAsync('legacy')).toBe(promised)
    expect(phases).toEqual([])
    await root.dispose()
  })

  it('classifies and captures the same value of an accessor-backed dependency tuple', async () => {
    class Service {
      constructor(readonly value: number) {}
    }
    let reads = 0
    const keys: readonly ['sync' | 'async'] = ['sync']
    Object.defineProperty(keys, 0, {
      get: () => (++reads === 1 ? 'sync' : 'async')
    })
    const root = new Container().registerValue('sync', 1)
      .registerAsyncFactory('async', () => 2, [])
      .registerClass('service', Service, keys)
    expect((await root.getAsync('service')).value).toBe(1)
    expect(reads).toBe(1)
    await root.dispose()
  })

  it('finishes an already-started scoped initialization and releases its resource after ancestor teardown', async () => {
    let finish!: (value: TrackableSync) => void
    const gate = new Promise<TrackableSync>((resolve) => { finish = resolve })
    const resource = new TrackableSync()
    let starts = 0
    const root = new Container().registerAsyncFactory('request', () => {
      starts++
      return gate
    }, [], 'scoped')
    const scope = root.createScope()
    const pending = scope.getAsync('request')
    expect(scope.getAsync('request')).toBe(pending)
    await Promise.resolve()
    expect(starts).toBe(1)

    await root.dispose()
    expect(scope.disposed).toBe(false)
    expect(resource.disposeCalls).toBe(0)

    const closing = scope.dispose()
    finish(resource)
    await expect(pending).resolves.toBe(resource)
    await closing
    expect(resource.disposeCalls).toBe(1)
  })

  it('keeps an in-progress scoped creation when a transient closes an intermediate scope', async () => {
    const root = new Container()
      .registerFactory('dependency', () => {
        middle[Symbol.dispose]()
        return 1
      }, 'transient')
    const middle = root.createScope()
    const leaf = middle.createScope()
      .registerFactory('service', (r) => Object.assign(new TrackableSync(), {value: r.get('dependency')}), 'scoped')
    const resource = leaf.get('service')

    expect(middle.disposed).toBe(true)
    expect(resource.value).toBe(1)
    expect(resource.disposeCalls).toBe(0)
    await leaf.dispose()
    expect(resource.disposeCalls).toBe(1)
    await root.dispose()
  })

  it('disposes cached consumers after a later resolution closes their captured lookup scope', async () => {
    const provider = new Container().registerValue('first', 1).registerValue('second', 2)
    const lookup = provider.createScope()
    const first = new Container().registerFactory('resource', () => {
      expect(lookup.get('first')).toBe(1)
      return new TrackableSync()
    })
    const second = new Container().registerAsyncFactory('resource', () => {
      expect(lookup.get('second')).toBe(2)
      lookup[Symbol.dispose]()
      return new TrackableSync()
    }, [])

    const firstResource = first.get('resource')
    const secondResource = await second.getAsync('resource')
    expect(lookup.disposed).toBe(true)
    await first.dispose()
    await second.dispose()
    expect(firstResource.disposeCalls).toBe(1)
    expect(secondResource.disposeCalls).toBe(1)
    await provider.dispose()
  })

  it.each([1, 2])('retains the owner of an in-progress resolution across a closed ancestor %i scopes away', async depth => {
    const lookup = new Container().registerValue('dependency', 1)
    let closeRoot!: () => void
    const root = new Container().registerAsyncFactory('resource', () => {
      expect(lookup.get('dependency')).toBe(1)
      closeRoot()
      return new TrackableSync()
    }, [], 'scoped')
    closeRoot = () => root[Symbol.dispose]()
    const child = root.createScope()
    const scope = depth === 1 ? child : child.createScope()
    const resource = await scope.getAsync('resource')

    expect(root.disposed).toBe(true)
    expect(scope.disposed).toBe(false)
    await scope.dispose()
    await child.dispose()
    expect(resource.disposeCalls).toBe(1)
    await lookup.dispose()
  })

  it.each(['returned', 'declared'] as const)('uses the actual then for a %s initialization Promise', async edge => {
    let second!: Promise<number>
    const graph = new Container()
      .registerAsyncFactory('first', () => second, [])
      .registerAsyncFactory('second', value => value + 1, ['first'])
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let reads = 0
    const first = graph.getAsync('first')
    const installThen = (promise: Promise<number>) => Object.defineProperty(promise, 'then', {
      configurable: true,
      get() {
        reads++
        return (resolve: (value: number) => void) => gate.then(() => resolve(41))
      }
    })
    if (edge === 'declared') installThen(first)
    second = graph.getAsync('second')
    if (edge === 'returned') installThen(second)
    expect(graph.getAsync('second')).toBe(second)

    // Let adoption begin while the custom then still waits on an independent gate.
    await Promise.resolve()
    await Promise.resolve()
    release()
    expect(await first).toBe(edge === 'returned' ? 41 : 42)
    expect(await second).toBe(42)
    expect(reads).toBe(1)
    Reflect.deleteProperty(edge === 'returned' ? second : first, 'then')
    await graph.dispose()
  })

  it('lets a caller-owned async transient adopt a cached initialization', async () => {
    let pending!: Promise<TrackableSync>
    const graph = new Container()
      .registerAsyncFactory('cached', () => new TrackableSync(), [])
      .registerAsyncFactory('alias', () => pending, [], 'transient')
    pending = graph.getAsync('cached')
    const alias = graph.getAsync('alias')

    expect(alias).not.toBe(pending)
    const resource = await pending
    await expect(alias).resolves.toBe(resource)
    await graph.dispose()
    expect(resource.disposeCalls).toBe(1)
  })

  it('calls factory and module callbacks without a receiver and preserves restricted readers', async () => {
    const actual: unknown[] = []
    const root = new Container().registerValue('value', 1)
      .registerFactory('closure', function (this: void, reader) {
        actual.push(this)
        return reader
      })
      .registerFactory('selected', function (this: void, reader) {
        actual.push(this)
        return reader
      }, ['value'], 'transient')
      .registerAsyncFactory('async', function (this: void, value) {
        actual.push(this)
        return value
      }, ['value'])
      .use(function (this: void, module) {
        actual.push(this)
        return module.registerFactory('moduleReader', (reader) => reader)
      })

    const closure = root.get('closure')
    expect(closure).toBe(root.get('moduleReader'))
    expect(closure).not.toHaveProperty('dispose')
    const {get, getAsync, has} = closure
    expect(get('value')).toBe(1)
    expect(await getAsync('value')).toBe(1)
    expect(has('value')).toBe(true)
    const selected = root.get('selected')
    expect(root.get('selected')).toBe(selected)
    expect(selected).not.toHaveProperty('getAsync')
    const {get: getSelected} = selected
    expect(getSelected('value')).toBe(1)
    expect(await root.getAsync('async')).toBe(1)
    expect(actual).toEqual([undefined, undefined, undefined, undefined, undefined])
    await expect(root.dispose()).resolves.toBeUndefined()
  })

  it('snapshots enumerable own inputs on supported objects', async () => {
    const token = Symbol('token')
    class Own {
      [token] = 1

      get inherited(): number {
        throw new Error('inherited getter must not run')
      }
    }
    Object.defineProperty(Own.prototype, 'inherited', {enumerable: true})
    const root = new Container().declareScopeInputs<{input: number; [token]: number}>()
    const own = new Own()
    Object.defineProperty(own, 'input', {get() { throw new Error('hidden getter must not run') }})
    // The omitted input stays available for provisioning in a nested scope.
    const ownScope = root.createScope(own as Pick<Own, typeof token>)
    expect(ownScope.get(token)).toBe(1)
    const provisioned = ownScope.createScope({input: 8})
    expect(provisioned.get('input')).toBe(8)
    const nullPrototype = root.createScope(Object.setPrototypeOf({input: 2}, null) as {input: number})
    expect(nullPrototype.get('input')).toBe(2)
    expect(nullPrototype.has('input')).toBe(false)
    const foreign: {input: number} = runInNewContext('({input: 3})')
    const foreignScope = root.createScope(foreign)
    expect(foreignScope.get('input')).toBe(3)
    const masked = Object.setPrototypeOf({input: 4}, {input: 0, constructor: Object})
    const maskedScope = root.createScope(masked as {input: number})
    expect(maskedScope.get('input')).toBe(4)
    const shadowed = Object.setPrototypeOf({input: 5}, {input: 0})
    const shadowedScope = root.createScope(shadowed as {input: number})
    expect(shadowedScope.get('input')).toBe(5)
    const callableScope = root.createScope(Object.assign(() => {}, {input: 6}))
    expect(callableScope.get('input')).toBe(6)

    let reads = 0
    const scope = root.createScope({get input() { return ++reads }})
    const child = scope.createScope()
    const withUndefined = Reflect.apply(scope.createScope, scope, [undefined]) as typeof child
    expect(child.get('input')).toBe(1)
    expect(withUndefined.get('input')).toBe(1)
    expect(scope.get('input')).toBe(1)
    expect(reads).toBe(1)
    await Promise.all([provisioned, nullPrototype, foreignScope, maskedScope, shadowedScope, callableScope, child, withUndefined]
      .map((branch) => branch.dispose()))
    await Promise.all([ownScope.dispose(), scope.dispose()])
    await root.dispose()
  })

  it('resolves transitively scoped services and their companions inside a child', async () => {
    class Result {
      constructor(readonly value: number) {}
    }
    let runs = 0
    const root = new Container()
      .registerFactory('scoped', () => ++runs, 'scoped')
      .registerClass('sync', Result, ['scoped'], 'transient')
      .registerFactory('read', r => r.get('scoped'), ['scoped'], 'transient', 'readLazy')
      .registerAsyncFactory('remote', value => value * 10, ['read'], 'scoped', 'remoteLazy')
      .registerClass('async', Result, ['remote'], 'transient')
    const first = root.createScope()
    const second = root.createScope()
    const syncLazy = first.get('readLazy')
    const asyncLazy = first.get('remoteLazy')
    expect(runs).toBe(0)
    expect(first.get('sync').value).toBe(1)
    expect(syncLazy.get()).toBe(1)
    expect(asyncLazy.get()).toBe(first.getAsync('remote'))
    expect((await first.getAsync('async')).value).toBe(10)
    expect((await second.getAsync('async')).value).toBe(20)
    expect(runs).toBe(2)
    await first.dispose()
    await second.dispose()
    await root.dispose()
  })

  it('reads fixed dependencies across tuple alternatives and defaults lazy factories to singleton', async () => {
    const required = Symbol('required')
    function build(deps: readonly ['first', typeof required] | readonly [typeof required, 'second']) {
      return new Container()
        .registerValue('first', 1)
        .registerValue('second', 2)
        .registerValue(required, {port: 80})
        .registerFactory('fromTuple', r => r.get(required), deps, undefined, 'tupleLazy')
        .registerFactory('fromClosure', r => r.get(required), undefined, 'closureLazy')
    }
    for (const root of [build(['first', required]), build([required, 'second'])]) {
      const child = root.createScope()
      expect(child.get('tupleLazy').get()).toBe(root.get(required))
      expect(child.get('closureLazy').get()).toBe(root.get(required))
      expect(root.get('fromTuple')).toBe(root.get('fromClosure'))
      await child.dispose()
      await root.dispose()
    }
  })

  it('keeps async invocation order, exact promises, aliases and ownership through teardown', async () => {
    const phases: string[] = []
    const legacy = Promise.resolve(42)
    const shared = {[Symbol.dispose]() { phases.push('dispose shared') }}
    const external = {[Symbol.dispose]() { phases.push('dispose external') }}
    let ready!: () => void
    const pending = new Promise<void>((resolve) => { ready = resolve })
    class Service {
      constructor(readonly a: typeof shared, readonly b: Promise<number>, readonly c: typeof shared) {
        phases.push('class')
      }
      [Symbol.dispose]() { phases.push('dispose class') }
    }
    const root = new Container()
      .registerValue('external', external)
      .registerFactory('legacy', () => { phases.push('legacy'); return legacy })
      .registerAsyncFactory('a', async () => { phases.push('a'); await pending; return shared }, [], 'singleton', 'lazyA')
      .registerAsyncFactory('c', () => { phases.push('c'); return shared }, [])
      .registerClass('service', Service, ['a', 'legacy', 'c'])
    const child = root.createScope()
    const lazy = child.get('lazyA')
    expect(phases).toEqual([])
    const service = child.getAsync('service')
    expect(service).toBe(root.getAsync('service'))
    expect(lazy.get()).toBe(root.getAsync('a'))
    expect(phases).toEqual(['legacy'])
    const a = root.getAsync('a')
    const closing = root.dispose()
    expect(root.dispose()).toBe(closing)
    expect(root.disposed).toBe(true)
    await child.dispose()
    await Promise.resolve()
    expect(phases).toEqual(['legacy', 'a', 'c'])
    ready()
    const instance = await service
    expect(instance.a).toBe(shared)
    expect(instance.b).toBe(legacy)
    expect(instance.c).toBe(await a)
    await closing
    expect(phases).toEqual(['legacy', 'a', 'c', 'class', 'dispose class', 'dispose shared'])
  })

  it('retries a synchronous preflight failure and retains an asynchronous rejection', async () => {
    const initial = new Error('preflight')
    const rejection = new Error('factory')
    let calls = 0
    const root = new Container()
      .registerFactory('dependency', () => {
        if (++calls === 1) throw initial
        return 2
      })
      .registerAsyncFactory('retry', (value: number) => value * 2, ['dependency'])
      .registerAsyncFactory('rejection', () => { throw rejection }, [])
    await expect(root.getAsync('retry')).rejects.toBe(initial)
    await expect(root.getAsync('retry')).resolves.toBe(4)
    const failed = root.getAsync('rejection')
    await expect(failed).rejects.toBe(rejection)
    expect(root.getAsync('rejection')).toBe(failed)
    await expect(root.dispose()).rejects.toBe(rejection)
    await expect(root.dispose()).resolves.toBeUndefined()
  })

  it('caches a scoped async failure through its class and lazy paths while sibling scopes succeed', async () => {
    class Service extends TrackableSync {
      constructor(readonly value: number) { super() }
    }

    const failure = new Error('tenant is unavailable')
    const calls: string[] = []
    const root = new Container().declareScopeInputs<{tenant: 'bad' | 'good'}>()
      .registerAsyncFactory('config', (tenant) => {
        calls.push(tenant)
        if (tenant === 'bad') throw failure
        return 7
      }, ['tenant'], 'scoped')
      .registerClass('service', Service, ['config'], 'scoped', 'serviceLazy')
    const bad = root.createScope({tenant: 'bad'})
    const good = root.createScope({tenant: 'good'})
    const leaf = good.createScope()
    const lazy = bad.get('serviceLazy')
    expect(calls).toEqual([])

    const rejected = lazy.get()
    expect(bad.getAsync('service')).toBe(rejected)
    const pending = good.getAsync('service')
    expect(good.get('serviceLazy').get()).toBe(pending)
    const nested = leaf.getAsync('service')
    expect(nested).not.toBe(pending)

    const [result, service, childService] = await Promise.all([
      rejected.catch((reason: unknown) => reason), pending, nested
    ])
    expect(result).toBe(failure)
    expect(bad.getAsync('service')).toBe(rejected)
    expect(childService).not.toBe(service)
    expect([service.value, childService.value]).toEqual([7, 7])
    expect(calls).toEqual(['bad', 'good', 'good'])

    await expect(bad.dispose()).rejects.toBe(failure)
    await bad.dispose()
    expect(service.disposeCalls).toBe(0)
    await leaf.dispose()
    expect(childService.disposeCalls).toBe(1)
    expect(service.disposeCalls).toBe(0)
    await good.dispose()
    await root.dispose()
    expect(service.disposeCalls).toBe(1)
  })

  it('passes a pending Promise-valued scope input through a declarative async factory by identity', async () => {
    const resource = new TrackableSync()
    let provide!: (value: TrackableSync) => void
    const input = new Promise<TrackableSync>(resolve => { provide = resolve })
    const root = new Container().declareScopeInputs<{input: Promise<TrackableSync>}>()
      .registerAsyncFactory('capture', (value) => ({value}), ['input'], 'scoped')
    const scope = root.createScope({input})
    const initializing = scope.getAsync('capture')
    const result = await Promise.race([
      initializing,
      new Promise<null>(resolve => setImmediate(() => resolve(null)))
    ])
    provide(resource)

    expect(result?.value).toBe(input)
    expect(scope.getAsync('capture')).toBe(initializing)
    await scope.dispose()
    await root.dispose()
    expect(resource.disposeCalls).toBe(0)
  })

  it('snapshots and inherits an own enumerable __proto__ scope input', async () => {
    const root = new Container().declareScopeInputs<{['__proto__']: {id: number}; unset: undefined}>()
      .registerFactory('id', input => input.get('__proto__').id, ['__proto__'], 'scoped')
      .registerAsyncFactory('snapshot', (proto, unset) => [proto, unset], ['__proto__', 'unset'], 'scoped')
    const value = {id: 7}
    const inputs = {['__proto__']: value}
    const scope = root.createScope(inputs)
    inputs.__proto__ = {id: 8}
    const child = scope.createScope({unset: undefined})

    expect(Object.getPrototypeOf(inputs)).toBe(Object.prototype)
    expect(Object.getPrototypeOf(child)).toBe(Container.prototype)
    expect(scope.get('__proto__')).toBe(value)
    expect(child.get('__proto__')).toBe(value)
    expect(child.get('id')).toBe(7)
    expect(await child.getAsync('snapshot')).toEqual([value, undefined])
    expect(child.has('__proto__')).toBe(false)
    await child.dispose()
    await scope.dispose()
    await root.dispose()
  })

  it('preserves the original error and completed registrations when a nested module throws', async () => {
    const failure = new Error('nested setup failed')
    const root = new Container().registerValue('seed', 1)
    let thrown: unknown
    try {
      root.use(view => {
        view.use((inner): typeof inner => {
          inner.registerValue('completed', 2)
          throw failure
        })
        return view
      })
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBe(failure)
    expect(root.has('completed')).toBe(true)
    const app = root.use(view => view.registerFactory('next', reader => reader.get('seed') + 1))
    const scope = app.createScope()
    expect(scope.get('next')).toBe(2)
    await scope.dispose()
    await root.dispose()
  })
})

describe('production entry', () => {
  it('is the source root and omits the override capability', () => {
    expect(Root).toBe(Production)
    expect(new Production()).not.toHaveProperty('override')
  })
})

describe('development resolution diagnostics', () => {
  it('requires an open child to acquire lazy companions with visible scope requirements', async () => {
    class Label {
      constructor(readonly value: number) {}
    }
    let runs = 0
    const root = new Development()
      .registerFactory('local', () => ++runs, 'scoped', 'localLazy')
      .registerAsyncFactory('remote', () => ++runs, [], 'scoped', 'remoteLazy')
      .registerFactory('selected', reader => reader.get('localLazy'), ['localLazy'], 'transient')
      .registerFactory('forwarded', reader => reader.get('selected'), ['selected'], 'transient', 'forwardedLazy')
      .registerClass('label', Label, ['remote'], 'transient', 'labelLazy')

    expect(() => root.get('localLazy' as never)).toThrow(/SCOPE_REQUIRED.*\n[\s\S]*"localLazy"/)
    await expect(root.getAsync('remoteLazy' as never)).rejects.toThrow(/SCOPE_REQUIRED.*\n[\s\S]*"remoteLazy"/)
    expect(() => root.get('forwardedLazy' as never)).toThrow(/Scope requirement\s+"forwarded"[\s\S]*"selected"[\s\S]*"localLazy"[\s\S]*"local"/)
    expect(() => root.get('labelLazy' as never)).toThrow(/Scope requirement\s+"label"[\s\S]*"remote"/)
    expect(runs).toBe(0)

    const scope = root.createScope().createScope()
    const local = scope.get('forwardedLazy')
    const remote = scope.get('labelLazy')
    expect(runs).toBe(0)
    expect(local.get().get()).toBe(1)
    expect((await remote.get()).value).toBe(2)
    await scope.dispose()
    await root.dispose()
  })

  it('defers targets with no visible scope requirement at lazy acquisition', async () => {
    class Pair {
      constructor(readonly first: number, readonly second: number) {}
    }
    const root = new Development()
      .registerFactory('singleton', () => 1, 'singleton', 'singletonLazy')
      .registerAsyncFactory('transient', () => 2, [], 'transient', 'transientLazy')
      .registerFactory('source', () => 1, 'transient')
      .registerClass('pair', Pair, ['source', 'source'], 'transient', 'pairLazy')
      .declareScopeInputs<{input: number}>()
      .registerClass('unavailable', Pair, ['input', 'singleton'], 'transient', 'unavailableLazy')
    expect(root.get('singletonLazy').get()).toBe(1)
    expect(await root.get('transientLazy').get()).toBe(2)
    expect(root.get('pairLazy').get()).toEqual(new Pair(1, 1))
    expect(root.get('unavailableLazy' as never)).toHaveProperty('get', expect.any(Function))
    const scope = root.createScope({input: 3})
    expect(scope.get('unavailableLazy').get()).toEqual(new Pair(3, 1))
    await scope.dispose()
    await root.dispose()
  })

  it('shares the testing constructor and carries override through a module', () => {
    expect(Testing).toBe(Development)
    const c = new Testing().registerFactory('port', () => 80)
      .use((module) => module.registerFactory('address', (r) => `:${r.get('port')}`))
    c.override('port', 81)
    expect(c.get('address')).toBe(':81')
  })

  it('checks warmed scoped and input reads from a captured scope', () => {
    const root = new Development().declareScopeInputs<{input: number}>()
      .registerFactory('short', () => 1, 'scoped')
    const scope = root.createScope({input: 2})
    expect(scope.get('short')).toBe(1)
    const graph = root.registerFactory('fromCache', () => scope.get('short'))
      .registerFactory('fromInput', () => scope.get('input'))
      .registerFactory('allowed', () => scope.get('short'), 'transient')
    expect(() => graph.get('fromCache')).toThrow(/Singleton "fromCache" cannot depend on scoped "short"/)
    expect(() => graph.get('fromInput')).toThrow(/Singleton "fromInput" cannot depend on scoped "input"/)
    expect(graph.get('allowed')).toBe(1)
  })

  it('validates sync access to declarative async services cold, warm and overridden', async () => {
    const root = new Development().registerAsyncFactory('value', () => 1, [])
    const child = root.createScope().override('value', 2)
    expect(() => child.get('value' as never)).toThrow(/requires getAsync/)
    expect(() => root.get('value' as never)).toThrow(/requires getAsync/)
    expect(await root.getAsync('value')).toBe(1)
    expect(() => root.get('value' as never)).toThrow(/requires getAsync/)
    expect(await child.getAsync('value')).toBe(2)
  })

  it('isolates synchronous preflight and deferred preludes across concurrent async initializations', async () => {
    let release!: () => void
    const barrier = new Promise<void>((resolve) => { release = resolve })
    const base = new Development().registerFactory('short', () => 1, 'scoped')
      .registerAsyncFactory('barrier', () => barrier, [])
    const scope = base.createScope()
    expect(scope.get('short')).toBe(1)
    const root = base.registerAsyncFactory('unsafe', (_: void) => scope.get('short'), ['barrier'] as const)
      .registerAsyncFactory('safe', (_: void) => 2, ['barrier'] as const)
      .registerAsyncFactory('allowed', (_: void) => scope.get('short'), ['barrier'] as const, 'scoped')
    const first = root.getAsync('unsafe')
    const second = root.getAsync('safe')
    const third = root.createScope().getAsync('allowed')
    release()
    await expect(first).rejects.toThrow(/Singleton "unsafe" cannot depend on scoped "short"/)
    await expect(second).resolves.toBe(2)
    await expect(third).resolves.toBe(1)
  })

  it('rejects new reads of a cached scoped async service after its registration owner closes', async () => {
    let finish!: (value: number) => void
    const gate = new Promise<number>((resolve) => { finish = resolve })
    const root = new Development().registerAsyncFactory('request', () => gate, [], 'scoped')
    const scope = root.createScope()
    const pending = scope.getAsync('request')
    expect(() => scope.get('request' as never)).toThrow(/requires getAsync/)
    await root.dispose()
    expect(() => scope.get('request' as never)).toThrow(/Ancestor container is disposed \(key: "request"\)/)
    await expect(scope.getAsync('request')).rejects.toThrow(/Ancestor container is disposed \(key: "request"\)/)
    finish(1)
    await expect(pending).resolves.toBe(1)
    await expect(scope.getAsync('request')).rejects.toThrow(/Ancestor container is disposed \(key: "request"\)/)
    await scope.dispose()
  })
})

describe.each(runtimes)('%s additional contract paths', (_name, Container) => {
  it('passes late synchronous dependencies through async positional plans', async () => {
    class Service {
      constructor(readonly dependency: number, readonly input: Promise<number>) {}
    }
    const root = new Container().declareScopeInputs<{input: Promise<number>}>()
      .registerAsyncFactory('async', () => 1, [])
      .registerClass('class', Service, ['async', 'input'], 'scoped')
      .registerAsyncFactory('lateReader', (late: number) => late, ['late'] as never, 'scoped')
    const parent = root.createScope()
    const ready = parent.registerValue('late', 2)
    const input = Promise.resolve(3)
    const leaf = ready.createScope({input})

    expect(await leaf.getAsync('lateReader')).toBe(2)
    const service = await leaf.getAsync('class')
    expect(service.dependency).toBe(1)
    expect(service.input).toBe(input)
    await leaf.dispose()
    await parent.dispose()
    await root.dispose()
  })

  it('resolves the same scoped key through a sibling during creation', () => {
    let alternate!: () => number
    const root = new Container()
      .declareScopeInputs<{id: number}>()
      .registerFactory('branch', (r) => r.get('id') === 1 ? alternate() : 2, ['id'], 'scoped')
    const first = root.createScope({id: 1})
    const second = root.createScope({id: 2})
    alternate = () => second.get('branch')
    expect(first.get('branch')).toBe(2)
    expect(second.get('branch')).toBe(2)
  })
  it('keeps resolver reads independent in concurrent Promise-valued factories', async () => {
    let release!: () => void
    const barrier = new Promise<void>((resolve) => { release = resolve })
    const graph = new Container()
      .registerValue('a', 1)
      .registerValue('b', 2)
      .registerFactory('first', async (r) => { await barrier; return r.get('a') }, ['a'])
      .registerFactory('second', async (r) => { await barrier; return r.get('b') }, ['b'])
    const one = graph.get('first')
    const two = graph.get('second')
    release()
    await expect(Promise.all([one, two])).resolves.toEqual([1, 2])
    await graph.dispose()
  })

  it('propagates an async prerequisite failure to a consumer of the same join', async () => {
    const failure = new Error('initialization failed')
    const root = new Container().registerAsyncFactory('gate', () => 1, [])
    await root.getAsync('gate')

    let read!: () => Promise<number>
    const graph = root
      .registerAsyncFactory('failure', (): number => { throw failure }, [])
      .registerAsyncFactory('consumer', () => read(), ['gate'])
      .registerAsyncFactory('join', (_failure, consumer) => consumer, ['failure', 'consumer'])
    read = () => graph.getAsync('join')
    const join = read()
    const consumer = graph.getAsync('consumer')
    const results = await Promise.allSettled([join, consumer])
    expect(results).toEqual([
      {status: 'rejected', reason: failure},
      {status: 'rejected', reason: failure}
    ])
    await expect(graph.dispose()).rejects.toBe(failure)
  })

  it('resolves a diamond graph through a deferred consumer', async () => {
    let finish!: (value: number) => void
    const input = new Promise<number>(resolve => { finish = resolve })
    let start!: () => Promise<number>
    const root = new Container()
      .registerAsyncFactory('input', () => input, [])
      .registerAsyncFactory('left', value => value + 1, ['input'])
      .registerAsyncFactory('right', value => value + 1, ['input'])
      .registerAsyncFactory('sum', (left, right) => left + right, ['left', 'right'])
      .registerAsyncFactory('consumer', () => start(), [])
    start = () => root.getAsync('sum')
    const result = root.getAsync('consumer')
    const sum = start()
    await Promise.resolve()
    finish(1)
    await expect(result).resolves.toBe(4)
    await expect(sum).resolves.toBe(4)
    await root.dispose()
  })

  it('joins three async positions and preserves empty child provisioning', async () => {
    const root = new Container().declareScopeInputs<{request: object}>()
      .registerAsyncFactory('a', () => 1, [])
      .registerAsyncFactory('b', () => 2, [])
      .registerAsyncFactory('c', () => 3, [])
      .registerAsyncFactory('total', (a: number, b: number, c: number) => a + b + c, ['a', 'b', 'c'])
    const external = {}
    const branch = root.createScope({request: external})
    const nested = branch.createScope({})
    expect(nested.get('request')).toBe(external)
    expect(await nested.getAsync('total')).toBe(6)
    await nested.dispose()
    await branch.dispose()
    await root.dispose()
  })
})

describe('development resolver and mutation diagnostics', () => {
  it.each([
    ['class', (root: Development) => root.registerClass('bad', 1 as never, [], 'singleton', 'lazy')],
    ['factory', (root: Development) => root.registerFactory('bad', 1 as never, 'singleton', 'lazy')],
    ['async factory', (root: Development) => root.registerAsyncFactory('bad', 1 as never, [], 'singleton', 'lazy')]
  ] as const)('rejects a non-callable %s before publishing its key or companion', (_kind, register) => {
    const root = new Development()
    expect(() => register(root)).toThrow(/bad/)
    expect(root.has('bad')).toBe(false)
    expect(root.has('lazy')).toBe(false)
    expect(root.registerFactory('bad', () => 1, 'singleton', 'lazy').get('lazy').get()).toBe(1)
  })

  it.each([
    ['class', (root: Development) => root.registerClass('bad', Object, '' as never, 'singleton', 'lazy')],
    ['async factory', (root: Development) => root.registerAsyncFactory('bad', () => 1, '' as never, 'singleton', 'lazy')]
  ] as const)('rejects a non-array dependency tuple for %s before publishing either key', (_kind, register) => {
    const root = new Development()
    expect(() => register(root)).toThrow(/dependenc/i)
    expect(root.has('bad')).toBe(false)
    expect(root.has('lazy')).toBe(false)
    expect(root.registerAsyncFactory('bad', () => 1, [], 'singleton', 'lazy').has('lazy')).toBe(true)
  })

  it('preserves the outer module guard when a nested module failure is caught', async () => {
    const failure = new Error('inner module failed')
    const root = new Development()
    root.use(view => {
      expect(() => view.use((inner): typeof inner => { throw failure })).toThrow(failure)
      expect(() => root.createScope()).toThrow(/outside modules/i)
      return view
    })

    const scope = root.createScope()
    await scope.dispose()
    await root.dispose()
  })

  it('preflights late ancestor claims against branch registrations and input snapshots', async () => {
    class Service {
      constructor(readonly value: number) {}
    }
    const token = Symbol('token')
    const root = new Development()
    const first = root.declareScopeInputs<{input: number}>().createScope({input: 1})
    const second = root.createScope().registerValue(token, 'local')
    const child = second.createScope()
    first.registerValue(token, 'sibling')

    expect(() => root.registerAsyncFactory('input', () => 'wrong', []))
      .toThrow(/descendant registration or scope input/)
    expect(() => root.registerClass('fresh', Object, [], 'singleton', token))
      .toThrow(/descendant registration or scope input/)
    expect(root.has('fresh')).toBe(false)
    expect(child.get(token)).toBe('local')
    expect(first.registerClass('service', Service, ['input'], 'scoped').get('service').value).toBe(1)

    await first.dispose()
    await second.dispose()
    expect(root.registerValue(token, 2).get(token)).toBe(2)
    expect(root.registerValue('input', 'now free').get('input')).toBe('now free')
    await child.dispose()
    await root.dispose()
  })

  it('checks both keys of scoped registrations before recording a claim', async () => {
    const root = new Development()
    root.registerValue('rootValue', 1)
    expect(() => root.registerValue('rootValue', 2)).toThrow(/already registered/)
    const owning = root.createScope()
    expect(() => owning.registerValue('rootValue', 'shadow')).toThrow(/already registered/)
    expect(() => owning.registerFactory('same', () => 1, 'scoped', 'same' as never))
      .toThrow(/both use "same"/)

    const scoped = owning.registerAsyncFactory('remote', () => 1, [], 'scoped', 'localLazy')
    expect(() => root.registerValue('localLazy', 'shadow')).toThrow(/descendant/)
    expect(await scoped.get('localLazy').get()).toBe(1)
    await scoped.dispose()
    expect(root.registerValue('localLazy', 'free').get('localLazy')).toBe('free')
    await root.dispose()
  })

  it('releases descendant claims when the intermediate scope closes', async () => {
    const root = new Development()
    const middle = root.createScope()
    const left = middle.createScope().registerValue('local', 1)
    const right = middle.createScope().registerValue('local', 2)
    expect(() => root.registerValue('local', 'root')).toThrow(/descendant/)
    await left.dispose()
    expect(() => root.registerValue('local', 'root')).toThrow(/descendant/)
    expect(right.get('local')).toBe(2)
    await middle.dispose()
    expect(root.registerValue('local', 'root').get('local')).toBe('root')
    expect(right.disposed).toBe(false)
    expect(() => right.get('local')).toThrow(/Ancestor container is disposed \(key: "local"\)/)
    await right.dispose()
    await root.dispose()
  })

  it('checks positional dependency keys and keeps the companion free on failure', () => {
    const root = new Development()
    expect(() => root.registerClass('invalid', Object, [1] as never, 'transient', 'lazy'))
      .toThrow(/Invalid dependency key at position 0/)
    expect(root.has('invalid')).toBe(false)
    expect(root.has('lazy')).toBe(false)
  })

  it('preflights registration keys after a dependency tuple accessor mutates the graph', () => {
    class Service {
      constructor(readonly dependency: number) {}
    }
    const root = new Development().registerValue('dependency', 1)
    const deps: readonly ['dependency'] = ['dependency']
    Object.defineProperty(deps, 0, {
      get() {
        root.registerValue('service', 'installed from accessor')
        return 'dependency'
      }
    })

    expect(() => root.registerClass('service', Service, deps, 'singleton', 'serviceLazy'))
      .toThrow(/service.*already registered/i)
    expect(root.has('service')).toBe(true)
    expect(root.has('serviceLazy')).toBe(false)
  })

  it('guards graph mutations after ancestor teardown', async () => {
    class Service {
      constructor(readonly value: number) {}
    }
    const root = new Development().registerAsyncFactory('input', () => 1, [], 'scoped')
    const scope = root.createScope()
    await scope.getAsync('input')
    await root.dispose()

    expect(() => scope.registerClass('service', Service, ['input'], 'scoped'))
      .toThrow(/ancestor container is disposed/i)
    expect(() => scope.createScope()).toThrow(/ancestor container is disposed/i)
    await scope.dispose()
  })

  it.each([null, 123, 'text', true])('rejects non-object scope inputs (%j)', async (inputs) => {
    const root = new Development().declareScopeInputs<{input: number}>()
    expect(() => Reflect.apply(root.createScope, root, [inputs]))
      .toThrow(/Invalid scope inputs: createScope\(\) expects an object/)
    const child = root.createScope({input: 1})
    expect(child.get('input')).toBe(1)
    await child.dispose()
    await root.dispose()
  })

  it('detects disposal during input getters', async () => {
    const root = new Development().declareScopeInputs<{input: number}>()
    const child = root.createScope()
    expect(() => child.createScope({get input() { root[Symbol.dispose](); return 2 }}))
      .toThrow(/ancestor container is disposed/i)
    await child.dispose()

    const next = new Development().declareScopeInputs<{input: number}>()
    expect(() => next.createScope({get input() { next[Symbol.dispose](); return 2 }}))
      .toThrow(/Cannot create scope from a disposed container/)
  })

  it('preflights provisioning after a getter registers a colliding key through an older alias', async () => {
    const root = new Development()
    const declared = root.declareScopeInputs<{optionalPart: string; request: string}>()
    expect(() => declared.createScope({
      optionalPart: 'prepared',
      get request() {
        root.registerValue('request', 'registered from getter')
        return 'request input'
      }
    })).toThrow(/request.*already registered/i)

    expect(root.has('request')).toBe(true)
    expect(root.registerValue('optionalPart', 'free').get('optionalPart')).toBe('free')
    await root.dispose()
  })

  it('checks __proto__ input collisions like other string keys', async () => {
    const root = new Development().declareScopeInputs<{['__proto__']: string}>()
    const scope = root.createScope({['__proto__']: 'input'})
    expect(() => Reflect.apply(scope.createScope, scope, [{['__proto__']: 'repeat'}])).toThrow(/KEY_COLLISION/)
    expect(() => Reflect.apply(root.registerValue, root, ['__proto__', 'registered'])).toThrow(/KEY_COLLISION/)
    expect(scope.get('__proto__')).toBe('input')
    await scope.dispose()
    await root.dispose()
  })

  it('rejects invalid writes atomically', async () => {
    const input = Symbol('input')
    const root = new Development().registerValue('known', undefined)
      .declareScopeInputs<{[input]: undefined; extra: string}>()
      .registerFactory('short', () => 1, 'scoped')
    expect(root.get('known')).toBeUndefined()
    expect(() => root.get('short' as never)).toThrow(/cannot be resolved from the root/)
    expect(() => root.registerFactory('same', () => 1, 'singleton', 'same' as never))
      .toThrow(/Registration key and lazy key both use/)
    expect(() => root.registerFactory('fresh', () => 1, 'singleton', 'known' as never))
      .toThrow(/already registered/)
    const child = root.createScope({[input]: undefined})
    expect(() => child.registerValue(input as never, 9)).toThrow(/supplied as a scope input/)
    const nested = child.createScope({extra: 'visible'})
    expect(nested.get(input)).toBeUndefined()
    expect(nested.get('extra')).toBe('visible')
    expect(root.createScope({}).get('known')).toBeUndefined()
    expect(root.has('same')).toBe(false)
    expect(root.has('fresh')).toBe(false)
    await child.dispose()
    await root.dispose()
  })

  it('rejects a foreign module result', () => {
    const root = new Development()
    expect(() => root.use((view) => new Development() as unknown as typeof view))
      .toThrow(/Module must return the same container/)
  })

  it('rejects undeclared reads from a captured resolver after await, even with other factories warmed', async () => {
    const graph = new Development()
      .registerValue('first', 1)
      .registerValue('second', 2)
      .registerFactory('unsafe', async (r) => {
        await Promise.resolve()
        return r.get('second' as never)
      }, ['first'])
    const initializing = graph.get('unsafe')
    const other = graph.registerFactory('reader', (r) => r, ['second'])
    expect(other.get('reader').get('second')).toBe(2)
    await expect(initializing).rejects.toThrow(/no declared dependency "second"/)
    await expect(graph.dispose()).rejects.toThrow(/no declared dependency "second"/)
  })

  it.each(['promise-returning', 'commented async'] as const)(
    'records reads from a %s factory resolver without joining sibling readers', async form => {
      let resume!: () => void
      const pending = new Promise<void>(resolve => { resume = resolve })
      const root = new Development()
        .registerFactory('dependency', (): number => 1, 'transient')
        .registerFactory('consumer', form === 'promise-returning'
          ? r => pending.then(() => r.get('dependency'))
          : async /* factory */ r => {
              await pending
              return r.get('dependency')
            }, ['dependency'], 'scoped')
      const first = root.createScope()
      const second = root.createScope()
      const one = first.get('consumer')
      const two = second.get('consumer')
      second.override('dependency', 2)
      resume()
      await expect(one).resolves.toBe(1)
      await expect(two).resolves.toBe(2)
      expect(() => first.override('dependency', 3)).toThrow(/observed through its resolver outside a resolution frame/)
      await Promise.all([first.dispose(), second.dispose(), root.dispose()])
    }
  )

  it('keeps escaped synchronous readers and uncached asynchronous readers independent of override guards', async () => {
    const root = new Development()
      .registerFactory('dependency', (): number => 1, 'transient')
      .registerFactory('escape', r => r, ['dependency'], 'scoped')
      .registerFactory('transient', async r => {
        await Promise.resolve()
        return r.get('dependency')
      }, ['dependency'], 'transient')
    const scope = root.createScope()
    const escaped = scope.get('escape')
    expect(escaped.get('dependency')).toBe(1)
    expect(scope.get('escape')).toBe(escaped)
    await expect(scope.get('transient')).resolves.toBe(1)
    scope.override('dependency', 2)
    expect(escaped.get('dependency')).toBe(2)
    await scope.dispose()
    await root.dispose()
  })

  it('only guards dependencies actually read by a cached rejected factory', async () => {
    const failure = new Error('construction failed')
    const root = new Development()
      .registerFactory('read', (): number => 1, 'transient')
      .registerFactory('unused', (): number => 2, 'transient')
      .registerFactory('failed', async r => {
        await Promise.resolve()
        r.get('read')
        throw failure
      }, ['read', 'unused'], 'scoped')
    const scope = root.createScope()
    const result = scope.get('failed')
    await expect(result).rejects.toBe(failure)
    expect(scope.get('failed')).toBe(result)
    scope.override('unused', 3)
    expect(() => scope.override('read', 4)).toThrow(/already been resolved/)
    await expect(scope.dispose()).rejects.toBe(failure)
    await root.dispose()
  })

  it.each(['throw', 'reject'] as const)('guards reads when a cached deferred factory fails by %s', async mode => {
    const failure = new Error('initialization failed')
    const provider = new Development()
      .registerFactory('dependency', (): number => 1, 'transient')
    const request = provider.createScope()
    const root = new Development()
      .registerAsyncFactory('consumer', () => {
        expect(request.get('dependency')).toBe(1)
        if (mode === 'throw') throw failure
        return Promise.reject(failure)
      }, [], 'scoped')
    const owner = root.createScope()

    const pending = owner.getAsync('consumer')
    await expect(pending).rejects.toBe(failure)
    expect(owner.getAsync('consumer')).toBe(pending)
    expect(() => request.override('dependency', 2)).toThrow(/Cached blockers\s+"consumer"/)

    await expect(owner.dispose()).rejects.toBe(failure)
    expect(request.override('dependency', 2).get('dependency')).toBe(2)
    await Promise.all([request.dispose(), provider.dispose(), root.dispose()])
  })

  it('leaves dependencies overridable after preflight fails before caching', async () => {
    const failure = new Error('preflight failed')
    let fail = true
    const root = new Development()
      .registerFactory('dependency', (): number => 1, 'transient')
      .registerFactory('uncached', () => {
        if (fail) throw failure
        return 2
      }, 'transient')
      .registerAsyncFactory('consumer', (a, b) => a + b, ['dependency', 'uncached'], 'scoped')
    const scope = root.createScope()

    await expect(scope.getAsync('consumer')).rejects.toBe(failure)
    scope.override('dependency', 3)
    fail = false
    await expect(scope.getAsync('consumer')).resolves.toBe(5)
    await Promise.all([scope.dispose(), root.dispose()])
  })

  it('attributes calls through a saved resolver to the active consumer', async () => {
    let read!: () => number
    const provider = new Development()
      .registerFactory('dependency', (): number => 1, 'transient')
      .registerFactory('source', r => {
        read = () => r.get('dependency')
        return {ready: true}
      }, ['dependency'], 'scoped')
    const source = provider.createScope()
    source.get('source')
    const app = new Development()
      .registerFactory('cached', () => read(), 'scoped')
      .registerFactory('uncached', () => read(), 'transient')
    expect(app.get('uncached')).toBe(1)
    const consumer = app.createScope()
    expect(consumer.get('cached')).toBe(1)
    expect(() => source.override('dependency', 2)).toThrow(/Cached blockers\s+"cached"/)
    await consumer.dispose()
    source.override('dependency', 2)
    expect(read()).toBe(2)
    await Promise.all([source.dispose(), provider.dispose(), app.dispose()])
  })

  it('leaves a completed primitive result independent of a saved resolver', async () => {
    let read!: () => number
    const root = new Development()
      .registerFactory('dependency', (): number => 1, 'transient')
      .registerFactory('consumer', r => {
        read = () => r.get('dependency')
        return 0
      }, ['dependency'], 'scoped')
    const scope = root.createScope()
    expect(scope.get('consumer')).toBe(0)
    expect(read()).toBe(1)
    scope.override('dependency', 2)
    expect(read()).toBe(2)
    await Promise.all([scope.dispose(), root.dispose()])
  })

  it('preflights an async override again when a then getter closes the owner', async () => {
    const root = new Development().registerAsyncFactory('config', (): {port: number; readonly then?: undefined} => ({port: 80}), [])
    expect(() => root.override('config', {
      port: 443,
      get then() {
        void root.dispose()
        return undefined
      }
    })).toThrow(/disposed container/)
    expect(root.disposed).toBe(true)
    expect(root.has('config')).toBe(false)
    await expect(root.getAsync('config')).rejects.toThrow(/disposed/)
  })

  it.each(['own then', 'different prototype', 'different default then'] as const)(
    'leaves Promise adoption with %s to the engine', async mode => {
      const standard = Promise.prototype.then
      let reads = 0
      let calls = 0
      function then(this: Promise<number>, fulfill: (value: number) => void, reject: (error: unknown) => void) {
        calls++
        return standard.call(this, fulfill, reject)
      }
      const root = new Development().registerAsyncFactory('source', () => 1, [])
      const source = root.getAsync('source')
      if (mode === 'own then') {
        Object.defineProperty(source, 'then', {get() { reads++; return then }})
      } else if (mode === 'different prototype') {
        Object.setPrototypeOf(source, Object.create(Promise.prototype, {then: {value: then}}))
      }
      const graph = root.registerAsyncFactory('alias', () => {
        // Change the method only during the synchronous adoption lookup.
        if (mode === 'different default then') {
          Object.defineProperty(Promise.prototype, 'then', {value: then})
          queueMicrotask(() => Object.defineProperty(Promise.prototype, 'then', {value: standard}))
        }
        return source
      }, [])
      expect(await graph.getAsync('alias')).toBe(1)
      expect(calls).toBe(1)
      expect(reads).toBe(mode === 'own then' ? 1 : 0)
      await graph.dispose()
    }
  )

  it('does not treat a synchronous method named async as a Promise producer', async () => {
    let prototypeReads = 0
    const resource = new Proxy({}, {
      getPrototypeOf(target) {
        prototypeReads++
        return Reflect.getPrototypeOf(target)
      }
    })
    const factory = {async() { return resource }}.async
    Object.setPrototypeOf(factory, Object.getPrototypeOf(async () => {}))
    const graph = new Development().registerAsyncFactory('value', factory, [])
    expect(await graph.getAsync('value')).toBe(resource)
    expect(prototypeReads).toBe(0)
    await graph.dispose()
  })

  it('leaves a replacement installed by a then getter in place', async () => {
    const root = new Development().registerAsyncFactory('config', (): {port: number; readonly then?: undefined} => ({port: 80}), [])
    const inner = {port: 443}
    expect(() => root.override('config', {
      port: 9000,
      get then() {
        root.override('config', inner)
        throw new Error('abandoned normalization')
      }
    })).toThrow(/already been resolved/)
    await expect(root.getAsync('config')).resolves.toBe(inner)
    await root.dispose()
  })

  it('leaves a caller-owned Promise alone if its constructor getter invalidates an override', async () => {
    const root = new Development().registerAsyncFactory('config', () => 1, [])
    const replacement = Promise.resolve(2)
    Object.defineProperty(replacement, 'constructor', {
      get() {
        void root.dispose()
        return Promise
      }
    })
    expect(() => Reflect.apply(root.override, root, ['config', replacement])).toThrow(/disposed container/)
    expect(root.has('config')).toBe(false)
    expect(await replacement).toBe(2)
  })

  it('rejects a nonconstructible callback before claiming either key', () => {
    const root = new Development()
    for (const invalid of [() => 1, async function () {}, function * () {}]) {
      expect(() => Reflect.apply(root.registerClass, root, ['primary', invalid, [], undefined, 'companion']))
        .toThrow(/INVALID_ARGUMENT[\s\S]*constructible/)
      expect(root.has('primary')).toBe(false)
      expect(root.has('companion')).toBe(false)
    }

    let calls = 0
    let prototypeReads = 0
    class Service {
      constructor() { calls++ }
    }
    const proxied = new Proxy(Service, {
      get(target, key, receiver) {
        if (key === 'prototype') prototypeReads++
        return Reflect.get(target, key, receiver)
      }
    })
    const graph = root.registerClass('primary', proxied, [], undefined, 'companion')
      .registerClass('bound', Service.bind(undefined), [])
    expect(calls).toBe(0)
    expect(prototypeReads).toBe(0)
    expect(graph.get('companion').get()).toBeInstanceOf(Service)
    expect(graph.get('bound')).toBeInstanceOf(Service)
    expect(calls).toBe(2)
  })

  it('rejects a cast registration key before touching either registration', () => {
    const root = new Development()
    expect(() => root.registerFactory(2 as never, () => 1, 'singleton', 'companion'))
      .toThrow(/Invalid registration key: "2"/)
    expect(root.has('companion')).toBe(false)
    expect(root.registerFactory('value', () => 1, 'singleton', 'companion').get('companion').get())
      .toBe(1)
  })

  it('rejects an override during synchronous creation before committing its result', () => {
    let rewrite!: () => void
    const root = new Development()
      .registerFactory('service', () => {
        expect(rewrite).toThrow(/Override before resolving the graph/)
        return 3
      })
    rewrite = () => { root.override('service', 2) }
    expect(root.get('service')).toBe(3)
  })

  it('rejects an override of a transient dependency during cached consumer creation', async () => {
    const root = new Development()
      .registerFactory('dependency', () => 1, 'transient')
      .registerFactory('consumer', (r) => {
        const dependency = r.get('dependency')
        expect(() => replace()).toThrow(/"dependency".*already been resolved/)
        return dependency
      }, 'scoped')
    const scope = root.createScope()
    const replace = () => scope.override('dependency', 2)

    expect(scope.get('consumer')).toBe(1)
    expect(scope.get('dependency')).toBe(1)
    await scope.dispose()
    await root.dispose()
  })

  it.each([false, true])('tracks a scoped dependency through every scope in the lookup path when warm is %s', async warm => {
    const root = new Development()
      .registerFactory('dependency', () => 1, 'scoped')
      .registerFactory('consumer', reader => reader.get('dependency'), 'scoped')
    const middle = root.createScope()
    const leaf = middle.createScope()

    if (warm) expect(leaf.get('dependency')).toBe(1)
    expect(leaf.get('consumer')).toBe(1)
    expect(() => middle.override('dependency', 2)).toThrow(/LATE_OVERRIDE/)
    expect(leaf.get('dependency')).toBe(1)
    await leaf.dispose()
    expect(middle.override('dependency', 2).get('dependency')).toBe(2)
    await middle.dispose()
    await root.dispose()
  })

  it('permits a same-key override in an independent graph during resolution', async () => {
    const other = new Development().registerFactory('entry', () => 1)
    const root = new Development().registerFactory('entry', () => {
      other.override('entry', 2)
      return 3
    })

    expect(root.get('entry')).toBe(3)
    expect(other.get('entry')).toBe(2)
    await Promise.all([root.dispose(), other.dispose()])
  })

  it('retains override guards until all consumers release a captured dependency', async () => {
    const root = new Development().registerFactory('service', () => 1)
    const scope = root.createScope()
    const makeConsumer = () => new Development().registerFactory('consumer', () => scope.get('service'))
    const first = makeConsumer()
    const second = makeConsumer()
    expect(first.get('consumer')).toBe(1)
    expect(second.get('consumer')).toBe(1)

    const replace = () => scope.override('service', 2)
    expect(replace).toThrow(/"service".*already been resolved/)
    await first.dispose()
    expect(replace).toThrow(/"service".*already been resolved/)
    await second.dispose()
    expect(replace().get('service')).toBe(2)

    const last = makeConsumer()
    expect(last.get('consumer')).toBe(2)
    await scope.dispose()
    await last.dispose()
    await root.dispose()
  })

  it.each(['return', 'throw'] as const)('does not pin reads by a disposing async owner that will %s', async mode => {
    const failure = new Error('deferred failure')
    const provider = new Development().registerFactory('dependency', () => 1)
    const scope = provider.createScope()
    const owner = new Development()
      .registerAsyncFactory('consumer', () => {
        const value = scope.get('dependency')
        if (mode === 'throw') throw failure
        return value
      }, [])
    const pending = owner.getAsync('consumer')
    const closing = owner.dispose()

    if (mode === 'return') {
      await expect(pending).resolves.toBe(1)
      await closing
    } else {
      await Promise.all([expect(pending).rejects.toBe(failure), expect(closing).rejects.toBe(failure)])
    }
    const overridden = scope.override('dependency', 2)
    expect(overridden.get('dependency')).toBe(2)
    await scope.dispose()
    await provider.dispose()
  })

  it('checks missing and warmed async dependencies of a synchronous selected factory', async () => {
    const root = new Development().registerAsyncFactory('remote', () => 1, [], 'scoped')
    const scope = root.createScope()
      .registerFactory('missing', () => 1, ['absent' as never], 'scoped')
      .registerFactory('sync', () => 2, ['remote' as never], 'scoped')

    expect(() => scope.get('missing')).toThrow(/Declared dependency "absent" for factory "missing" not found/)
    await expect(scope.getAsync('remote')).resolves.toBe(1)
    expect(() => scope.get('sync')).toThrow(/Async service "remote" requires getAsync/)
    await scope.dispose()
    await root.dispose()
  })

  it('isolates nested, repeated and escaped deps-aware resolvers', () => {
    const app = new Development()
      .registerValue('a', 1)
      .registerValue('b', 2)
      .registerFactory('first', r => r, ['b'], 'transient')
      .registerFactory('second', r => r, ['a'], 'transient')
      .registerFactory('nested', r => {
        expect(r.get('first').get('b')).toBe(2)
        return r.get('b' as never)
      }, ['first'], 'transient')
    const first = app.get('first')
    const second = app.get('second')
    expect(app.get('second')).toBe(second)
    expect(second.has('b')).toBe(true)
    expect(() => second.get('b' as never)).toThrow(/resolver for "second".*"b"/)
    expect(() => app.get('nested')).toThrow(/resolver for "nested".*"b"/)
    expect(first.get('b')).toBe(2)
  })

  it('checks lifetime across trees while allowing a captured singleton', () => {
    const independent = new Development().registerValue('safe', 1)
      .registerFactory('scoped', () => 2, 'scoped').createScope()
    expect(independent.get('scoped')).toBe(2)
    const root = new Development()
      .registerFactory('safe', () => independent.get('safe'))
      .registerFactory('unsafe', () => independent.get('scoped'))
      .registerFactory('transient', () => independent.get('scoped'), 'transient')
    expect(root.get('safe')).toBe(1)
    expect(root.get('transient')).toBe(2)
    expect(() => root.get('unsafe')).toThrow(/Singleton "unsafe" cannot depend on scoped "scoped"/)
  })

  it('rejects invalid lifetimes and tuple entries before writing a lazy companion', () => {
    const root = new Development()
    expect(() => root.registerClass('bad', Object, [], 'bad' as never, 'lazy'))
      .toThrow(/Invalid registration lifetime: expected singleton, scoped, or transient/)
    expect(() => root.registerFactory('bad', () => 1, 'bad' as never, 'lazy'))
      .toThrow(/Invalid registration lifetime: expected singleton, scoped, or transient/)
    expect(() => root.registerAsyncFactory('bad', () => 1, [], 'bad' as never, 'lazy'))
      .toThrow(/Invalid registration lifetime: expected singleton, scoped, or transient/)
    expect(() => root.registerFactory('bad', () => 1, [1] as never, 'scoped', 'lazy'))
      .toThrow(/Invalid registration key: "1"/)
    expect(root.has('lazy')).toBe(false)
  })

  it('enforces module lifecycle capabilities through captured containers in the same tree', async () => {
    const root = new Development()
    const child = root.createScope()
    let rejected!: Promise<void>
    child.use((view) => {
      expect(() => root.createScope()).toThrow(/Create scopes outside modules/)
      expect(() => root[Symbol.dispose]()).toThrow(/Dispose containers outside modules/)
      rejected = root.dispose()
      return view
    })
    await expect(rejected).rejects.toThrow(/Dispose containers outside modules/)
    await expect(root.dispose()).resolves.toBeUndefined()
    await child.dispose()
  })

  it('rejects if an async factory adopts a pending result that waits on it', async () => {
    let a!: () => Promise<number>
    let b!: () => Promise<number>
    const root = new Development().registerAsyncFactory('a', () => b(), [])
      .registerAsyncFactory('b', () => a(), [])
    a = () => root.getAsync('a')
    b = () => root.getAsync('b')
    const first = a()
    const second = b()
    expect(a()).toBe(first)
    await expect(Promise.all([first, second])).rejects.toThrow(/"b" -> "a" -> "b"/)
    await expect(root.dispose()).rejects.toThrow(/"b" -> "a" -> "b"/)
  })

  it('detects longer adoption cycles involving declarative waits without confusing a read with adoption', async () => {
    let c!: () => Promise<number>
    const graph = new Development()
      .registerAsyncFactory('a', () => c(), [])
      .registerAsyncFactory('b', (a) => a, ['a'])
      .registerAsyncFactory('c', (b) => b, ['b'])
    c = () => graph.getAsync('c')
    await expect(c()).rejects.toThrow(/"a" -> "c" -> "b" -> "a"/)
    await expect(graph.dispose()).rejects.toThrow(/"a" -> "c" -> "b" -> "a"/)

    let pending!: () => Promise<number>
    const independent = new Development().registerAsyncFactory('safe', () => {
      expect(pending()).toBe(promise)
      return 1
    }, [])
    pending = () => independent.getAsync('safe')
    const promise = pending()
    await expect(promise).resolves.toBe(1)
    await expect(independent.dispose()).resolves.toBeUndefined()
  })

  it('rejects override in a closed branch even for a local cold registration', async () => {
    let calls = 0
    const root = new Development()
    const child = root.createScope().registerFactory('local', () => ++calls)
    await root.dispose()
    expect(() => child.override('local', 2)).toThrow(/ancestor container is disposed/i)
    expect(() => child.get('local')).toThrow(/Ancestor container is disposed \(key: "local"\)/)
    expect(calls).toBe(0)
    await child.dispose()
  })

  it('blocks overrides along the lookup path to an inherited scoped cache until the cache closes', async () => {
    const root = new Development()
      .registerFactory('scoped', (): number => 1, 'scoped')
      .registerAsyncFactory('async', (): number => 1, [], 'scoped')
    const ancestor = root.createScope()
    const branch = ancestor.createScope()
    const leaf = branch.createScope()
    const sibling = root.createScope()

    expect(leaf.get('scoped')).toBe(1)
    expect(await leaf.getAsync('async')).toBe(1)
    expect(() => ancestor.override('scoped', 2)).toThrow(/inherited registration already cached in a descendant/)
    expect(() => branch.override('async', 2)).toThrow(/inherited registration already cached in a descendant/)
    expect(() => branch.get('async' as never)).toThrow(/requires getAsync/)
    sibling.override('scoped', 3)
    expect(sibling.get('scoped')).toBe(3)

    await leaf.dispose()
    ancestor.override('scoped', 2)
    branch.override('async', 2)
    expect(branch.get('scoped')).toBe(2)
    expect(await branch.getAsync('async')).toBe(2)
    await Promise.all([branch.dispose(), ancestor.dispose(), sibling.dispose(), root.dispose()])
  })

  it('releases closed descendant branches and respects intervening overrides', async () => {
    const root = new Development().registerFactory('scoped', (): number => 1, 'scoped')
    const upstream = root.createScope()
    const branch = upstream.createScope()
    const leaf = branch.createScope()
    expect(leaf.get('scoped')).toBe(1)
    expect(() => upstream.override('scoped', 2)).toThrow(/already been resolved/)
    await branch.dispose()
    const shadow = upstream.createScope().override('scoped', 3)
    const nested = shadow.createScope()
    expect(nested.get('scoped')).toBe(3)
    upstream.override('scoped', 2)
    expect(upstream.get('scoped')).toBe(2)
    expect(nested.get('scoped')).toBe(3)
    await Promise.all([leaf.dispose(), nested.dispose(), shadow.dispose(), upstream.dispose(), root.dispose()])
  })

  it('detects direct adoption cycles across container teardown', async () => {
    let closeSecond!: () => Promise<void>
    const first = new Development()
      .registerFactory('resource', () => ({[Symbol.asyncDispose]: () => closeSecond()}))
    const second = new Development()
      .registerAsyncFactory('resource', () => first.dispose(), [])
    closeSecond = () => second.dispose()
    first.get('resource')
    const initializing = second.getAsync('resource')
    const closing = first.dispose()
    await expect(Promise.all([initializing, closing])).rejects
      .toThrow(/"resource" -> container disposal -> container disposal -> "resource"/)
  })

  it('diagnoses a direct self-return from a deferred factory', async () => {
    let resolveSelf!: () => Promise<number>
    const root = new Development().registerAsyncFactory('self', () => resolveSelf(), [])
    resolveSelf = () => root.getAsync('self')
    await expect(root.getAsync('self')).rejects.toThrow(/Circular dependency detected: "self" -> "self"/)
    await expect(root.dispose()).rejects.toThrow(/Circular dependency detected/)
  })
})

describe.each(runtimes)('%s registration and resolution boundaries', (_name, Container) => {
  it('reads an empty class dependency list only once', () => {
    let reads = 0
    const deps = new Proxy([] as const, {
      get(target, key, receiver) {
        if (key === 'length') reads++
        return Reflect.get(target, key, receiver)
      }
    })
    class Service {}
    const graph = new Container().registerClass('class', Service, deps)
    expect(graph.get('class')).toBeInstanceOf(Service)
    expect(reads).toBe(1)
  })

  it('snapshots dependency positions independently of array copying and iteration hooks', async () => {
    type Key = 'first' | 'second'
    class AliasingSlice extends Array<Key> {
      override slice() { return this }
    }
    class HookedArray extends Array<Key> {
      static override get [Symbol.species](): ArrayConstructor { throw new Error('array species read') }
      override [Symbol.iterator](): ArrayIterator<Key> { throw new Error('array iterated') }
    }
    class Service {
      readonly values: number[]
      constructor(...values: number[]) { this.values = values }
    }
    for (const ArrayType of [AliasingSlice, HookedArray]) {
      const deps = new ArrayType('first', 'second')
      const single = new ArrayType('first')
      const readonlyDeps: readonly Key[] = deps
      const readonlySingle: readonly Key[] = single
      const graph = new Container()
        .registerValue('first', 1)
        .registerValue('second', 2)
        .registerClass('class', Service, readonlyDeps)
        .registerFactory('selected', () => 'ready', readonlyDeps)
        .registerAsyncFactory('async', (...values: number[]) => values, readonlyDeps)
        .registerAsyncFactory('single', (...values: number[]) => values, readonlySingle)
      deps[0] = 'second'
      deps.length = 5
      single[0] = 'second'

      expect(graph.get('class').values).toEqual([1, 2])
      expect(graph.get('selected')).toBe('ready')
      expect(await graph.getAsync('async')).toEqual([1, 2])
      expect(await graph.getAsync('single')).toEqual([1])
      await graph.dispose()
    }
  })

  it('shares a non-disposable Proxy across cache owners without probing it during resolution', async () => {
    const probes: PropertyKey[] = []
    let prototypeReads = 0
    const shared = new Proxy({}, {
      getOwnPropertyDescriptor(target, key) {
        probes.push(key)
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
      getPrototypeOf(target) {
        prototypeReads++
        return Reflect.getPrototypeOf(target)
      }
    })
    const root = new Container().registerFactory('shared', () => shared, 'scoped')
    const first = root.createScope()
    const second = root.createScope()
    expect(first.get('shared')).toBe(shared)
    expect(second.get('shared')).toBe(shared)
    expect(probes).toEqual([])
    expect(prototypeReads).toBe(0)
    await second.dispose()
    await first.dispose()
    await root.dispose()
  })

  it('passes constructor dependencies in order at every supported arity', () => {
    class Service {
      readonly args: unknown[]

      constructor(...args: number[]) { this.args = args }
    }
    const root = new Container().registerValue('a', 1).registerValue('b', 2)
    const deps = ['a', 'b', 'a', 'b', 'a', 'b', 'a', 'b'] as const
    for (let count = 0; count <= deps.length; count++) {
      const key = Symbol('arity')
      const readonlyKeys = deps.slice(0, count)
      root.registerClass(key, Service, readonlyKeys)
      const instance = Reflect.apply(root.get, root, [key]) as Service
      expect(instance.args).toEqual(readonlyKeys.map((value) => value === 'a' ? 1 : 2))
    }
  })

  it('preserves explicit undefined inputs and values through nested scopes', async () => {
    const input = Symbol('input')
    const root = new Container().registerValue('known', undefined)
      .declareScopeInputs<{[input]: undefined; extra: string}>()
    const child = root.createScope({[input]: undefined})
    const nested = child.createScope({extra: 'visible'})
    expect(nested.get(input)).toBeUndefined()
    expect(nested.get('extra')).toBe('visible')
    expect(root.createScope({}).get('known')).toBeUndefined()
    await nested.dispose()
    await child.dispose()
    await root.dispose()
  })

  it('reuses a read-only module reader', async () => {
    const root = new Container().registerValue('number', 2)
    const graph = root.use((view) => view.registerFactory('first', (r) => r)
      .registerFactory('second', (r) => r))
    const first = graph.get('first')
    expect(first).toBe(graph.get('second'))
    expect(first).not.toHaveProperty('registerValue')
    await expect(first.getAsync('number')).resolves.toBe(2)
    await graph.dispose()
  })
})

describe('development ancestor lifecycle diagnostics', () => {
  it('reports the closed ancestor for a previously visible registration', async () => {
    const root = new Development().registerValue('root', 1)
    const middle = root.createScope()
    const leaf = middle.createScope()
    await root.dispose()
    expect(() => leaf.get('root')).toThrow(/Ancestor container is disposed \(key: "root"\)/)
    await leaf.dispose()
    await middle.dispose()
  })
})
