import {Container as Production} from '@inferdi/inferdi/production'
import {Container as Development} from '@inferdi/inferdi/development'
import {Elysia, bytes, sse, t} from 'elysia'
import {trace} from 'elysia/trace'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {inferdiElysia, skipInferdiDispose, type InferdiElysiaLifecycleContext} from '../src/index'

const request = (path = '/', init?: RequestInit) => new Request('http://localhost' + path, init)
const drain = () => new Promise<void>(resolve => setImmediate(resolve))

function structuralRoot(dispose = vi.fn<() => void>()) {
  const createScope = vi.fn(() => ({dispose}))
  return {createScope}
}

afterEach(() => vi.restoreAllMocks())

describe.each([['production', Production], ['development', Development]] as const)('%s', (_, Container) => {
  it('creates ready scopes after validation without taking ownership of root or inputs', async () => {
    const resourceDisposed = vi.fn()
    const external = {dispose: vi.fn()}
    const root = new Container().declareScopeInputs<{tenant: string, external: typeof external}>()
      .registerFactory('counter', () => ({dispose: resourceDisposed}), 'scoped')
      .registerAsyncFactory('asyncValue', async () => 10, [], 'scoped')
    const scopes: object[] = []
    const app = new Elysia().use(inferdiElysia({
      container: root,
      createScope(container, {body}) {
        const scope = container.createScope({tenant: (body as {tenant: string}).tenant, external})
        scopes.push(scope)
        return scope
      },
      setupScope(scope) {
        expect(scope.get('tenant')).toBe('alpha')
      }
    })).post('/', {body: t.Object({tenant: t.String()})}, async ({di}) => {
      const {scope} = di
      expect(scope).toBe(scopes.at(-1))
      expect(scope.get('counter')).toBe(scope.get('counter'))
      expect(scope.get('external')).toBe(external)
      return scope.getAsync('asyncValue')
    })
    const post = (body: string) => request('/', {method: 'POST', headers: {'content-type': 'application/json'}, body})
    expect((await app.handle(post('{}'))).status).toBe(422)
    expect(scopes).toHaveLength(0)
    for (let i = 0; i < 2; i++) expect(await (await app.handle(post('{"tenant":"alpha"}'))).text()).toBe('10')
    await drain()
    expect(scopes[0]).not.toBe(scopes[1])
    expect(resourceDisposed).toHaveBeenCalledTimes(2)
    expect(root.disposed).toBe(false)
    expect(external.dispose).not.toHaveBeenCalled()
  })

  it('disposes asynchronously initialized services via core disposal', async () => {
    const release = Promise.withResolvers<{[Symbol.asyncDispose](): Promise<void>}>()
    const disposed = Promise.withResolvers<void>()
    const root = new Container().registerAsyncFactory('service', () => release.promise, [], 'scoped')
    const app = new Elysia().use(inferdiElysia({container: root})).get('/', ({di}) => {
      void di.scope.getAsync('service')
      return 'ok'
    })
    expect(await (await app.handle(request())).text()).toBe('ok')
    release.resolve({async [Symbol.asyncDispose]() { disposed.resolve() }})
    await disposed.promise
    expect(root.disposed).toBe(false)
  })
})

it.each(['root', ''] as const)('preserves the plain root and creates no scope for key %j', async key => {
  const root = structuralRoot()
  const app = new Elysia().use(inferdiElysia({container: root, scopePerRequest: false, key}))
    .get('/', ctx => String(ctx[key]?.scope === root))
  expect(await (await app.handle(request())).text()).toBe('true')
  expect(root.createScope).not.toHaveBeenCalled()
})

it('rejects reserved native, lifecycle and internal keys before plugin installation', () => {
  const root = structuralRoot()
  for (const key of ['defer', 'phase', '__proto__', 'constructor', 'prototype', '~afterResponse', '_arf', 'contentType']) {
    for (const scopePerRequest of [false, true]) {
      expect(() => Reflect.apply(inferdiElysia, undefined, [{container: root, key, scopePerRequest}]))
        .toThrow(`context key "${key}" is reserved`)
    }
  }
})

it('preserves error responses and cleanup with an ordinary custom slot', async () => {
  const dispose = vi.fn()
  const failure = new Error('route error')
  const seen = vi.fn()
  const app = new Elysia().use(inferdiElysia({container: structuralRoot(dispose), key: '_application'}))
    .onError(({error}) => {
      seen(error)
      return new Response('handled', {status: 418})
    })
    .get('/', () => { throw failure })
  const response = await app.handle(request())
  expect(response.status).toBe(418)
  expect(await response.text()).toBe('handled')
  await drain()
  expect(seen).toHaveBeenCalledExactlyOnceWith(failure)
  expect(dispose).toHaveBeenCalledOnce()
})

it('preserves native contentType and the root slot during custom parsing', async () => {
  const root = structuralRoot()
  const parse = vi.fn()
  const app = new Elysia().use(inferdiElysia({container: root, scopePerRequest: false, key: 'binding'}))
    .onParse(({contentType, binding}) => {
      parse(contentType, binding.scope)
      return 'parsed'
    })
    .post('/', ({body, binding}) => [body, binding.scope === root])
  const response = await app.handle(request('/', {
    method: 'POST', headers: {'content-type': 'text/plain'}, body: 'content'
  }))
  expect(await response.json()).toEqual(['parsed', true])
  expect(parse).toHaveBeenCalledExactlyOnceWith('text/plain', root)
})

it('leaves an unread malformed body alone for both default and computed slots', async () => {
  const root = structuralRoot()
  const makeRequest = () => request('/', {
    method: 'POST', headers: {'content-type': 'application/json', cookie: 'a=b'}, body: '{broken'
  })
  const defaultApp = new Elysia().use(inferdiElysia({container: root})).post('/', () => 'ok')
  const keyedApp = new Elysia().use(inferdiElysia({container: root, key: 'other'})).post('/', () => 'ok')
  for (const app of [new Elysia().post('/', () => 'ok'), defaultApp, keyedApp]) {
    const input = makeRequest()
    expect((await app.handle(input)).status).toBe(200)
    expect(input.bodyUsed).toBe(false)
  }
  await drain()
  expect(root.createScope).toHaveBeenCalledTimes(2)
})

it('shares skip across plugins in one invocation and isolates reuse of a Request', async () => {
  const first = vi.fn()
  const second = vi.fn()
  const a = inferdiElysia({container: structuralRoot(first)})
  const b = inferdiElysia({container: structuralRoot(second), key: 'other'})
  let count = 0
  const sets: object[] = []
  const app = new Elysia().use(a).use(a).use(b)
    .mapDerive(({di, other, set}) => {
      sets.push(set)
      return {di, other}
    })
    .get('/', ({set, di, other}) => {
      expect(set).toBe(sets.at(-1))
      if (count++ === 0) skipInferdiDispose({set})
      expect(di.scope.dispose).toBe(first)
      expect(other.scope.dispose).toBe(second)
      return 'ok'
    })
  const input = request()
  await Promise.all([app.handle(input), app.handle(input)])
  await drain()
  expect(sets[0]).not.toBe(sets[1])
  expect(first).toHaveBeenCalledTimes(1)
  expect(second).toHaveBeenCalledTimes(1)
})

it('runs shadowed cleanup callbacks serially with their own slot', async () => {
  const events: string[] = []
  const gate = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const first = structuralRoot()
  const second = structuralRoot()
  const app = new Elysia().use(inferdiElysia({
    container: first,
    async disposeScope(scope, ctx) {
      expect(ctx.di.scope).toBe(scope)
      expect(scope).toBe(first.createScope.mock.results[0]!.value)
      events.push('first starts')
      started.resolve()
      await gate.promise
      scope.dispose()
      events.push('first ends')
    }
  })).use(inferdiElysia({
    container: second,
    autoDispose(ctx) {
      expect(ctx.di.scope).toBe(second.createScope.mock.results[0]!.value)
      events.push('second predicate')
      return true
    },
    disposeScope(scope, ctx) {
      expect(ctx.di.scope).toBe(scope)
      events.push('second disposes')
      scope.dispose()
    }
  })).get('/', ({di}) => {
    expect(di.scope).toBe(second.createScope.mock.results[0]!.value)
    return 'ok'
  })
  await app.handle(request())
  await started.promise
  expect(events).toEqual(['first starts'])
  gate.resolve()
  await drain()
  expect(events).toEqual(['first starts', 'first ends', 'second predicate', 'second disposes'])
})

it.each([false, true])('preserves setup failure and the original visible slot (async %s)', async asynchronous => {
  const setupError = new Error('setup')
  const cleanupError = new Error('cleanup')
  const outer = structuralRoot()
  const inner = structuralRoot()
  const seen = vi.fn()
  const disposeScope = vi.fn((scope, context: InferdiElysiaLifecycleContext<InferdiScope>) => {
    expect(context.di.scope).toBe(scope)
    expect(context.di.scope.dispose).toBe(inner.createScope.mock.results[0]!.value.dispose)
    expect(context.error).toBe(setupError)
    expect(context.phase).toBe('setup')
    throw cleanupError
  })
  const app = new Elysia().use(inferdiElysia({container: outer}))
    .use(inferdiElysia({
      container: inner,
      createScope: (root, ctx) => {
        skipInferdiDispose(ctx)
        return root.createScope()
      },
      autoDispose: false,
      setupScope(scope) {
        expect(scope).toBe(inner.createScope.mock.results[0]!.value)
        if (asynchronous) return Promise.reject(setupError)
        throw setupError
      },
      disposeScope,
      onDisposeError: seen
    }))
    .onError(context => {
      expect(context.error).toBe(setupError)
      expect('di' in context && (context.di as {scope: unknown}).scope).toBe(outer.createScope.mock.results[0]!.value)
      return new Response('setup error', {status: 418})
    })
    .get('/', () => 'unexpected')
  const response = await app.handle(request())
  expect(response.status).toBe(418)
  expect(await response.text()).toBe('setup error')
  expect(disposeScope).toHaveBeenCalledTimes(1)
  expect(seen).toHaveBeenCalledWith(cleanupError, expect.objectContaining({phase: 'setup'}))
})

type InferdiScope = ReturnType<ReturnType<typeof structuralRoot>['createScope']>

it.each([false, true])('surfaces creation failures without disposing a missing scope (async %s)', async asynchronous => {
  const error = new Error('create')
  const disposeScope = vi.fn()
  const app = new Elysia().use(inferdiElysia({
    container: structuralRoot(),
    createScope() {
      if (asynchronous) return Promise.reject(error)
      throw error
    },
    disposeScope
  })).onError(({error: actual}) => {
    expect(actual).toBe(error)
    return new Response('failed', {status: 409})
  }).get('/', () => 'unexpected')
  expect((await app.handle(request())).status).toBe(409)
  await drain()
  expect(disposeScope).not.toHaveBeenCalled()
})

it.each([false, true])('overrides skip for observed errors (early hook answers %s)', async early => {
  const error = new Error('handler')
  const dispose = vi.fn()
  const app = new Elysia()
  const answer = ({error: actual}: {error: unknown}) => {
    expect(actual).toBe(error)
    return new Response('handled', {status: 409})
  }
  if (early) app.onError(answer)
  app.use(inferdiElysia({container: structuralRoot(dispose)}))
  if (!early) app.onError(answer)
  app.get('/', ctx => {
    skipInferdiDispose(ctx)
    throw error
  })
  expect((await app.handle(request())).status).toBe(409)
  await drain()
  expect(dispose).toHaveBeenCalledTimes(early ? 0 : 1)
})

it('passes an observed undefined error as an error phase', async () => {
  const disposeScope = vi.fn()
  const app = new Elysia().use(inferdiElysia({container: structuralRoot(), disposeScope}))
    .get('/', ctx => {
      skipInferdiDispose(ctx)
      throw undefined
    })
  expect((await app.handle(request())).status).toBe(500)
  await drain()
  expect(disposeScope).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({phase: 'error', error: undefined}))
})

it('supports explicit manual ownership on normal responses and observed route errors', async () => {
  const dispose = vi.fn()
  const root = structuralRoot(dispose)
  const app = new Elysia().use(inferdiElysia({container: root, autoDispose: false}))
    .get('/', () => 'ok')
    .get('/error', () => { throw new Error('route') })
  expect((await app.handle(request())).status).toBe(200)
  expect((await app.handle(request('/error'))).status).toBe(500)
  await drain()
  expect(dispose).not.toHaveBeenCalled()
  for (const result of root.createScope.mock.results) result.value.dispose()
  expect(dispose).toHaveBeenCalledTimes(2)
})

it.each([false, true])('supports an ownership predicate with no disposal on false (async %s)', async asynchronous => {
  const dispose = vi.fn()
  const predicate = vi.fn(() => asynchronous ? Promise.resolve(false) : false)
  const app = new Elysia().use(inferdiElysia({container: structuralRoot(dispose), autoDispose: predicate}))
    .get('/', () => 'ok')
  await app.handle(request())
  await drain()
  expect(predicate).toHaveBeenCalledOnce()
  expect(dispose).not.toHaveBeenCalled()
})

it.each([false, true])('still disposes after a failing predicate and routes failures separately (async %s)', async asynchronous => {
  const predicateError = new Error('predicate')
  const disposeError = new Error('dispose')
  const handlerError = new Error('sink')
  const log = vi.spyOn(console, 'error').mockImplementation(() => { throw new Error('logger') })
  const onDisposeError = vi.fn((error: unknown) => {
    if (error === disposeError) return
    if (asynchronous) return Promise.reject(handlerError)
    throw handlerError
  })
  const app = new Elysia().use(inferdiElysia({
    container: structuralRoot(),
    autoDispose() {
      if (asynchronous) return Promise.reject(predicateError)
      throw predicateError
    },
    disposeScope() {
      if (asynchronous) return Promise.reject(disposeError)
      throw disposeError
    },
    onDisposeError
  })).get('/', () => new Response('intact', {status: 201, headers: {'x-result': 'ok'}}))
  const response = await app.handle(request())
  expect(response.status).toBe(201)
  expect(response.headers.get('x-result')).toBe('ok')
  expect(await response.text()).toBe('intact')
  await drain()
  expect(onDisposeError.mock.calls.map(args => args[0])).toEqual([predicateError, disposeError])
  expect(log).toHaveBeenCalledOnce()
  expect(log.mock.calls[0]![1].err.errors).toEqual([predicateError, handlerError])
})

it.each([false, true])('logs a standalone default disposal failure (async %s)', async asynchronous => {
  const error = new Error('dispose')
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const app = new Elysia().use(inferdiElysia({
    container: structuralRoot(() => {
      if (asynchronous) return Promise.reject(error)
      throw error
    }),
    autoDispose: true
  })).get('/', () => 'ok')
  await app.handle(request())
  await drain()
  expect(log).toHaveBeenCalledWith(expect.any(String), {err: error, phase: 'afterResponse'})
})

it('logs unhandled custom cleanup errors and waits for an asynchronous error handler', async () => {
  const error = new Error('dispose')
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const root = structuralRoot()
  const app = new Elysia().use(inferdiElysia({
    container: root,
    disposeScope: async () => { throw error }
  })).use(inferdiElysia({
    container: root,
    disposeScope: async () => { throw error },
    onDisposeError: async actual => { expect(actual).toBe(error) }
  })).get('/', () => 'ok')
  await app.handle(request())
  await drain()
  expect(log).toHaveBeenCalledExactlyOnceWith(expect.any(String), {err: error, phase: 'afterResponse'})
})

it.each(['factory', 'setup'] as const)('disposes even in manual mode when aborted during async %s', async phase => {
  const recorder = vi.fn()
  const controller = new AbortController()
  const reason = new Error('aborted')
  const entered = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  const handler = vi.fn(() => 'unexpected')
  const root = structuralRoot()
  const setup = vi.fn(() => {
    if (phase === 'setup') {
      entered.resolve()
      return gate.promise
    }
  })
  const app = new Elysia().use(inferdiElysia({
    container: root,
    autoDispose: false,
    createScope(owner, ctx) {
      skipInferdiDispose(ctx)
      if (phase === 'setup') return owner.createScope()
      entered.resolve()
      return gate.promise.then(() => owner.createScope())
    },
    setupScope: setup,
    disposeScope(scope, ctx) {
      expect(ctx.di.scope).toBe(scope)
      recorder(ctx.phase, ctx.error)
    }
  })).get('/', handler)
  const pending = app.handle(request('/', {signal: controller.signal}))
  await entered.promise
  controller.abort(reason)
  gate.resolve()
  await pending
  await drain()
  expect(handler).not.toHaveBeenCalled()
  expect(setup).toHaveBeenCalledTimes(phase === 'setup' ? 1 : 0)
  expect(recorder).toHaveBeenCalledExactlyOnceWith('setup', reason)
})

it.each([false, true])('checks for abort at the asynchronous handoff boundary (early abort %s)', async early => {
  const controller = new AbortController()
  const reason = new Error('handoff race')
  const gate = Promise.withResolvers<void>()
  const called = Promise.withResolvers<void>()
  const handler = vi.fn(() => 'ok')
  const cleanup = vi.fn()
  const root = structuralRoot()
  const plugin = inferdiElysia({
    container: root,
    autoDispose: false,
    setupScope() {
      called.resolve()
      return gate.promise
    },
    disposeScope(_scope, ctx) {
      cleanup(ctx.phase, ctx.error)
    }
  })
  const app = new Elysia().use(plugin).get('/', handler)
  const response = app.handle(request('/', {signal: controller.signal}))
  await called.promise
  gate.resolve()
  if (early) queueMicrotask(() => controller.abort(reason))
  else await response.then(() => controller.abort(reason))
  expect(await (await response).text()).toBe(early ? '' : 'ok')
  await drain()
  expect(handler).toHaveBeenCalledTimes(early ? 0 : 1)
  if (early) expect(cleanup).toHaveBeenCalledExactlyOnceWith('setup', reason)
  else expect(cleanup).not.toHaveBeenCalled()
})

it.each(['before', 'short', 'error'] as const)('respects manual ownership around an async derive (%s)', async outcome => {
  const dispose = vi.fn()
  const root = structuralRoot(dispose)
  const handler = vi.fn()
  const entered = vi.fn()
  const failure = new Error('before handle')
  const app = new Elysia()
  if (outcome === 'before') app.onBeforeHandle(() => new Response('early', {status: 403}))
  const composed = app.use(inferdiElysia({
    container: root,
    autoDispose: false,
    async setupScope() {}
  })).onBeforeHandle(({di}) => {
    entered(di.scope)
    if (outcome === 'error') throw failure
    return new Response('early', {status: 403})
  }).onError(({error}) => {
    expect(error).toBe(failure)
    return new Response('error', {status: 418})
  }).get('/', handler)
  expect((await composed.handle(request())).status).toBe(outcome === 'error' ? 418 : 403)
  await drain()
  expect(handler).not.toHaveBeenCalled()
  expect(dispose).not.toHaveBeenCalled()
  if (outcome === 'before') {
    expect(root.createScope).not.toHaveBeenCalled()
    expect(entered).not.toHaveBeenCalled()
  } else {
    expect(entered).toHaveBeenCalledExactlyOnceWith(root.createScope.mock.results[0]!.value)
    root.createScope.mock.results[0]!.value.dispose()
  }
})

it.each([false, true])('honors policy when a trace callback throws after exposure (manual %s)', async manual => {
  const dispose = vi.fn()
  const cleanup = vi.fn()
  const seen = vi.fn()
  const handler = vi.fn()
  const failure = new Error('trace')
  const root = structuralRoot(dispose)
  const app = new Elysia().use(trace()).use(inferdiElysia({
    container: root,
    autoDispose: manual ? false : ({phase, error}) => {
      seen(phase, error)
      return true
    },
    async setupScope() {},
    disposeScope(scope, ctx) {
      cleanup(ctx.phase, ctx.error, ctx.di.scope)
      scope.dispose()
    }
  })).trace(({context, onBeforeHandle}) => {
    void onBeforeHandle(({onEvent}) => onEvent(({index, onStop}) => {
      if (index === 0) void onStop(() => {
        expect(context.di.scope).toBe(root.createScope.mock.results[0]!.value)
        throw failure
      })
    }))
  }).onError(({error}) => {
    expect(error).toBe(failure)
    return new Response('trace failed', {status: 418})
  }).get('/', handler)

  expect((await app.handle(request())).status).toBe(418)
  await drain()
  expect(handler).not.toHaveBeenCalled()
  const scope = root.createScope.mock.results[0]!.value
  if (manual) {
    expect(cleanup).not.toHaveBeenCalled()
    expect(dispose).not.toHaveBeenCalled()
    scope.dispose()
  } else {
    expect(seen).toHaveBeenCalledExactlyOnceWith('error', failure)
    expect(cleanup).toHaveBeenCalledExactlyOnceWith('error', failure, scope)
    expect(dispose).toHaveBeenCalledOnce()
  }
})

it('disposes even in manual mode when synchronous creation aborts the request', async () => {
  const controller = new AbortController()
  const reason = new Error('aborted in createScope')
  const dispose = vi.fn()
  const handler = vi.fn()
  const root = {createScope() {
    controller.abort(reason)
    return {dispose}
  }}
  const app = new Elysia().use(inferdiElysia({container: root, autoDispose: false})).get('/', handler)
  await app.handle(request('/', {signal: controller.signal}))
  await drain()
  expect(handler).not.toHaveBeenCalled()
  expect(dispose).toHaveBeenCalledOnce()
})

it('closes an automatically owned scope on a before-handle short circuit', async () => {
  const dispose = vi.fn()
  const handler = vi.fn()
  const app = new Elysia().use(inferdiElysia({container: structuralRoot(dispose)}))
    .onBeforeHandle(() => new Response('short', {status: 403}))
    .get('/', handler)
  expect((await app.handle(request())).status).toBe(403)
  await drain()
  expect(handler).not.toHaveBeenCalled()
  expect(dispose).toHaveBeenCalledOnce()
})

const encoder = new TextEncoder()
function delayedStream(gate: Promise<void>) {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      await gate
      controller.enqueue(encoder.encode('body'))
      controller.close()
    }
  }, {highWaterMark: 0})
}

it.each(['generator', 'sse', 'stream'] as const)('waits for normal %s completion', async kind => {
  const dispose = vi.fn()
  const gate = Promise.withResolvers<void>()
  const app = new Elysia().use(inferdiElysia({container: structuralRoot(dispose)}))
  if (kind === 'stream') app.get('/', () => delayedStream(gate.promise))
  else app.get('/', async function* () {
    yield kind === 'sse' ? sse('first') : 'first'
    await gate.promise
    expect(dispose).not.toHaveBeenCalled()
    yield kind === 'sse' ? sse('last') : 'last'
  })
  const response = await app.handle(request())
  await drain()
  expect(dispose).not.toHaveBeenCalled()
  gate.resolve()
  expect(await response.text()).toContain(kind === 'stream' ? 'body' : 'last')
  await drain()
  expect(dispose).toHaveBeenCalledOnce()
})

it('cleans up when the client cancels an observed stream', async () => {
  const ended = vi.fn()
  const canceled = vi.fn()
  const app = new Elysia().use(inferdiElysia({container: structuralRoot(ended)}))
    .get('/', () => new ReadableStream({
      pull(controller) { controller.enqueue(encoder.encode('one')) },
      cancel: canceled
    }, {highWaterMark: 0}))
  const response = await app.handle(request())
  const reader = response.body!.getReader()
  expect((await reader.read()).done).toBe(false)
  expect(ended).not.toHaveBeenCalled()
  await reader.cancel()
  await drain()
  expect(canceled).toHaveBeenCalledOnce()
  expect(ended).toHaveBeenCalledOnce()
})

it.each(['response', 'bytes', 'mapResponse'] as const)('leaves %s body ownership explicit', async kind => {
  const dispose = vi.fn()
  const owned = structuralRoot(dispose)
  const gate = Promise.withResolvers<void>()
  const app = new Elysia().use(inferdiElysia({container: owned}))
  if (kind === 'mapResponse') app.mapResponse(() => new Response(delayedStream(gate.promise)))
  app.get('/', ({di, ...context}) => {
    skipInferdiDispose(context)
    if (kind === 'mapResponse') return 'payload'
    return kind === 'bytes' ? bytes(delayedStream(gate.promise)) : new Response(delayedStream(gate.promise))
  })
  const response = await app.handle(request())
  await drain()
  expect(dispose).not.toHaveBeenCalled()
  gate.resolve()
  expect(await response.text()).toBe('body')
  await drain()
  expect(dispose).not.toHaveBeenCalled()
  owned.createScope.mock.results[0]!.value.dispose()
  expect(dispose).toHaveBeenCalledOnce()
})

it('bounds automatic cleanup for Response(ReadableStream) to Elysia’s response boundary', async () => {
  const dispose = vi.fn()
  const gate = Promise.withResolvers<void>()
  const app = new Elysia().use(inferdiElysia({container: structuralRoot(dispose)}))
    .get('/', () => new Response(delayedStream(gate.promise)))
  const response = await app.handle(request())
  await drain()
  expect(dispose).toHaveBeenCalledOnce()
  gate.resolve()
  expect(await response.text()).toBe('body')
})

it('awaits asynchronous default disposal before surfacing a setup failure', async () => {
  const clean = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const failure = new Error('setup')
  const onError = vi.fn(({error}) => {
    expect(error).toBe(failure)
    return new Response('setup fault', {status: 418})
  })
  const root = structuralRoot(() => {
    started.resolve()
    return clean.promise
  })
  const app = new Elysia().use(inferdiElysia({
    container: root,
    setupScope() { throw failure }
  })).onError(onError).get('/', () => 'unexpected')
  const response = app.handle(request())
  await started.promise
  expect(onError).not.toHaveBeenCalled()
  clean.resolve()
  expect((await response).status).toBe(418)
  expect(onError).toHaveBeenCalledOnce()
})

it('routes errors to a custom sink when using the default disposer', async () => {
  const cleanup = new Error('cleanup')
  const onDisposeError = vi.fn()
  const app = new Elysia().use(inferdiElysia({
    container: structuralRoot(() => { throw cleanup }),
    onDisposeError
  })).get('/', () => 'ok')
  await app.handle(request())
  await drain()
  expect(onDisposeError).toHaveBeenCalledExactlyOnceWith(cleanup, expect.objectContaining({phase: 'afterResponse'}))
})

it.each([false, true])('hands off the factory result without a setup hook (async %s)', async asynchronous => {
  const dispose = vi.fn()
  const root = structuralRoot(dispose)
  let owned: InferdiScope | undefined
  const app = new Elysia().use(inferdiElysia({
    container: root,
    autoDispose: false,
    createScope(owner) {
      const result = owner.createScope()
      return asynchronous ? Promise.resolve(result) : result
    }
  })).get('/', ({di}) => {
    owned = di.scope
    return 'ok'
  })
  expect(await (await app.handle(request())).text()).toBe('ok')
  await drain()
  expect(owned).toBe(root.createScope.mock.results[0]!.value)
  expect(dispose).not.toHaveBeenCalled()
  owned!.dispose()
  expect(dispose).toHaveBeenCalledOnce()
})

it('allows Standard Schema to replace entire input fields before derive', async () => {
  const seen: unknown[] = []
  const schema = {'~standard': {version: 1, vendor: 'test', validate: () => ({value: null})}} as const
  const app = new Elysia().use(inferdiElysia({
    container: structuralRoot(),
    setupScope(_scope, {headers, query, params}) {
      seen.push(headers, query, params)
    }
  })).get('/:id', {params: schema, headers: schema, query: schema}, () => 'ok')
  expect((await app.handle(request('/x?id=x', {headers: {id: 'x'}}))).status).toBe(200)
  expect(seen).toEqual([null, null, null])
})
