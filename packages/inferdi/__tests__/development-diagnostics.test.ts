import {runInNewContext} from 'node:vm'
import {describe, expect, it, vi} from 'vitest'
import {Container} from '../src/development'
import {callbackName, diagnostic, nearKeys} from '../src/development-diagnostics'
import {ScopeClaims} from '../src/scope-claims'
import {hasGc, waitForGC} from './helpers'

it('keeps a released claims index empty through repeated release and late reads', () => {
  const cache = {id: 1, root: 1, depth: 0}
  const consumer = {
    cache,
    service: {key: 'consumer', scope: cache, lifetime: 'singleton', form: 'factory', async: false}
  } as const
  const owner = new ScopeClaims(undefined, {})
  const source = new ScopeClaims(undefined, {})
  owner.keepRead(source, 'dep', consumer)
  expect(source.readers('dep')).toEqual([consumer])

  source.close()
  source.release()
  owner.keepRead(source, 'dep', consumer)
  expect(source.hasRead('dep')).toBe(false)

  const live = new ScopeClaims(undefined, {})
  owner.close()
  owner.keepRead(live, 'dep', consumer)
  expect(live.hasRead('dep')).toBe(false)
  live.close()
})

it('preserves an observed dependency when the same scope also records a cache binding', () => {
  const cache = {id: 2, root: 1, depth: 1}
  const consumer = {
    cache,
    service: {key: 'dep', scope: cache, lifetime: 'scoped', form: 'factory', async: false}
  } as const
  const source = new ScopeClaims(undefined, {})
  const owner = new ScopeClaims(source, {})
  owner.keepRead(source, 'dep', consumer)
  owner.keepRead(source, 'dep', {...consumer, access: 'scoped cache'})
  expect(source.readers('dep')).toEqual([consumer])
  owner.close()
  source.close()
})

function thrown(action: () => unknown): Error {
  try {
    action()
  } catch (error) {
    expect(error).toBeInstanceOf(Error)
    return error as Error
  }
  throw new Error('Expected the operation to throw')
}

async function rejected(action: Promise<unknown>): Promise<Error> {
  try {
    await action
  } catch (error) {
    expect(error).toBeInstanceOf(Error)
    return error as Error
  }
  throw new Error('Expected the operation to reject')
}

function section(message: string, title: string): string {
  return message.split('\n\n').find(group => group.startsWith(title + '\n')) ?? ''
}

function restoreFormatter(descriptor: PropertyDescriptor | undefined): void {
  if (descriptor === undefined) Reflect.deleteProperty(Error, 'prepareStackTrace')
  else Object.defineProperty(Error, 'prepareStackTrace', descriptor)
}

function diagnosticMessage(error: Error, code: string): string {
  expect(error.message.split('\n')[0]).toBe('InferDI [' + code + ']')
  expect(section(error.message, 'Possible fixes')).not.toBe('')
  return error.message
}

function gate<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((success, failure) => {
    resolve = success
    reject = failure
  })
  return {promise, resolve, reject}
}

describe('development diagnostic causes and paths', () => {
  it('explains a deep missing dependency, additional tuple gaps and a wide set of potential consumers', async () => {
    let calls = 0
    class Service { constructor(..._args: unknown[]) {} }
    const root = new Container().registerValue('database', 'private connection info')
      .registerFactory('untouched', () => { calls++; return 0 }, 'scoped')
      .registerClass('repository', Service, ['databse', 'untouched', 'databse', 'audit'] as never, 'scoped')
    for (let i = 0; i < 14; i++) {
      Reflect.apply(root.registerClass, root, ['level' + i, Service, [i === 0 ? 'repository' : 'level' + (i - 1)], 'scoped'])
    }
    for (let i = 0; i < 12; i++) {
      Reflect.apply(root.registerClass, root, ['report' + i, Service, ['repository'], 'scoped'])
    }
    const branch = [root]
    for (let i = 0; i < 8; i++) branch.push(branch.at(-1)!.createScope())
    const leaf = branch.at(-1)!
    const unrelated = root.createScope()
      .registerValue('databse', 1)
      .registerClass('siblingController', Service, ['repository'], 'scoped')
    const message = diagnosticMessage(thrown(() => leaf.get('level13' as never)), 'DEPENDENCY_NOT_FOUND')
    const path = section(message, 'Resolution path')
    expect(section(message, 'Requested service')).toContain('"level13"')
    expect(path).toContain('depth 8')
    expect(path).toContain('"databse"')
    expect(path).toContain('[NOT FOUND]')
    expect(path.split('\n')).toHaveLength(17)
    expect(section(message, 'Other declared keys not found')).toContain('"audit" (dependency #4)')
    expect(section(message, 'Other declared dependents (potential)')).toContain('… and 4 more')
    expect(section(message, 'Services on the failing path')).toContain('"repository"')
    expect(section(message, 'Similar visible keys')).toContain('"database"')
    expect(message).not.toContain('siblingController')
    expect(message).not.toContain('private connection info')
    expect(calls).toBe(0)
    await unrelated.dispose()
    for (const scope of branch.reverse()) await scope.dispose()
  })

  it('distinguishes known input provision from an erased declaration', async () => {
    const input = Symbol('request')
    const root = new Container().declareScopeInputs<{[input]: number; absent: string}>()
    const first = root.createScope({[input]: 17})
    const second = root.createScope()
    const absent = diagnosticMessage(thrown(() => second.get('absent' as never)), 'DEPENDENCY_NOT_FOUND')
    expect(absent).toContain('If this key is a scope input')
    diagnosticMessage(thrown(() => first.get('absent' as never)), 'DEPENDENCY_NOT_FOUND')
    const message = diagnosticMessage(thrown(() => second.get(input as never)), 'SCOPE_INPUT_UNAVAILABLE')
    expect(section(message, 'Known input provisions outside the lookup branch')).toContain('Symbol(request)#1')
    expect(section(message, 'Lookup path')).toMatch(/scope#.*not registered or provided/)
    expect(first.get(input)).toBe(17)
    await first.dispose()
    await second.dispose()
    await root.dispose()
  })

  it('identifies a captured scoped read and reports a delegated root read separately', async () => {
    const root = new Container().registerFactory('request', () => 1, 'scoped')
    const child = root.createScope()
    expect(child.get('request')).toBe(1)
    const graph = root
      .registerFactory('repository', () => child.get('request'))
      .registerFactory('controller', r => r.get('repository'))
      .registerFactory('direct', r => r.get('request' as never))
    const message = diagnosticMessage(thrown(() => child.get('controller' as never)), 'LIFETIME_VIOLATION')
    expect(section(message, 'Requested service')).toMatch(/"controller" in scope#/)
    expect(section(message, 'Invalid dependency')).toMatch(/Singleton consumer: "repository".*singleton/)
    expect(section(message, 'Invalid dependency')).toMatch(/Dependency: "request".*scoped/)
    expect(message).not.toContain('Lazy<T>')
    const delegated = diagnosticMessage(thrown(() => child.get('direct' as never)), 'SCOPE_REQUIRED')
    expect(delegated).toContain('singleton is resolving its dependencies from the root')
    expect(section(delegated, 'Resolution path')).toMatch(/"request".*via root#/)
    await child.dispose()
    await graph.dispose()
  })

  it('uses the same identities for symbols and a symbol-like string throughout a sync cycle', () => {
    const a = Symbol('work')
    const b = Symbol('work')
    const root = new Container().use(function cycles(view) {
      return view.registerFactory(a, r => r.get('Symbol(work)' as never))
        .registerFactory('Symbol(work)', r => r.get(b as never))
        .registerFactory(b, r => r.get(a))
    })
    const message = diagnosticMessage(thrown(() => root.get(a)), 'SYNC_CYCLE')
    expect(message).toContain('Symbol(work)#1 -> "Symbol(work)" -> Symbol(work)#2 -> Symbol(work)#1')
    expect(section(message, 'Requested service')).toContain('Symbol(work)#1')
    expect(section(message, 'Resolution path')).toMatch(/Symbol\(work\)#1[\s\S]*"Symbol\(work\)"[\s\S]*Symbol\(work\)#2/)
    expect(section(message, 'Closing dependency edge')).toMatch(/Symbol\(work\)#2.*→ Symbol\(work\)#1/)
    expect(section(message, 'Registration modules')).toMatch(/Symbol\(work\)#1 via cycles[\s\S]*"Symbol\(work\)" via cycles[\s\S]*Symbol\(work\)#2 via cycles/)
  })

  it('uses the rejected symbol consistently in the resolver error and its recommendation', () => {
    const declared = Symbol('key')
    const rejected = Symbol('key')
    const root = new Container().registerValue(declared, 1)
      .registerValue('Symbol(key)', 2)
      .registerFactory('service', reader => reader.get(rejected as never), [declared, 'Symbol(key)'])
    const message = diagnosticMessage(thrown(() => root.get('service')), 'UNDECLARED_DEPENDENCY')
    expect(message).toContain('has no declared dependency Symbol(key)#1')
    expect(section(message, 'Resolution path')).toContain('Symbol(key)#1')
    expect(section(message, 'Declared dependencies')).toMatch(/Symbol\(key\)#2[\s\S]*"Symbol\(key\)"/)
    expect(section(message, 'Possible fixes')).toContain('Declare Symbol(key)#1')
  })

  it('shows the origin of inferred async mode for cold, warm and overridden scopes', async () => {
    class Repository { constructor(readonly database: string) {} }
    class Controller { constructor(readonly repo: Repository, readonly fallback: string) {} }
    const root = new Container()
      .registerAsyncFactory('database', async function openDatabase() { return 'db' }, [], 'scoped')
      .registerAsyncFactory('fallback', () => 'secondary', [], 'scoped')
      .registerClass('repository', Repository, ['database'], 'scoped')
      .registerClass('controller', Controller, ['repository', 'fallback'], 'scoped', 'controllerLazy')
    const child = root.createScope().override('database', 'replacement')
    const nested = child.createScope()
    const cold = diagnosticMessage(thrown(() => nested.get('controller' as never)), 'ASYNC_ACCESS')
    const origin = section(cold, 'Async dependency origin')
    expect(origin).toMatch(/"controller".*inferred async[\s\S]*"repository".*inferred async[\s\S]*"database".*async factory openDatabase/)
    expect(origin).toContain('Other async tuple positions: 1')
    expect((await nested.get('controllerLazy').get()).repo.database).toBe('replacement')
    expect(section(thrown(() => nested.get('controller' as never)).message, 'Async dependency origin')).toBe(origin)
    const overridden = diagnosticMessage(thrown(() => child.get('database' as never)), 'ASYNC_ACCESS')
    expect(section(overridden, 'Resolution path')).toContain('override')
    expect(section(overridden, 'Async dependency origin')).toContain('openDatabase')
    await nested.dispose()
    await child.dispose()
    await root.dispose()
  })

  it('fixes the registration order for a sync class with a late async dependency', async () => {
    class Repository { constructor(readonly database: string) {} }
    const root = new Container().registerClass('repository', Repository, ['db'] as never)
      .registerAsyncFactory('db', () => 'db', [])
    const message = diagnosticMessage(thrown(() => root.get('repository')), 'ASYNC_ACCESS')
    expect(section(message, 'Possible fixes')).toContain('before the class')
    expect(section(message, 'Resolution path')).toContain('[dependency #1]')
    await root.dispose()
  })

  it('rejects a late async registration before a positional factory can consume its Promise', async () => {
    const callback = vi.fn((value: number) => value)
    const late = vi.fn(() => 2)
    const root = new Container().registerAsyncFactory('repository', callback, ['db'] as never)
      .registerAsyncFactory('db', late, [])
    const message = diagnosticMessage(await rejected(root.getAsync('repository')), 'ASYNC_DEPENDENCY_PLAN')
    expect(message).toContain('"db" was planned as synchronous at registration and resolves as asynchronous')
    expect(section(message, 'Resolution path')).toMatch(/repository[\s\S]*db.*dependency #1/)
    expect(section(message, 'Possible fixes')).toContain('before registering')
    expect(callback).not.toHaveBeenCalled()
    expect(late).not.toHaveBeenCalled()
    expect(await root.getAsync('db')).toBe(2)
    diagnosticMessage(await rejected(root.getAsync('repository')), 'ASYNC_DEPENDENCY_PLAN')
    expect(callback).not.toHaveBeenCalled()
    await root.dispose()
  })

  it('rejects a warm late async dependency between planned async positions in a nested scope', async () => {
    const construct = vi.fn()
    class Repository {
      constructor(_first: number, _database: number, _last: number) { construct() }
    }
    class Handler {
      constructor(readonly repository: Repository) {}
    }
    const root = new Container()
      .registerAsyncFactory('first', () => 1, [])
      .registerAsyncFactory('last', () => 3, [])
      .registerClass('repository', Repository, ['first', 'db', 'last'] as never, 'scoped')
      .registerClass('handler', Handler, ['repository'], 'scoped')
      .registerAsyncFactory('db', () => 2, [], 'scoped')
    const branch = root.createScope()
    const leaf = branch.createScope()
    expect(await leaf.getAsync('db')).toBe(2)
    const message = diagnosticMessage(await rejected(leaf.getAsync('handler')), 'ASYNC_DEPENDENCY_PLAN')
    expect(section(message, 'Resolution path')).toMatch(/handler[\s\S]*repository[\s\S]*db.*dependency #2/)
    expect(section(message, 'Async dependency origin')).toContain('"db"')
    expect(construct).not.toHaveBeenCalled()
    await leaf.dispose()
    await branch.dispose()
    await root.dispose()
  })

  it('suggests a positional async factory for selected resolver preflight', async () => {
    const root = new Container().registerAsyncFactory('db', () => 1, [])
      .registerFactory('bad', () => 0, ['db'] as never)
    const message = diagnosticMessage(thrown(() => root.get('bad')), 'ASYNC_ACCESS')
    expect(section(message, 'Operation')).toContain('factory resolver preflight')
    expect(section(message, 'Possible fixes')).toContain('registerAsyncFactory()')
    expect(section(message, 'Possible fixes')).not.toContain('getAsync()')
    await root.dispose()
  })
})

describe('development diagnostics for capabilities and lifecycle', () => {
  it('reports both sides of a descendant lazy collision and the nested module path', async () => {
    const root = new Container()
    const child = root.createScope()
    child.use(function registration(view) {
      return view.use(function persistence(inner) {
        return inner.registerFactory('database', () => 1, 'singleton', 'dbLazy')
      })
    })
    const message = diagnosticMessage(thrown(() => root.registerValue('dbLazy', 2)), 'KEY_COLLISION')
    expect(section(message, 'Attempted registration')).toMatch(/"dbLazy".*value.*root#/)
    expect(section(message, 'Conflicting registrations')).toMatch(/"dbLazy".*lazy companion.*"database"/)
    expect(section(message, 'Registration modules')).toMatch(/registration.*persistence/)
    expect(root.has('dbLazy')).toBe(false)
    expect(child.has('dbLazy')).toBe(true)
    await child.dispose()
    await root.dispose()
  })

  it('reports source provisioning on an inherited input collision', async () => {
    const root = new Container().declareScopeInputs<{request: object}>()
    const child = root.createScope({request: {privateCredential: 'secret'}})
    const leaf = child.createScope()
    const message = diagnosticMessage(thrown(() => leaf.registerValue('request' as never, 3)), 'KEY_COLLISION')
    expect(section(message, 'Conflicting registrations')).toMatch(/"request".*scope input.*depth 1/)
    expect(section(message, 'Operation')).toContain('depth 2')
    expect(message).not.toContain('privateCredential')
    await leaf.dispose()
    await child.dispose()
    await root.dispose()
  })

  it('describes invalid arguments without reading names or coercing Proxy keys', () => {
    let traps = 0
    const invalid = new Proxy({}, {
      get() { traps++; throw new Error('invalid get') },
      getOwnPropertyDescriptor() { traps++; throw new Error('invalid descriptor') }
    })
    const root = new Container()
    diagnosticMessage(thrown(() => root.registerValue(invalid as never, undefined)), 'INVALID_ARGUMENT')
    diagnosticMessage(thrown(() => root.get(invalid as never)), 'INVALID_ARGUMENT')
    diagnosticMessage(thrown(() => root.registerClass('x', invalid as never, [])), 'INVALID_ARGUMENT')
    expect(traps).toBe(0)

    const fn = new Proxy(() => 1, {
      get() { traps++; throw new Error('read factory metadata') },
      getOwnPropertyDescriptor() { traps++; throw new Error('read factory descriptor') }
    })
    expect(root.registerFactory('ok', fn).get('ok')).toBe(1)
    expect(traps).toBe(0)
  })

  it('shows wrong module results and restricted operations with nested callback identity', async () => {
    const root = new Container()
    const message = diagnosticMessage(thrown(() => root.use(function outer(view) {
      return view.use(function inner() { return root as never })
    })), 'MODULE_RESULT')
    expect(section(message, 'Module path')).toMatch(/outer[\s\S]*inner/)
    const restricted = diagnosticMessage(thrown(() => root.use(function bad(view) {
      root.createScope()
      return view
    })), 'MODULE_RESTRICTED_OPERATION')
    expect(section(restricted, 'Operation')).toContain('createScope()')
    expect(section(restricted, 'Module path')).toContain('bad')
    expect(thrown(() => root.use(0 as never))).toBeInstanceOf(TypeError)
    await root.dispose()
  })

  it('reports an invalid module result synchronously and observes its Promise without calling then or catch', async () => {
    const root = new Container()
    const reason = new Error('module setup rejected')
    const native = async () => { throw reason }
    const foreign: Promise<never> = runInNewContext('Promise.reject(reason)', {reason})
    const trap = vi.fn(() => { throw new Error('module result accessed') })
    Object.defineProperties(foreign, {then: {get: trap}, catch: {get: trap}})
    const opaque = {get then() { return trap() }}
    const unsupported = Object.defineProperty(Promise.resolve(), 'constructor', {get: trap})

    for (const module of [native, () => foreign, () => opaque, () => unsupported]) {
      const error = thrown(() => root.use(module as never))
      expect(diagnosticMessage(error, 'MODULE_RESULT')).toContain('Complete the module synchronously')
    }
    await new Promise(resolve => setImmediate(resolve))
    expect(trap).toHaveBeenCalledTimes(1)
    expect(root.use(view => view.registerValue('ready', true)).get('ready')).toBe(true)
    await root.dispose()
  })

  it('reports all cached override blockers as their caches are released', async () => {
    const provider = new Container().registerFactory('database', () => 1)
    const scope = provider.createScope()
    const first = new Container().registerFactory('payments', () => scope.get('database'))
    const second = new Container().registerFactory('reporting', () => scope.get('database'))
    first.get('payments')
    second.get('reporting')
    const replace = () => scope.override('database', 2)
    const initial = diagnosticMessage(thrown(replace), 'LATE_OVERRIDE')
    expect(section(initial, 'Cached blockers')).toContain('"payments"')
    expect(section(initial, 'Cached blockers')).toContain('"reporting"')
    await first.dispose()
    const remaining = section(thrown(replace).message, 'Cached blockers')
    expect(remaining).not.toContain('payments')
    expect(remaining).toContain('reporting')
    await second.dispose()
    expect(replace().get('database')).toBe(2)
    diagnosticMessage(thrown(() => scope.override('missing' as never, 2)), 'OVERRIDE_NOT_FOUND')
    await scope.dispose()
    await provider.dispose()
  })

  it('keeps the lazy target and the closed ancestor visible after disposal', async () => {
    const root = new Container().registerFactory('db', () => 1, 'scoped', 'dbLazy')
    const child = root.createScope()
    const lazy = child.get('dbLazy')
    await root.dispose()
    const message = diagnosticMessage(thrown(() => lazy.get()), 'CONTAINER_DISPOSED')
    expect(section(message, 'Operation')).toContain('lazy.get()')
    expect(section(message, 'Resolution path')).toContain('lazy companion "dbLazy"')
    expect(section(message, 'Closed scope')).toMatch(/root#/)
    await child.dispose()
  })

  it('reports registration conflicts without attributing source locations', async () => {
    const original = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace')
    try {
      Reflect.deleteProperty(Error, 'prepareStackTrace')
      const root = new Container().registerValue('db', 1)
      const collision = thrown(() => root.registerValue('db' as never, 2))
      expect(section(collision.message, 'Conflicting registrations')).toContain('"db" (singleton, sync, value) in root#')
      expect(collision.message).not.toMatch(/development-diagnostics\.test\.ts:\d+/)

      const formatter = vi.fn(() => 'unrelated-entry.js:4:15')
      Object.defineProperty(Error, 'prepareStackTrace', {get: formatter, configurable: true})
      const error = await rejected(root.getAsync('missing' as never))
      expect(error.message).toContain('[DEPENDENCY_NOT_FOUND]')
      expect(formatter).not.toHaveBeenCalled()
    } finally {
      restoreFormatter(original)
    }
  })

  it('retains the original code and correction if optional context fails', () => {
    const error = diagnostic('INVALID_ARGUMENT', 'Invalid registration key', ['Use a string key.'], () => {
      throw new Error('must not leak formatter exceptions')
    })
    expect(error.message).toMatch(/^InferDI \[INVALID_ARGUMENT\]/)
    expect(error.message).toContain('Use a string key.')
    expect(error.message).not.toContain('must not leak')
  })
})

describe('development Promise and teardown diagnostics', () => {
  it('attributes a post-await selected resolver violation only to its capability', async () => {
    const ready = gate<void>()
    const root = new Container().registerValue('one', 1).registerValue('two', 2)
      .registerFactory('first', async r => { await ready.promise; return r.get('two' as never) }, ['one'])
      .registerFactory('other', async r => { await ready.promise; return r.get('two') }, ['two'])
    const first = root.get('first')
    const second = root.get('other')
    ready.resolve()
    const reason = await rejected(first)
    const message = diagnosticMessage(reason, 'UNDECLARED_DEPENDENCY')
    expect(section(message, 'Resolver issued for')).toContain('"first"')
    expect(section(message, 'Requested service')).toContain('"two"')
    expect(message).not.toContain('"other"')
    expect(await second).toBe(2)
    await expect(root.dispose()).rejects.toBe(reason)
  })

  it('retains deferred root paths and separates single-flight consumers from an unrelated initialization', async () => {
    const hold = gate<number>()
    const root = new Container().registerAsyncFactory('gate', () => hold.promise, [])
    const graph = root
      .registerAsyncFactory('fault', () => graph.get('absent' as never), ['gate'])
      .registerAsyncFactory('consumerA', value => value, ['fault'])
      .registerAsyncFactory('consumerB', value => value, ['fault'])
      .registerAsyncFactory('independent', value => value, ['gate'])
    const first = graph.getAsync('consumerA')
    const second = graph.getAsync('consumerB')
    const separate = graph.getAsync('independent')
    const fault = graph.getAsync('fault')
    expect(graph.getAsync('fault')).toBe(fault)
    hold.resolve(3)
    const results = await Promise.allSettled([first, second, fault, separate])
    expect(results[3]).toEqual({status: 'fulfilled', value: 3})
    const reason = (results[0] as PromiseRejectedResult).reason as Error
    expect((results[1] as PromiseRejectedResult).reason).toBe(reason)
    expect((results[2] as PromiseRejectedResult).reason).toBe(reason)
    const message = diagnosticMessage(reason, 'DEPENDENCY_NOT_FOUND')
    expect(section(message, 'Requested service')).toContain('"consumerA"')
    expect(section(message, 'Resolution path')).toMatch(/"consumerA"[\s\S]*"fault"[\s\S]*"absent"/)
    expect(section(message, 'Other requests for this Promise')).toContain('"consumerB"')
    expect(section(message, 'Confirmed Promise waits')).toMatch(/consumerB.*declared async dependency #1/)
    expect(message).not.toContain('independent')
    await expect(graph.dispose()).rejects.toBe(reason)
  })

  it('shows a direct adoption edge distinctly from the declarative edges in an async cycle', async () => {
    const root = new Container()
      .registerAsyncFactory('a', () => c(), [])
      .registerAsyncFactory('b', (value: number) => value, ['a'])
      .registerAsyncFactory('c', (value: number) => value, ['b'])
    const c = () => root.getAsync('c')
    const reason = await rejected(c())
    const message = diagnosticMessage(reason, 'PROMISE_WAIT_CYCLE')
    expect(section(message, 'Closing wait edge')).toMatch(/"a" in root#.*→ "c" in root#.*returned initialization Promise/)
    expect(section(message, 'Promise wait path')).toMatch(/→ "b" .*declared async dependency/)
    await expect(root.dispose()).rejects.toBe(reason)
  })

  it('preserves a user Error unchanged and explains each failure when teardown aggregates it', async () => {
    class NetworkError extends Error {}
    const failure = Object.freeze(new NetworkError('Connection refused'))
    const disposal = Object.freeze(new Error('private cleanup failure'))
    let database!: Promise<never>
    const root = new Container()
      .registerAsyncFactory('database', async () => { throw failure }, [])
      .registerAsyncFactory('api', (value: never) => value, ['database'])
      .registerAsyncFactory('adopter', () => database, [])
      .registerFactory('resource', () => ({[Symbol.dispose]() { throw disposal }}))
    root.get('resource')
    database = root.getAsync('database')
    const api = root.getAsync('api')
    const adoption = root.getAsync('adopter')
    const closing = root.dispose()
    await expect(api).rejects.toBe(failure)
    await expect(adoption).rejects.toBe(failure)
    const reason = await rejected(closing)
    expect(reason).toBeInstanceOf(AggregateError)
    expect((reason as AggregateError).errors).toEqual([failure, disposal])
    expect((reason as AggregateError).errors[0]).toBe(failure)
    expect((reason as AggregateError).errors[1]).toBe(disposal)
    const message = diagnosticMessage(reason, 'TEARDOWN_FAILED')
    expect(section(message, 'Failures in .errors order')).toMatch(/#1 "api".*awaiting cached initialization[\s\S]*Rejected dependency: "database"/)
    expect(section(message, 'Failures in .errors order')).toMatch(/#1 "adopter".*awaiting cached initialization[\s\S]*Rejected dependency: "database"/)
    expect(section(message, 'Failures in .errors order')).toMatch(/#1 "database"[\s\S]*#2 "resource".*invoking \[Symbol.dispose\]/)
    expect(message).not.toContain('Connection refused')
    expect(message).not.toContain('private cleanup failure')
    expect(failure.message).toBe('Connection refused')
  })

  it('reports a disposer that returns its own teardown Promise and preserves its protocol', async () => {
    let finish!: () => void
    let close!: () => Promise<void>
    const prerequisite = new Promise<void>(resolve => { finish = resolve })
    const root = new Container()
      .registerAsyncFactory('prerequisite', () => prerequisite, [])
      .registerFactory('managed', () => ({[Symbol.asyncDispose]: () => close()}))
    const pending = root.getAsync('prerequisite')
    root.get('managed')
    let closing!: Promise<void>
    close = () => closing
    closing = root.dispose()
    finish()
    await pending
    const message = diagnosticMessage(await rejected(closing), 'REENTRANT_DISPOSAL')
    expect(section(message, 'Operation')).toContain('result of [Symbol.asyncDispose]()')
    expect(section(message, 'Disposer in progress')).toContain('"managed"')
  })

  it('identifies both owners of a disposable resource', async () => {
    const shared = {dispose() {}}
    const first = new Container().registerFactory('first', () => shared)
    const second = new Container().registerFactory('alias', () => shared)
    first.get('first')
    second.get('alias')
    const message = diagnosticMessage(await rejected(second.dispose()), 'RESOURCE_OWNERSHIP')
    expect(section(message, 'Attempted cache owner')).toMatch(/"alias".*cache owner root#/)
    expect(section(message, 'Original owner')).toMatch(/"first".*cache owner root#/)
    await first.dispose()
    await second.dispose()
  })

  it('does not describe a Promise-valued sync factory as an async registration', async () => {
    const root = new Container().registerFactory('legacy', () => Promise.resolve(1))
    await root.get('legacy')
    const message = diagnosticMessage(thrown(() => root[Symbol.dispose]()), 'ASYNC_TEARDOWN_REQUIRED')
    expect(message).toContain('cached a thenable service value')
    expect(section(message, 'Resource')).toContain('singleton, sync, factory')
    expect(section(message, 'Possible fixes')).toContain('await container.dispose()')
  })
})

it.skipIf(!hasGc)('does not retain a disposed scope via retained Promise and diagnostic context', async () => {
  async function allocate() {
    const root = new Container().registerAsyncFactory('database', () => 3, [], 'scoped')
    const scope = root.createScope()
    const weak = new WeakRef(scope)
    const retained = scope.getAsync('database')
    await retained
    const failure = thrown(() => scope.get('database' as never))
    // V8's own unformatted stack retains frames. Materialize it to isolate
    // references from InferDI's diagnostic metadata.
    void failure.stack
    await scope.dispose()
    await root.dispose()
    return {weak, retained, failure}
  }

  const {weak, retained, failure} = await allocate()
  expect(await waitForGC(weak)).toBe(true)
  expect(await retained).toBe(3)
  expect(failure.message).toContain('ASYNC_ACCESS')
})

describe('development diagnostic metadata boundaries', () => {
  it('ranks similar keys with stable ties', () => {
    expect(nearKeys('abc', ['acc', 'Abc', 'aac', 'abd', 'z'])).toEqual(['"Abc"', '"aac"', '"abd"'])
    expect(nearKeys('abc', ['abd', 'Abc', 'aac', 'acc'])).toEqual(['"Abc"', '"aac"', '"abd"'])
    expect(diagnostic('INVALID_ARGUMENT', 'Bad argument', ['Use a key.']).message).toContain('Bad argument')
  })

  it('omits callback metadata if its source cannot be read', () => {
    const nativeApply = Reflect.apply
    const nameFailure = function inaccessible() {}
    const apply = vi.spyOn(Reflect, 'apply').mockImplementation((fn, receiver, args) => {
      if (fn === Function.prototype.toString && receiver === nameFailure) throw 'callback source unavailable'
      return nativeApply(fn, receiver, args)
    })
    try {
      expect(callbackName(nameFailure)).toBeUndefined()
    } finally {
      apply.mockRestore()
    }

  })

  it('keeps module, async origin, and lazy path details without source locations', async () => {
    const graph = new Container().use(view => view.registerAsyncFactory('db', () => 1, [], 'singleton', 'dbLazy'))
      .registerAsyncFactory('entry', () => graph.get('absent' as never), ['db'])
    const wrapper = graph.get('dbLazy')
    const cold = thrown(() => graph.get('db' as never)).message
    expect(section(cold, 'Registration modules')).toContain('anonymous module')
    expect(section(cold, 'Async dependency origin')).toContain('"db" (singleton, async, async factory)')
    const error = await rejected(graph.getAsync('entry'))
    expect(section(error.message, 'Resolution path')).toMatch(/"entry"[\s\S]*"absent"/)
    await expect(graph.dispose()).rejects.toBe(error)
    const closed = await rejected(wrapper.get())
    expect(section(closed.message, 'Resolution path')).toContain('lazy companion "dbLazy"')
  })

  it('reports cached and provisioned key collisions using the correct registration origin', async () => {
    const root = new Container().declareScopeInputs<{input: number}>().registerFactory('scoped', () => 1, 'scoped')
    const child = root.createScope({input: 2}).registerValue('local', 5)
    expect(child.get('scoped')).toBe(1)
    for (const [key, detail] of [['scoped', 'factory'], ['local', 'value']]) {
      const error = thrown(() => child.registerValue(key as never, 3))
      expect(section(error.message, 'Conflicting registrations')).toContain(detail)
    }
    expect(thrown(() => root.registerValue(null as never, 0)).message).toContain('Invalid registration key: null')
    await child.dispose()
    await root.dispose()
  })

  it('allows unrelated overrides during delegated creation', async () => {
    const external = new Container().registerFactory('key', () => 1)
    const base = new Container().registerFactory('unrelated', () => 1)
    const root = base.registerFactory('key', () => {
      external.override('key', 2)
      base.override('unrelated', 3)
      return 4
    })
    const leaf = root.createScope()
    expect(leaf.get('key')).toBe(4)
    expect(root.get('unrelated')).toBe(3)
    expect(external.get('key')).toBe(2)
    await leaf.dispose()
    await root.dispose()
    await external.dispose()
  })

  it('does not attribute a redirected public get to a lazy target', () => {
    const root = new Container().registerFactory('target', () => 1, 'singleton', 'lazy')
    const lazy = root.get('lazy')
    const original = root.get.bind(root)
    const redirect = vi.spyOn(root, 'get').mockImplementation(() => original('missing' as never))
    try {
      const message = diagnosticMessage(thrown(() => lazy.get()), 'DEPENDENCY_NOT_FOUND')
      expect(section(message, 'Requested service')).toContain('"missing"')
      expect(section(message, 'Resolution path')).not.toContain('lazy companion')
    } finally {
      redirect.mockRestore()
    }
  })

  it('keeps actual cached dependents distinct from unused diamond declarations', async () => {
    const root = new Container().registerAsyncFactory('provider', () => 1, [])
      .registerAsyncFactory('left', n => n, ['provider'])
      .registerAsyncFactory('right', n => n, ['provider'])
      .registerAsyncFactory('join', (l, r) => l + r, ['left', 'right'])
      .registerAsyncFactory('unused1', n => n, ['provider'])
      .registerAsyncFactory('unused2', n => n, ['provider'])
      .registerAsyncFactory('unusedJoin', (l, r) => l + r, ['unused1', 'unused2'])
    const pending = root.getAsync('join')
    expect(pending).toBe(root.getAsync('join'))
    await pending
    const message = diagnosticMessage(thrown(() => root.get('provider' as never)), 'ASYNC_ACCESS')
    const actual = section(message, 'Known cached consumers')
    expect(actual).toContain('"join"')
    expect(actual.match(/"join"/g)).toHaveLength(1)
    const potential = section(message, 'Other declared dependents (potential)')
    expect(potential).toContain('"unusedJoin"')
    expect(potential.match(/"unusedJoin"/g)).toHaveLength(1)
    expect(potential).not.toMatch(/"(join|right|left)"/)
    await root.dispose()
  })

  it('describes the active cached service if a nested transient attempts to close its owner', async () => {
    let getTransient!: () => unknown
    let close!: () => Promise<void>
    const root = new Container()
      .registerFactory('cached', () => getTransient(), 'scoped')
      .registerFactory('transient', () => close(), 'transient')
    const scope = root.createScope()
    close = () => scope.dispose()
    getTransient = () => scope.get('transient')
    const reason = await rejected(scope.get('cached') as Promise<void>)
    const message = diagnosticMessage(reason, 'DISPOSAL_DURING_INITIALIZATION')
    expect(section(message, 'Requested service')).toContain('"cached"')
    await expect(scope.dispose()).rejects.toBe(reason)
    await root.dispose()
  })
})

describe('development shared Promise context limits', () => {
  it('bounds extra requests and waiters without truncating the causal path', async () => {
    const hold = gate<number>()
    const root = new Container().registerAsyncFactory('gate', () => hold.promise, [])
    const graph = root
      .registerAsyncFactory('fault', () => graph.get('absent' as never), ['gate'])
      .registerAsyncFactory('origin', (a, b) => [a, b], ['fault', 'fault'])
      .registerAsyncFactory('baseLeft', a => a, ['fault'])
      .registerAsyncFactory('baseRight', a => a, ['fault'])
      .registerAsyncFactory('join', (a, b) => [a, b], ['baseLeft', 'baseRight'])
    const all: Promise<unknown>[] = [graph.getAsync('origin'), graph.getAsync('join')]
    for (let i = 0; i < 20; i++) {
      Reflect.apply(graph.registerAsyncFactory, graph, ['consumer' + i, (n: unknown) => n, ['fault']])
      all.push(graph.getAsync(('consumer' + i) as never))
    }
    const settled = Promise.allSettled(all)
    hold.resolve(1)
    const result = (await settled)[0] as PromiseRejectedResult
    expect(section(result.reason.message, 'Requested service')).toContain('"origin"')
    expect(section(result.reason.message, 'Other requests for this Promise')).toContain('Additional requests or waiters omitted')
    expect(section(result.reason.message, 'Confirmed Promise waits')).toMatch(/join.*base/)
    await expect(graph.dispose()).rejects.toBe(result.reason)
  })

  it('identifies different symbols in the same Promise wait cycle', async () => {
    const a = Symbol('cycle')
    const b = Symbol('cycle')
    let readB!: () => Promise<unknown>
    const root = new Container()
      .registerAsyncFactory(a, () => readB(), [])
      .registerAsyncFactory(b, n => n, [a])
    readB = () => root.getAsync(b)
    const reason = await rejected(readB())
    const message = diagnosticMessage(reason, 'PROMISE_WAIT_CYCLE')
    expect(section(message, 'Promise wait path')).toContain('Symbol(cycle)#1')
    expect(section(message, 'Promise wait path')).toContain('Symbol(cycle)#2')
    expect(section(message, 'Requested service')).toContain('Symbol(cycle)#2')
    expect(section(message, 'Closing wait edge')).toMatch(/Symbol\(cycle\)#1.*→ Symbol\(cycle\)#2/)
    await expect(root.dispose()).rejects.toBe(reason)
  })

  it('reports a Promise wait cycle closed by a disposer reading another service', async () => {
    const hold = gate<void>()
    let getOther!: () => Promise<unknown>
    const root = new Container().registerAsyncFactory('gate', () => hold.promise, [])
      .registerFactory('disposer', () => ({[Symbol.asyncDispose]: () => getOther()}))
    const other = new Container().registerAsyncFactory('service', () => root.dispose(), [])
    getOther = () => other.getAsync('service')
    const initialization = root.getAsync('gate')
    root.get('disposer')
    const closing = root.dispose()
    const pending = getOther()
    await Promise.resolve()
    hold.resolve()
    await initialization
    const outcomes = await Promise.allSettled([closing, pending])
    const error = (outcomes[0] as PromiseRejectedResult).reason as Error
    expect((outcomes[1] as PromiseRejectedResult).reason).toBe(error)
    const message = diagnosticMessage(error, 'PROMISE_WAIT_CYCLE')
    expect(section(message, 'Closing wait edge')).toMatch(/container disposal.*→ "service".*Symbol.asyncDispose/)
    expect(section(message, 'Resource being closed')).toContain('"disposer"')
    await expect(other.dispose()).rejects.toBe(error)
  })

  it.each(['single dependency', 'multiple dependencies', 'teardown', 'adoption'] as const)(
    'preserves a defensive failure while adopting ownership during %s', async mode => {
      const failure = new Error('ownership observation failed')
      const resource = {x: 1}
      const original = WeakMap.prototype.has
      const root = new Container()
        .registerAsyncFactory('resource', () => resource, [])
        .registerAsyncFactory('extra', () => 1, [])
        .registerAsyncFactory('single', value => value, ['resource'])
        .registerAsyncFactory('many', (value, n) => [value, n], ['resource', 'extra'])
        .registerAsyncFactory('adopter', () => root.getAsync('resource'), [])
      const trap = vi.spyOn(WeakMap.prototype, 'has').mockImplementation(function (value: object) {
        if (value === resource) throw failure
        return Reflect.apply(original, this, [value])
      })
      try {
        if (mode === 'teardown') {
          const pending = root.getAsync('resource')
          await expect(root.dispose()).rejects.toBe(failure)
          await expect(pending).resolves.toBe(resource)
        } else if (mode === 'adoption') {
          await expect(root.getAsync('adopter')).rejects.toBe(failure)
        } else {
          await expect(mode === 'single dependency' ? root.getAsync('single') : root.getAsync('many')).rejects.toBe(failure)
        }
      } finally {
        trap.mockRestore()
      }
      if (mode !== 'teardown') await expect(root.dispose()).rejects.toBe(failure)
    }
  )
})
