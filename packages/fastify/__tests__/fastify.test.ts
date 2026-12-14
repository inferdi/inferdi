import http from 'node:http'
import {PassThrough} from 'node:stream'
import type {AddressInfo} from 'node:net'
import Fastify, {
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyRequest
} from 'fastify'
import {describe, expect, it, vi} from 'vitest'
import {Container as ProductionContainer} from '@inferdi/inferdi/production'
import {Container as DevelopmentContainer} from '@inferdi/inferdi/development'
import {
  createInferdiFastifyPlugin,
  inferdiFastify,
  skipInferdiDispose,
  type InferdiScope,
  type ScopedOptions
} from '../src/index'

async function listenOn(app: FastifyInstance): Promise<number> {
  await app.listen({ port: 0, host: '127.0.0.1' })
  const address = app.server.address() as AddressInfo
  return address.port
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 3000
): Promise<void> {
  const start = Date.now()
  while (!predicate() && Date.now() - start < timeoutMs) {
    await delay(5)
  }
}

type RequestWithScope = FastifyRequest & { di: TestScope | null }
type InstanceWithRoot = FastifyInstance & { di: TestRoot }

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/*
 * Minimal Pino-compatible logger that captures `request.log.error(...)` calls,
 * so tests can assert what the default disposal sink received
 */
function makeLogger(sink: unknown[]): FastifyBaseLogger {
  const logger = {
    level: 'error',
    silent() {},
    trace() {},
    debug() {},
    info() {},
    warn() {},
    error(obj: unknown) {
      sink.push(obj)
    },
    fatal() {},
    child() {
      return logger
    }
  }
  return logger as unknown as FastifyBaseLogger
}

function loggedError(entry: unknown): unknown {
  return (entry as { err: unknown }).err
}

// A logger whose `error(...)` throws, used to prove the fallback log is guarded
function makeThrowingLogger(loggerError: Error): FastifyBaseLogger {
  const logger = {
    level: 'error',
    silent() {},
    trace() {},
    debug() {},
    info() {},
    warn() {},
    error() {
      throw loggerError
    },
    fatal() {},
    child() {
      return logger
    }
  }
  return logger as unknown as FastifyBaseLogger
}

class TestScope implements InferdiScope {
  disposeCalls = 0
  disposed = false
  requestId = ''

  constructor(
    private readonly options: {
      readonly disposeDelay?: number
      readonly disposeError?: Error
      readonly disposeSyncError?: Error
      readonly disposeSync?: boolean
    } = {}
  ) {}

  get(key: 'users') {
    return {
      profile: (id: string) => ({ id, requestId: this.requestId })
    }
  }

  dispose(): void | Promise<void> {
    this.disposeCalls += 1

    if (this.options.disposeSyncError !== undefined) {
      throw this.options.disposeSyncError
    }

    if (this.options.disposeSync === true) {
      this.disposed = true
      return
    }

    return this.disposeAsync()
  }

  private async disposeAsync(): Promise<void> {
    if (this.options.disposeDelay !== undefined) {
      await delay(this.options.disposeDelay)
    }
    this.disposed = true
    if (this.options.disposeError !== undefined) {
      throw this.options.disposeError
    }
  }
}

class TestRoot implements InferdiScope {
  scopes: TestScope[] = []
  createScopeCalls = 0
  disposeCalls = 0
  disposed = false
  nextScope: TestScope | undefined
  disposeError: Error | undefined
  disposeSyncError: Error | undefined

  createScope() {
    this.createScopeCalls += 1
    const scope = this.nextScope ?? new TestScope()
    this.nextScope = undefined
    this.scopes.push(scope)
    return scope
  }

  get(key: 'health') {
    return {
      check: () => 'ok'
    }
  }

  dispose(): void | Promise<void> {
    this.disposeCalls += 1
    if (this.disposeSyncError !== undefined) {
      throw this.disposeSyncError
    }
    return this.disposeAsync()
  }

  private async disposeAsync(): Promise<void> {
    this.disposed = true
    if (this.disposeError !== undefined) {
      throw this.disposeError
    }
  }
}

describe('@inferdi/fastify', () => {
  it('drains a scope after setup finishes when setup already sent a response', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const responseHook = deferred()
    const releaseSetup = deferred()
    const cleaned = deferred()
    const handler = vi.fn()
    app.register(createInferdiFastifyPlugin({
      container: root,
      async setupScope(scope, _request, reply) {
        reply.send('sent during setup')
        await releaseSetup.promise
        expect(scope.disposeCalls).toBe(0)
      },
      async disposeScope(scope, request) {
        expect((request as RequestWithScope).di).toBe(scope)
        await scope.dispose()
        cleaned.resolve()
      }
    }))
    app.addHook('onResponse', async () => { responseHook.resolve() })
    app.get('/', handler)

    try {
      const request = app.inject('/')
      await responseHook.promise
      expect(root.scopes[0]?.disposeCalls).toBe(0)
      releaseSetup.resolve()
      expect((await request).body).toBe('sent during setup')
      await cleaned.promise
      expect(handler).not.toHaveBeenCalled()
      expect(root.scopes[0]?.disposeCalls).toBe(1)
    } finally {
      releaseSetup.resolve()
      await app.close()
    }
  })

  it('creates one request scope and disposes it after a successful response', async () => {
    const app = Fastify()
    const root = new TestRoot()

    app.register(inferdiFastify, { container: root })
    app.get('/users/:id', async (request) => {
      const scope = (request as RequestWithScope).di
      const { id } = request.params as { id: string }
      return scope?.get('users').profile(id)
    })

    const response = await app.inject('/users/42')

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.body)).toEqual({ id: '42', requestId: '' })
    expect(root.createScopeCalls).toBe(1)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(app.hasDecorator('di')).toBe(true)
    expect(app.hasRequestDecorator('di')).toBe(true)

    await app.close()
  })

  it.each([
    {runtime: 'production', Container: ProductionContainer},
    {runtime: 'development', Container: DevelopmentContainer}
  ])('resolves and disposes a real input-refined async Container scope ($runtime)', async ({Container}) => {
    const app = Fastify()
    const resourceDisposed = deferred()
    const laterOnResponse = deferred<boolean>()
    let resourceDisposeCalls = 0
    let scopeDisposeCalls = 0
    const root = new Container()
      .declareScopeInputs<{requestId: string}>()
      .registerAsyncFactory(
        'service',
        async (requestId: string) => ({
          requestId,
          async dispose() {
            await Promise.resolve()
            resourceDisposeCalls += 1
            resourceDisposed.resolve()
          }
        }),
        ['requestId'],
        'scoped',
        'serviceLazy'
      )
    const createRequestScope = (requestId: string) => root.createScope({ requestId })
    type RequestScope = ReturnType<typeof createRequestScope>
    const options: ScopedOptions<typeof root, RequestScope> = {
      container: root,
      createScope: (receivedRoot, request) => {
        const scope = receivedRoot.createScope({
          requestId: request.headers['x-request-id']?.toString() ?? ''
        })
        const dispose = scope.dispose.bind(scope)
        vi.spyOn(scope, 'dispose').mockImplementation(() => {
          scopeDisposeCalls += 1
          return dispose()
        })
        return scope
      }
    }

    app.register(inferdiFastify, options)
    app.addHook('onResponse', async () => {
      laterOnResponse.resolve(resourceDisposeCalls === 1)
    })
    app.get('/service', async (request) => {
      const scope = (request as FastifyRequest & { di: RequestScope }).di
      const lazy = scope.get('serviceLazy')
      const pending = lazy.get()
      expect(scope.getAsync('service')).toBe(pending)
      const service = await pending
      return { requestId: service.requestId }
    })

    const response = await app.inject({
      method: 'GET',
      url: '/service',
      headers: { 'x-request-id': 'fastify-request' }
    })

    expect(await laterOnResponse.promise).toBe(true)
    await resourceDisposed.promise
    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.body)).toEqual({ requestId: 'fastify-request' })
    expect(scopeDisposeCalls).toBe(1)
    expect(resourceDisposeCalls).toBe(1)

    await app.close()
  })

  describe.each([
    {runtime: 'production', Container: ProductionContainer},
    {runtime: 'development', Container: DevelopmentContainer}
  ])('setup and cleanup callbacks ($runtime)', ({Container}) => {
    it.each([undefined, false, 0])('stops the hook chain on a falsy setup error (%s)', async (cause) => {
      const app = Fastify()
      const root = new Container()
      const scope = root.createScope()
      let received: Error | undefined
      let handedOff = false
      await app.register(inferdiFastify, {
        container: root, createScope: () => scope,
        async setupScope() { throw cause }
      })
      app.addHook('onRequest', (_request, _reply, done) => {
        handedOff = true
        done()
      })
      app.setErrorHandler((error: Error, _request, reply) => {
        received = error
        reply.code(500).send('handled')
      })
      app.get('/', () => 'unexpected route')

      try {
        expect((await app.inject('/')).body).toBe('handled')
        expect(received).toBeInstanceOf(Error)
        expect(received?.cause).toBe(cause)
        expect(scope.disposed).toBe(true)
        expect(handedOff).toBe(false)
      } finally {
        await app.close()
      }
    })

    it('runs the next onResponse hook synchronously after a synchronous custom cleanup', async () => {
      const app = Fastify()
      const events: string[] = []
      const root = new Container().registerFactory('resource', () => ({
        dispose() {
          events.push('dispose')
          queueMicrotask(() => events.push('microtask'))
        }
      }), [], 'scoped')
      const scope = root.createScope()
      scope.get('resource')
      await app.register(createInferdiFastifyPlugin({
        container: root, createScope: () => scope,
        autoDispose: () => true,
        disposeScope(requestScope) { requestScope[Symbol.dispose]() }
      }))
      app.addHook('onResponse', (_request, _reply, done) => {
        events.push('next')
        done()
      })
      app.get('/', () => 'ok')

      try {
        expect((await app.inject('/')).body).toBe('ok')
        await delay(0)
        expect(events).toEqual(['dispose', 'next', 'microtask'])
      } finally {
        await app.close()
      }
    })
  })

  it('disposes a synchronous scope without scheduling a microtask', async () => {
    const app = Fastify()
    const root = new TestRoot()
    let sawDisposedInLaterHook = false
    root.nextScope = new TestScope({ disposeSync: true })

    app.register(inferdiFastify, { container: root })
    /*
     * A later sync onResponse hook observes that the default sync dispose path
     * already completed synchronously by the time the plugin called done()
     */
    app.addHook('onResponse', (_request, _reply, done) => {
      sawDisposedInLaterHook = root.scopes[0]?.disposed === true
      done()
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(sawDisposedInLaterHook).toBe(true)

    await app.close()
  })

  it('forwards a synchronous createScope failure to Fastify without disposing', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const createError = new Error('createScope failed')
    let handledError: Error | undefined
    root.createScope = () => {
      throw createError
    }

    app.register(inferdiFastify, { container: root })
    app.setErrorHandler((error, _request, reply) => {
      handledError = error
      reply.code(503).send({ message: error.message })
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(503)
    expect(handledError).toBe(createError)
    expect(root.scopes).toHaveLength(0)

    await app.close()
  })

  it('forwards a custom createScope failure without disposing', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const createError = new Error('custom createScope failed')
    let handledError: Error | undefined

    app.register(inferdiFastify, {
      container: root,
      createScope: () => {
        throw createError
      }
    })
    app.setErrorHandler((error, _request, reply) => {
      handledError = error
      reply.code(503).send({ message: error.message })
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(503)
    expect(handledError).toBe(createError)
    expect(root.scopes).toHaveLength(0)

    await app.close()
  })

  it('uses the default createScope with a setupScope hook', async () => {
    const app = Fastify()
    const root = new TestRoot()

    app.register(inferdiFastify, {
      container: root,
      setupScope: (scope, request) => {
        scope.requestId = request.id
      }
    })
    app.get('/users/:id', async (request) => {
      const scope = (request as RequestWithScope).di
      const { id } = request.params as { id: string }
      return scope?.get('users').profile(id)
    })

    const response = await app.inject('/users/5')
    const body = JSON.parse(response.body) as { id: string; requestId: string }

    expect(response.statusCode).toBe(200)
    expect(body.id).toBe('5')
    expect(body.requestId).not.toBe('')
    expect(root.createScopeCalls).toBe(1)
    expect(root.scopes[0]?.disposeCalls).toBe(1)

    await app.close()
  })

  it('uses custom createScope and setupScope before the handler runs', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const customScope = new TestScope()

    app.register(inferdiFastify, {
      container: root,
      createScope: (receivedRoot, request) => {
        expect(receivedRoot).toBe(root)
        expect(request.id).toBeTypeOf('string')
        root.scopes.push(customScope)
        return customScope
      },
      setupScope: (scope, request) => {
        scope.requestId = request.id
      }
    })
    app.get('/users/:id', async (request) => {
      const scope = (request as RequestWithScope).di
      const { id } = request.params as { id: string }
      return scope?.get('users').profile(id)
    })

    const response = await app.inject('/users/7')
    const body = JSON.parse(response.body) as { id: string; requestId: string }

    expect(response.statusCode).toBe(200)
    expect(body.id).toBe('7')
    expect(body.requestId).not.toBe('')
    expect(root.createScopeCalls).toBe(0)
    expect(customScope.disposeCalls).toBe(1)

    await app.close()
  })

  it('uses custom createScope without setupScope', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const customScope = new TestScope()

    app.register(inferdiFastify, {
      container: root,
      createScope: () => customScope
    })
    app.get('/users/:id', async (request) => {
      const scope = (request as RequestWithScope).di
      const { id } = request.params as { id: string }
      return scope?.get('users').profile(id)
    })

    const response = await app.inject('/users/8')

    expect(response.statusCode).toBe(200)
    expect(customScope.disposeCalls).toBe(1)

    await app.close()
  })

  it('disposes request scopes after handled route errors', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const routeError = new Error('route failed')

    app.register(inferdiFastify, { container: root })
    app.setErrorHandler((error, _request, reply) => {
      expect(error).toBe(routeError)
      reply.code(409).send({ message: error.message })
    })
    app.get('/boom', async () => {
      throw routeError
    })

    const response = await app.inject('/boom')

    expect(response.statusCode).toBe(409)
    expect(JSON.parse(response.body)).toEqual({ message: 'route failed' })
    expect(root.scopes[0]?.disposeCalls).toBe(1)

    await app.close()
  })

  it('preserves the original setupScope error when cleanup disposal also fails', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const disposeError = new Error('setup cleanup failed')
    const handled: unknown[] = []
    let handledError: Error | undefined
    root.nextScope = new TestScope({ disposeError })

    app.register(inferdiFastify, {
      container: root,
      setupScope: () => {
        throw setupError
      },
      onDisposeError: (error) => {
        handled.push(error)
      }
    })
    app.setErrorHandler((error, _request, reply) => {
      handledError = error
      reply.code(418).send({ message: error.message })
    })
    app.get('/users/:id', async () => ({ unreachable: true }))

    const response = await app.inject('/users/1')

    expect(response.statusCode).toBe(418)
    expect(handledError).toBe(setupError)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(handled).toEqual([disposeError])

    await app.close()
  })

  it('never aggregates a setup failure with an onDisposeError failure', async () => {
    const logged: unknown[] = []
    const app = Fastify({ loggerInstance: makeLogger(logged) })
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const disposeError = new Error('setup cleanup failed')
    const handlerError = new Error('handler failed')
    let handledError: Error | undefined
    root.nextScope = new TestScope({ disposeError })

    app.register(inferdiFastify, {
      container: root,
      setupScope: () => {
        throw setupError
      },
      onDisposeError: () => {
        throw handlerError
      }
    })
    app.setErrorHandler((error, _request, reply) => {
      handledError = error
      reply.code(418).send({ message: error.message })
    })
    app.get('/users/:id', async () => ({ unreachable: true }))

    const response = await app.inject('/users/1')
    const aggregate = loggedError(logged[0]) as AggregateError

    // The thrown error stays the original setup error — never an AggregateError
    expect(response.statusCode).toBe(418)
    expect(handledError).toBe(setupError)
    expect(aggregate).toBeInstanceOf(AggregateError)
    expect(aggregate.errors).toEqual([disposeError, handlerError])

    await app.close()
  })

  it('synchronously disposes a half-built scope when setupScope fails', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    let handledError: Error | undefined
    root.nextScope = new TestScope({ disposeSync: true })

    app.register(inferdiFastify, {
      container: root,
      setupScope: () => {
        throw setupError
      }
    })
    app.setErrorHandler((error, _request, reply) => {
      handledError = error
      reply.code(418).send({ message: error.message })
    })
    app.get('/users/:id', async () => ({ unreachable: true }))

    const response = await app.inject('/users/1')

    expect(response.statusCode).toBe(418)
    expect(handledError).toBe(setupError)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(root.scopes[0]?.disposed).toBe(true)

    await app.close()
  })

  it('awaits async request-scope disposal in onResponse', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const scope = new TestScope({ disposeDelay: 10 })
    let laterHookSawDisposed = false
    root.nextScope = scope

    app.register(inferdiFastify, { container: root })
    const laterOnResponse = new Promise<void>((resolve) => {
      app.addHook('onResponse', async () => {
        laterHookSawDisposed = scope.disposed
        resolve()
      })
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')
    await laterOnResponse

    expect(response.statusCode).toBe(200)
    expect(laterHookSawDisposed).toBe(true)

    await app.close()
  })

  it('logs default disposal failures without corrupting the response', async () => {
    const logged: unknown[] = []
    const app = Fastify({ loggerInstance: makeLogger(logged) })
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    root.nextScope = new TestScope({ disposeError })

    app.register(inferdiFastify, { container: root })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.body)).toEqual({ ok: true })
    expect(loggedError(logged[0])).toBe(disposeError)

    await app.close()
  })

  it('logs synchronous default disposal throws without corrupting the response', async () => {
    const logged: unknown[] = []
    const app = Fastify({ loggerInstance: makeLogger(logged) })
    const root = new TestRoot()
    const disposeError = new Error('sync dispose failed')
    root.nextScope = new TestScope({ disposeSyncError: disposeError })

    app.register(inferdiFastify, { container: root })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.body)).toEqual({ ok: true })
    expect(loggedError(logged[0])).toBe(disposeError)

    await app.close()
  })

  it('routes request disposal failures to onDisposeError and swallows them', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    const handled: unknown[] = []
    root.nextScope = new TestScope({ disposeError })

    app.register(inferdiFastify, {
      container: root,
      onDisposeError: (error, request) => {
        handled.push(error)
        expect(request.id).toBeTypeOf('string')
      }
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(200)
    expect(handled).toEqual([disposeError])

    await app.close()
  })

  it('routes synchronous disposal throws to onDisposeError', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const disposeError = new Error('sync dispose failed')
    const handled: unknown[] = []
    root.nextScope = new TestScope({ disposeSyncError: disposeError })

    app.register(inferdiFastify, {
      container: root,
      onDisposeError: (error) => {
        handled.push(error)
      }
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.body)).toEqual({ ok: true })
    expect(handled).toEqual([disposeError])

    await app.close()
  })

  it('logs a single request disposal failure when no onDisposeError is set', async () => {
    const logged: unknown[] = []
    const app = Fastify({ loggerInstance: makeLogger(logged) })
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    root.nextScope = new TestScope({ disposeError })

    app.register(inferdiFastify, {
      container: root,
      autoDispose: true
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(200)
    expect(loggedError(logged[0])).toBe(disposeError)

    await app.close()
  })

  it('uses a custom disposeScope hook (async) instead of scope.dispose', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const disposed: TestScope[] = []

    app.register(inferdiFastify, {
      container: root,
      disposeScope: async (scope, request) => {
        expect(request.id).toBeTypeOf('string')
        await Promise.resolve()
        disposed.push(scope)
      }
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(200)
    expect(disposed).toEqual([root.scopes[0]])
    expect(root.scopes[0]?.disposeCalls).toBe(0)

    await app.close()
  })

  it('supports a synchronous disposeScope hook', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const disposed: TestScope[] = []

    app.register(inferdiFastify, {
      container: root,
      disposeScope: (scope) => {
        disposed.push(scope)
      }
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(200)
    expect(disposed).toEqual([root.scopes[0]])

    await app.close()
  })

  it('skips disposal when autoDispose is false', async () => {
    const app = Fastify()
    const root = new TestRoot()

    app.register(inferdiFastify, {
      container: root,
      autoDispose: false
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(0)

    await app.close()
  })

  it.each([
    ['autoDispose: false', false],
    ['a synchronous predicate', () => false],
    ['an asynchronous predicate', async () => false]
  ] as const)('keeps request.di available for manual cleanup with %s', async (_label, autoDispose) => {
    const app = Fastify()
    const root = new TestRoot()
    let retainedRequest: RequestWithScope | undefined

    app.register(inferdiFastify, { container: root, autoDispose })
    app.get('/manual', (request) => {
      retainedRequest = request as RequestWithScope
      return 'ok'
    })

    try {
      const response = await app.inject('/manual')

      expect(response.statusCode).toBe(200)
      expect(root.scopes[0]?.disposeCalls).toBe(0)
      expect(retainedRequest?.di).toBe(root.scopes[0])
      await retainedRequest?.di?.dispose()
      expect(root.scopes[0]?.disposeCalls).toBe(1)
    } finally {
      await app.close()
    }
  })

  it('supports a synchronous autoDispose predicate', async () => {
    const app = Fastify()
    const root = new TestRoot()

    app.register(inferdiFastify, {
      container: root,
      autoDispose: (request) => request.url !== '/manual'
    })
    app.get('/manual', async () => ({ ok: true }))
    app.get('/auto', async () => ({ ok: true }))

    await app.inject('/manual')
    await app.inject('/auto')

    expect(root.scopes[0]?.disposeCalls).toBe(0)
    expect(root.scopes[1]?.disposeCalls).toBe(1)

    await app.close()
  })

  it('supports an asynchronous autoDispose predicate', async () => {
    const app = Fastify()
    const root = new TestRoot()

    app.register(inferdiFastify, {
      container: root,
      autoDispose: async (request) => request.url !== '/manual'
    })
    app.get('/manual', async () => ({ ok: true }))
    app.get('/auto', async () => ({ ok: true }))

    await app.inject('/manual')
    await app.inject('/auto')

    expect(root.scopes[0]?.disposeCalls).toBe(0)
    expect(root.scopes[1]?.disposeCalls).toBe(1)

    await app.close()
  })

  it.each([
    ['autoDispose: false', false],
    ['a false predicate', () => false]
  ] as const)('keeps manual ownership after a handled route error with %s', async (_label, autoDispose) => {
    const app = Fastify()
    const root = new TestRoot()
    const routeError = new Error('route failed')

    app.register(inferdiFastify, { container: root, autoDispose })
    app.setErrorHandler((error, _request, reply) => {
      reply.code(409).send({ message: error.message })
    })
    app.get('/boom', async () => {
      throw routeError
    })

    const response = await app.inject('/boom')
    const scope = root.scopes[0]

    try {
      expect(response.statusCode).toBe(409)
      expect(JSON.parse(response.body)).toEqual({ message: 'route failed' })
      expect(scope?.disposed).toBe(false)
      expect(scope?.disposeCalls).toBe(0)
    } finally {
      await scope?.dispose()
      await app.close()
    }

    expect(scope?.disposeCalls).toBe(1)
  })

  it('routes autoDispose predicate failures through cleanup and still disposes', async () => {
    const logged: unknown[] = []
    const app = Fastify({ loggerInstance: makeLogger(logged) })
    const root = new TestRoot()
    const predicateError = new Error('predicate failed')
    const disposeError = new Error('dispose failed')
    root.nextScope = new TestScope({ disposeError })

    app.register(inferdiFastify, {
      container: root,
      autoDispose: () => {
        throw predicateError
      }
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')
    const aggregate = loggedError(logged[0]) as AggregateError

    expect(response.statusCode).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(aggregate).toBeInstanceOf(AggregateError)
    expect(aggregate.errors).toEqual([predicateError, disposeError])

    await app.close()
  })

  it('awaits async onDisposeError handling for autoDispose failures', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const predicateError = new Error('predicate failed')
    const handled: unknown[] = []

    app.register(inferdiFastify, {
      container: root,
      autoDispose: () => {
        throw predicateError
      },
      onDisposeError: async (error) => {
        await Promise.resolve()
        handled.push(error)
      }
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(handled).toEqual([predicateError])

    await app.close()
  })

  it('lets an async onDisposeError handle a request disposal failure', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    const handled: unknown[] = []
    root.nextScope = new TestScope({ disposeError })

    app.register(inferdiFastify, {
      container: root,
      onDisposeError: async (error) => {
        await Promise.resolve()
        handled.push(error)
      }
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(200)
    expect(handled).toEqual([disposeError])

    await app.close()
  })

  it('aggregates a disposal failure with an async onDisposeError rejection', async () => {
    const logged: unknown[] = []
    const app = Fastify({ loggerInstance: makeLogger(logged) })
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    const handlerError = new Error('handler failed')
    root.nextScope = new TestScope({ disposeError })

    app.register(inferdiFastify, {
      container: root,
      onDisposeError: async () => {
        throw handlerError
      }
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')
    const aggregate = loggedError(logged[0]) as AggregateError

    expect(response.statusCode).toBe(200)
    expect(aggregate).toBeInstanceOf(AggregateError)
    expect(aggregate.errors).toEqual([disposeError, handlerError])

    await app.close()
  })

  it('skipInferdiDispose suppresses disposal for one request only', async () => {
    const app = Fastify()
    const root = new TestRoot()

    app.register(inferdiFastify, { container: root })
    app.get('/manual', async (request) => {
      const scope = (request as RequestWithScope).di
      skipInferdiDispose(request)
      return scope?.get('users').profile('manual')
    })
    app.get('/auto', async () => ({ ok: true }))

    const manual = await app.inject('/manual')
    await app.inject('/auto')

    const scope = root.scopes[0]
    try {
      expect(manual.statusCode).toBe(200)
      expect(JSON.parse(manual.body)).toEqual({ id: 'manual', requestId: '' })
      expect(scope?.disposed).toBe(false)
      expect(scope?.get('users').profile('after').id).toBe('after')
      expect(scope?.disposeCalls).toBe(0)
    } finally {
      await scope?.dispose()
    }

    expect(scope?.disposeCalls).toBe(1)
    expect(root.scopes[1]?.disposeCalls).toBe(1)

    await app.close()
  })

  it('disposes despite skipInferdiDispose when the route fails', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const routeError = new Error('route failed')

    app.register(inferdiFastify, { container: root })
    app.setErrorHandler((error, _request, reply) => {
      reply.code(409).send({ message: (error as Error).message })
    })
    app.get('/boom', async (request) => {
      skipInferdiDispose(request)
      throw routeError
    })

    const response = await app.inject('/boom')

    expect(response.statusCode).toBe(409)
    /*
     * Finding 3: a failed request disposes even when skipInferdiDispose was
     * called; the marker only suppresses successful response cleanup
     */
    expect(root.scopes[0]?.disposeCalls).toBe(1)

    await app.close()
  })

  it('keeps request.di visible to disposeScope during normal cleanup', async () => {
    const app = Fastify()
    const root = new TestRoot()
    let diDuringCleanup: unknown

    app.register(inferdiFastify, {
      container: root,
      disposeScope: async (scope, request) => {
        diDuringCleanup = (request as RequestWithScope).di
        await scope.dispose()
      }
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(200)
    /*
     * Finding 1: cleanup hooks observe the same `request.di` handle the request
     * did, matching the other adapters
     */
    expect(diDuringCleanup).toBe(root.scopes[0])
    expect(root.scopes[0]?.disposeCalls).toBe(1)

    await app.close()
  })

  it('exposes request.di to setup-failure disposeScope and clears it before error handlers', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    let diDuringCleanup: unknown
    let diInErrorHandler: unknown = 'unset'

    app.register(inferdiFastify, {
      container: root,
      setupScope: () => {
        throw setupError
      },
      disposeScope: (scope, request) => {
        diDuringCleanup = (request as RequestWithScope).di
        return scope.dispose()
      }
    })
    app.setErrorHandler((error, request, reply) => {
      diInErrorHandler = (request as RequestWithScope).di
      reply.code(500).send({ message: (error as Error).message })
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(500)
    /*
     * Finding 4: setup-failure cleanup hooks see the scope on `request.di`, but
     * it is cleared before the framework error handler runs
     */
    expect(diDuringCleanup).toBe(root.scopes[0])
    expect(diInErrorHandler).toBeNull()
    expect(root.scopes[0]?.disposeCalls).toBe(1)

    await app.close()
  })

  it('root-only mode exposes app.di without request decoration or request hooks', async () => {
    const app = Fastify()
    const root = new TestRoot()

    app.register(inferdiFastify, {
      container: root,
      scopePerRequest: false
    })
    app.get('/health', async function (request) {
      const thisRoot = (this as InstanceWithRoot).di
      const serverRoot = (request.server as InstanceWithRoot).di
      return {
        sameRoot: thisRoot === root && serverRoot === root,
        hasRequestDi: Object.prototype.hasOwnProperty.call(request, 'di'),
        health: serverRoot.get('health').check()
      }
    })

    const response = await app.inject('/health')

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.body)).toEqual({
      sameRoot: true,
      hasRequestDi: false,
      health: 'ok'
    })
    expect(root.createScopeCalls).toBe(0)
    expect(app.hasRequestDecorator('di')).toBe(false)

    await app.close()
  })

  it('disposes the root container on close when requested', async () => {
    const app = Fastify()
    const root = new TestRoot()

    app.register(inferdiFastify, {
      container: root,
      disposeRootOnClose: true
    })

    await app.ready()
    await app.close()

    expect(root.disposeCalls).toBe(1)
    expect(root.disposed).toBe(true)
  })

  it('propagates async root disposal errors through fastify.close()', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const disposeError = new Error('root dispose failed')
    root.disposeError = disposeError

    app.register(inferdiFastify, {
      container: root,
      disposeRootOnClose: true
    })

    await app.ready()
    await expect(app.close()).rejects.toBe(disposeError)
  })

  it('propagates synchronous root disposal errors through fastify.close()', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const disposeError = new Error('sync root dispose failed')
    root.disposeSyncError = disposeError

    app.register(inferdiFastify, {
      container: root,
      disposeRootOnClose: true
    })

    await app.ready()
    await expect(app.close()).rejects.toBe(disposeError)
  })

  it('leaves the root container alive when root disposal is not requested', async () => {
    const app = Fastify()
    const root = new TestRoot()

    app.register(inferdiFastify, { container: root })

    await app.ready()
    await app.close()

    expect(root.disposeCalls).toBe(0)
    expect(root.disposed).toBe(false)
  })

  it('surfaces Fastify duplicate instance decoration errors', async () => {
    const app = Fastify()
    const root = new TestRoot()

    app.decorate('di', {})
    app.register(inferdiFastify, { container: root })

    await expect(app.ready()).rejects.toThrow(/decorat/i)
  })

  it('surfaces Fastify duplicate request decoration errors', async () => {
    const app = Fastify()
    const root = new TestRoot()

    app.decorateRequest('di', null)
    app.register(inferdiFastify, { container: root })

    await expect(app.ready()).rejects.toThrow(/decorat/i)
  })

  it('keeps the original setup error when both disposal and the logger throw', async () => {
    const setupError = new Error('setup boom')
    const app = Fastify({
      loggerInstance: makeThrowingLogger(new Error('logger boom'))
    })
    const root = new TestRoot()
    root.nextScope = new TestScope({ disposeSyncError: new Error('dispose boom') })
    let handledError: unknown

    app.register(inferdiFastify, {
      container: root,
      setupScope: () => {
        throw setupError
      }
    })
    app.setErrorHandler((error, _request, reply) => {
      handledError = error
      reply.code(500).send({ message: error.message })
    })
    app.get('/x', async () => ({ ok: true }))

    const response = await app.inject('/x')
    const body = JSON.parse(response.body) as { message: string }

    // The throwing logger must not replace the original setup error
    expect(response.statusCode).toBe(500)
    expect(handledError).toBe(setupError)
    expect(body.message).toBe('setup boom')

    await app.close()
  })

  it('keeps autoDispose: true on the default synchronous disposal path', async () => {
    const app = Fastify()
    const root = new TestRoot()
    let disposedInLaterHook = false
    root.nextScope = new TestScope({ disposeSync: true })

    app.register(inferdiFastify, { container: root, autoDispose: true })
    /*
     * A later sync onResponse hook observes that the default sync dispose path
     * already completed synchronously, proving autoDispose: true did not move
     * the request onto the async disposeCustom path
     */
    app.addHook('onResponse', (_request, _reply, done) => {
      disposedInLaterHook = root.scopes[0]?.disposed === true
      done()
    })
    app.get('/ok', async () => ({ ok: true }))

    const response = await app.inject('/ok')

    expect(response.statusCode).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(disposedInLaterHook).toBe(true)

    await app.close()
  })

  it('awaits an asynchronous createScope before exposing the scope', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const customScope = new TestScope()

    app.register(inferdiFastify, {
      container: root,
      createScope: async () => {
        await delay(5)
        root.scopes.push(customScope)
        return customScope
      }
    })
    app.get('/users/:id', async (request) => {
      const scope = (request as RequestWithScope).di
      const { id } = request.params as { id: string }
      return scope?.get('users').profile(id)
    })

    const response = await app.inject('/users/9')

    expect(response.statusCode).toBe(200)
    expect(root.createScopeCalls).toBe(0)
    expect(customScope.disposeCalls).toBe(1)

    await app.close()
  })

  it('forwards an asynchronous createScope rejection to Fastify without disposing', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const createError = new Error('async create failed')

    app.register(inferdiFastify, {
      container: root,
      createScope: async () => {
        throw createError
      }
    })
    app.setErrorHandler((error, _request, reply) => {
      reply.code(500).send({ message: error.message })
    })
    app.get('/x', async () => ({ ok: true }))

    const response = await app.inject('/x')

    expect(response.statusCode).toBe(500)
    expect(JSON.parse(response.body)).toEqual({ message: 'async create failed' })
    expect(root.scopes).toHaveLength(0)

    await app.close()
  })

  it('awaits an asynchronous setupScope before exposing the scope', async () => {
    const app = Fastify()
    const root = new TestRoot()

    app.register(inferdiFastify, {
      container: root,
      setupScope: async (scope, request) => {
        await delay(5)
        scope.requestId = request.id
      }
    })
    app.get('/users/:id', async (request) => {
      const scope = (request as RequestWithScope).di
      const { id } = request.params as { id: string }
      return scope?.get('users').profile(id)
    })

    const response = await app.inject('/users/10')
    const body = JSON.parse(response.body) as { id: string; requestId: string }

    expect(response.statusCode).toBe(200)
    expect(body.requestId).not.toBe('')
    expect(root.scopes[0]?.disposeCalls).toBe(1)

    await app.close()
  })

  it('disposes a half-built scope when an asynchronous setupScope rejects', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const setupError = new Error('async setup failed')
    let handledError: unknown
    root.nextScope = new TestScope({ disposeSync: true })

    app.register(inferdiFastify, {
      container: root,
      setupScope: async () => {
        throw setupError
      }
    })
    app.setErrorHandler((error, _request, reply) => {
      handledError = error
      reply.code(500).send({ message: error.message })
    })
    app.get('/x', async (request) => {
      const scope = (request as RequestWithScope).di
      return { hasScope: scope !== null }
    })

    const response = await app.inject('/x')

    expect(response.statusCode).toBe(500)
    expect(handledError).toBe(setupError)
    expect(root.scopes[0]?.disposeCalls).toBe(1)

    await app.close()
  })
})

describe('@inferdi/fastify client abort', () => {
  function abortableGet(port: number, path: string): http.ClientRequest {
    const request = http.request({ host: '127.0.0.1', port, path, method: 'GET' })
    request.on('error', () => {})
    request.end()
    return request
  }

  it('lets onResponse own cleanup when a completed connection closes during disposal', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const release = deferred()
    const cleanupStarted = deferred()
    const cleanupFinished = deferred()
    const closed = deferred<boolean>()
    const dispose = vi.fn(async (scope: TestScope) => {
      cleanupStarted.resolve()
      await release.promise
      await scope.dispose()
      cleanupFinished.resolve()
    })
    app.register(createInferdiFastifyPlugin({container: root, disposeScope: dispose}))
    app.get('/', (_request, reply) => {
      reply.raw.once('close', () => closed.resolve(reply.raw.writableFinished))
      return 'done'
    })

    const port = await listenOn(app)
    const client = http.get({host: '127.0.0.1', port, agent: false}, (response) => response.resume())
    client.on('error', () => {})
    try {
      await cleanupStarted.promise
      expect(await closed.promise).toBe(true)
      expect(dispose).toHaveBeenCalledTimes(1)
      release.resolve()
      await cleanupFinished.promise
      expect(root.scopes[0]?.disposeCalls).toBe(1)
    } finally {
      release.resolve()
      client.destroy()
      await app.close()
    }
  })

  it('releases the scope when a client disconnects after the POST body was consumed', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const consumed = deferred<boolean>()
    const release = deferred()
    const requestAborted = vi.fn((_request, done) => done())
    app.register(inferdiFastify, {container: root})
    app.addHook('onRequestAbort', requestAborted)
    app.post('/consumed', async (request) => {
      consumed.resolve(request.raw.complete && request.raw.readableEnded)
      await release.promise
      return 'done'
    })

    const port = await listenOn(app)
    const client = http.request({
      host: '127.0.0.1',
      port,
      path: '/consumed',
      method: 'POST',
      headers: {'content-type': 'text/plain', 'content-length': 1}
    })
    client.on('error', () => {})
    try {
      client.end('x')
      expect(await consumed.promise).toBe(true)
      client.destroy()
      await waitFor(() => root.scopes[0]?.disposed === true)
      expect(root.scopes[0]?.disposeCalls).toBe(1)
      expect(requestAborted).not.toHaveBeenCalled()
    } finally {
      release.resolve()
      client.destroy()
      await app.close()
    }
  })

  it('disposes the request scope when the client aborts before the response', async () => {
    const app = Fastify()
    const root = new TestRoot()
    root.nextScope = new TestScope({ disposeSync: true })
    let entered = false
    let release: () => void = () => {}
    const handlerGate = new Promise<void>((resolve) => {
      release = resolve
    })

    app.register(inferdiFastify, { container: root })
    app.get('/slow', async () => {
      entered = true
      await handlerGate
      return { ok: true }
    })

    const port = await listenOn(app)
    const request = abortableGet(port, '/slow')
    await waitFor(() => entered)
    request.destroy()
    await waitFor(() => root.scopes[0]?.disposeCalls === 1)

    expect(root.scopes[0]?.disposeCalls).toBe(1)

    release()
    await app.close()
  })

  it('awaits an asynchronous scope disposal on abort', async () => {
    const app = Fastify()
    const root = new TestRoot()
    let entered = false
    let release: () => void = () => {}
    const handlerGate = new Promise<void>((resolve) => {
      release = resolve
    })

    app.register(inferdiFastify, { container: root })
    app.get('/slow', async () => {
      entered = true
      await handlerGate
      return { ok: true }
    })

    const port = await listenOn(app)
    const request = abortableGet(port, '/slow')
    await waitFor(() => entered)
    request.destroy()
    await waitFor(() => root.scopes[0]?.disposed === true)

    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(root.scopes[0]?.disposed).toBe(true)

    release()
    await app.close()
  })

  it('honors skipInferdiDispose on abort (manual ownership)', async () => {
    const app = Fastify()
    const root = new TestRoot()
    let entered = false
    let aborted = false
    let exposed: RequestWithScope | undefined
    let release: () => void = () => {}
    const handlerGate = new Promise<void>((resolve) => {
      release = resolve
    })

    app.register(inferdiFastify, { container: root })
    app.addHook('onRequestAbort', (_request, done) => {
      aborted = true
      done()
    })
    app.get('/slow', async (request) => {
      skipInferdiDispose(request)
      exposed = request as RequestWithScope
      entered = true
      await handlerGate
      return { ok: true }
    })

    const port = await listenOn(app)
    const request = abortableGet(port, '/slow')
    await waitFor(() => entered)
    request.destroy()
    await waitFor(() => aborted)
    await delay(50)

    const scope = root.scopes[0]
    try {
      expect(exposed?.di).toBe(scope)
      expect(scope?.disposeCalls).toBe(0)
      await scope?.dispose()
    } finally {
      release()
      await app.close()
    }
    expect(scope?.disposed).toBe(true)
    expect(scope?.disposeCalls).toBe(1)
  })

  it('honors autoDispose: false on abort (manual ownership)', async () => {
    const app = Fastify()
    const root = new TestRoot()
    let entered = false
    let aborted = false
    let release: () => void = () => {}
    const handlerGate = new Promise<void>((resolve) => {
      release = resolve
    })

    app.register(inferdiFastify, { container: root, autoDispose: false })
    app.addHook('onRequestAbort', (_request, done) => {
      aborted = true
      done()
    })
    app.get('/slow', async () => {
      entered = true
      await handlerGate
      return { ok: true }
    })

    const port = await listenOn(app)
    const request = abortableGet(port, '/slow')
    await waitFor(() => entered)
    request.destroy()
    await waitFor(() => aborted)
    await delay(50)

    expect(root.scopes[0]?.disposeCalls).toBe(0)

    release()
    await app.close()
  })

  it('disposes a scope that is created after the request already aborted', async () => {
    const app = Fastify()
    const root = new TestRoot()
    root.nextScope = new TestScope({ disposeSync: true })
    let createStarted = false
    let aborted = false
    let handlerEntered = false
    let release: () => void = () => {}
    const createGate = new Promise<void>((resolve) => {
      release = resolve
    })

    app.register(inferdiFastify, {
      container: root,
      createScope: async () => {
        createStarted = true
        await createGate
        return root.createScope()
      }
    })
    app.addHook('onRequestAbort', (_request, done) => {
      aborted = true
      done()
    })
    app.get('/slow', async () => {
      handlerEntered = true
      return { ok: true }
    })

    const port = await listenOn(app)
    const request = abortableGet(port, '/slow')
    await waitFor(() => createStarted)
    request.destroy()
    await waitFor(() => aborted)

    release()
    await waitFor(() => root.scopes[0]?.disposeCalls === 1)

    expect(root.createScopeCalls).toBe(1)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(handlerEntered).toBe(false)

    await app.close()
  })

  it('disposes a scope after async setup finishes when the request aborted during setup', async () => {
    const app = Fastify()
    const root = new TestRoot()
    let setupStarted = false
    let aborted = false
    let handlerEntered = false
    let release: () => void = () => {}
    const setupGate = new Promise<void>((resolve) => {
      release = resolve
    })

    app.register(inferdiFastify, {
      container: root,
      setupScope: async () => {
        setupStarted = true
        await setupGate
      }
    })
    app.addHook('onRequestAbort', (_request, done) => {
      aborted = true
      done()
    })
    app.get('/slow', async () => {
      handlerEntered = true
      return { ok: true }
    })

    const port = await listenOn(app)
    const request = abortableGet(port, '/slow')
    await waitFor(() => setupStarted)
    request.destroy()
    await waitFor(() => aborted)

    release()
    await waitFor(() => root.scopes[0]?.disposeCalls === 1)

    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(handlerEntered).toBe(false)

    await app.close()
  })

  it('uses custom abort disposal hooks once a scope has been exposed', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const disposed: TestScope[] = []
    let predicateSawReply = false
    let entered = false
    let release: () => void = () => {}
    const handlerGate = new Promise<void>((resolve) => {
      release = resolve
    })

    app.register(inferdiFastify, {
      container: root,
      autoDispose: (_request, reply) => {
        predicateSawReply = typeof reply.code === 'function'
        return true
      },
      disposeScope: (scope, _request, reply) => {
        expect(typeof reply.code).toBe('function')
        disposed.push(scope)
      }
    })
    app.get('/slow', async () => {
      entered = true
      await handlerGate
      return { ok: true }
    })

    const port = await listenOn(app)
    const request = abortableGet(port, '/slow')
    await waitFor(() => entered)
    request.destroy()
    await waitFor(() => disposed.length === 1)

    expect(predicateSawReply).toBe(true)
    expect(disposed).toEqual([root.scopes[0]])
    expect(root.scopes[0]?.disposeCalls).toBe(0)

    release()
    await app.close()
  })

  it('routes custom abort disposal failures to onDisposeError', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const disposeError = new Error('abort dispose failed')
    const handled: unknown[] = []
    let entered = false
    let release: () => void = () => {}
    const handlerGate = new Promise<void>((resolve) => {
      release = resolve
    })

    app.register(inferdiFastify, {
      container: root,
      disposeScope: () => {
        throw disposeError
      },
      onDisposeError: (error, _request, reply) => {
        expect(typeof reply.code).toBe('function')
        handled.push(error)
      }
    })
    app.get('/slow', async () => {
      entered = true
      await handlerGate
      return { ok: true }
    })

    const port = await listenOn(app)
    const request = abortableGet(port, '/slow')
    await waitFor(() => entered)
    request.destroy()
    await waitFor(() => handled.length === 1)

    expect(handled).toEqual([disposeError])

    release()
    await app.close()
  })
})

describe('Fastify response ownership', () => {
  it.each([false, true])('stops after disconnect in an earlier onRequest (custom %s)', async custom => {
    const app = Fastify()
    const entered = deferred()
    const closed = deferred()
    const root = new TestRoot()
    const handler = vi.fn(async () => 'ok')
    app.addHook('onRequest', async (_request, reply) => {
      reply.raw.once('close', () => closed.resolve())
      entered.resolve()
      await closed.promise
    })
    app.register(createInferdiFastifyPlugin({
      container: root,
      ...(custom ? {setupScope() {}} : {})
    }))
    app.get('/', handler)
    const port = await listenOn(app)
    const client = http.get({host: '127.0.0.1', port, agent: false})
    client.on('error', () => {})
    await entered.promise
    client.destroy()
    await closed.promise
    await app.close()
    expect(handler).not.toHaveBeenCalled()
    expect(root.scopes).toHaveLength(0)
  })

  // With the root externally owned, observe Fastify's own shutdown boundary.
  it('cannot distinguish interrupted and pending inherited onResponse hooks at close', async () => {
    const app = Fastify()
    const root = new TestRoot()
    const resume = deferred()
    const passed = deferred()
    const finished: Promise<void>[] = []
    const onError = vi.fn(async () => {})
    const later: string[] = []
    app.addHook('onError', onError)
    app.addHook('onRequest', async (_request, reply) => {
      finished.push(new Promise<void>((resolve, reject) => reply.then(resolve, reject)))
      finished.push(new Promise<void>((resolve, reject) => reply.raw.once('close', () => {
        if (reply.raw.writableFinished) resolve()
        else reject(new Error('unexpected disconnect'))
      })))
    })
    app.addHook('onResponse', async request => {
      if (request.url === '/failed') throw new Error('early hook')
      await resume.promise
    })
    await app.register(async child => {
      await child.register(inferdiFastify, {container: root})
      child.get('/:case', {
        onResponse: async request => {
          later.push(request.url)
          passed.resolve()
        }
      }, async () => 'ok')
    })
    const port = await listenOn(app)
    for (const path of ['/failed', '/pending']) {
      expect(await (await fetch(`http://127.0.0.1:${port}${path}`)).text()).toBe('ok')
    }
    await Promise.all(finished)
    await app.close()
    expect(onError).not.toHaveBeenCalled()
    expect(later).toEqual([])
    expect(root.scopes.map(scope => scope.disposeCalls)).toEqual([0, 0])
    resume.resolve()
    await passed.promise
    expect(later).toEqual(['/pending'])
    expect(root.scopes.map(scope => scope.disposeCalls)).toEqual([0, 1])
    await root.scopes[0]?.dispose()
  })

  it.each(['response', 'setup', 'dispose'] as const)('drains pending %s work before root disposal', async phase => {
    const events: string[] = []
    const app = Fastify()
    const gate = deferred()
    const entered = deferred()
    const closing = deferred()
    const closed = deferred()
    const root = {
      createScope() {
        return {
          async dispose() {
            if (phase === 'dispose') {
              entered.resolve()
              await gate.promise
            }
            events.push('child')
            throw new Error('dispose failed')
          }
        }
      },
      dispose() { events.push('root') }
    }
    app.addHook('onResponse', async () => {
      if (phase === 'response') {
        entered.resolve()
        await gate.promise
        events.push('hook')
      }
    })
    await app.register(createInferdiFastifyPlugin({
      container: root,
      disposeRootOnClose: true,
      setupScope(_scope, _request, reply) {
        reply.raw.once('close', () => closed.resolve())
        if (phase === 'setup') {
          reply.send('ok')
          entered.resolve()
          return gate.promise
        }
      },
      onDisposeError() { events.push('reported') }
    }))
    app.addHook('onClose', async () => { closing.resolve() })
    app.get('/', async () => 'ok')
    const port = await listenOn(app)
    await (await fetch(`http://127.0.0.1:${port}/`)).text()
    await Promise.all([closed.promise, entered.promise])
    const shutdown = app.close()
    await closing.promise
    await new Promise<void>(resolve => setImmediate(resolve))
    const before = events.slice()
    gate.resolve()
    await shutdown
    expect(before).toEqual([])
    expect(events).toEqual([...(phase === 'response' ? ['hook'] : []), 'child', 'reported', 'root'])
  })
})

it('preserves fastify-plugin metadata and releases before a failing child hook', async () => {
  const app = Fastify()
  const root = new TestRoot()
  const observed: number[] = []
  for (const plugin of [inferdiFastify, createInferdiFastifyPlugin({container: root})]) {
    expect(Reflect.get(plugin, Symbol.for('skip-override'))).toBe(true)
    expect(Reflect.get(plugin, Symbol.for('plugin-meta'))).toEqual({name: '@inferdi/fastify', fastify: '5.x'})
  }
  app.register(inferdiFastify, {container: root})
  app.register(async child => {
    child.addHook('onResponse', async () => {
      observed.push(root.scopes[0]!.disposeCalls)
      throw new Error('child hook')
    })
    child.get('/', async () => 'ok')
  })
  const port = await listenOn(app)
  expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('ok')
  await app.close()
  expect(observed).toEqual([1])
})

it.each(['skip', 'disabled', 'predicate'] as const)('does not drain manually owned scopes (%s)', async mode => {
  const app = Fastify()
  const root = new TestRoot()
  const requests: RequestWithScope[] = []
  app.register(createInferdiFastifyPlugin({
    container: root,
    disposeRootOnClose: true,
    autoDispose: mode === 'disabled' ? false : mode === 'predicate' ? async () => false : true
  }))
  app.get('/', async request => {
    requests.push(request as RequestWithScope)
    if (mode === 'skip') skipInferdiDispose(request)
    return 'ok'
  })
  const port = await listenOn(app)
  await Promise.all(Array.from({length: 4}, async () => {
    expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('ok')
  }))
  await app.close()
  expect(root.disposeCalls).toBe(1)
  expect(new Set(requests.map(request => request.di)).size).toBe(4)
  for (const {di} of requests) {
    expect(di?.disposeCalls).toBe(0)
    await di?.dispose()
  }
})

it.each([ProductionContainer, DevelopmentContainer])('drains initialization after disconnect before closing root', async Container => {
  const app = Fastify()
  const events: string[] = []
  const started = deferred()
  const gate = deferred()
  const closed = deferred()
  const closing = deferred()
  const root = new Container()
    .registerFactory('singleton', () => ({dispose() { events.push('root') }}), 'singleton')
    .registerAsyncFactory('pending', async () => {
      started.resolve()
      await gate.promise
      return {dispose() { events.push('request') }}
    }, [], 'scoped')
  root.get('singleton')
  const setupScope = vi.fn()
  await app.register(createInferdiFastifyPlugin({
    container: root,
    disposeRootOnClose: true,
    autoDispose: false,
    async createScope(parent, _request, reply) {
      reply.raw.once('close', () => closed.resolve())
      const scope = parent.createScope()
      void scope.getAsync('pending')
      await closed.promise
      return scope
    },
    setupScope
  }))
  app.addHook('onClose', async () => { closing.resolve() })
  app.get('/', async () => 'ok')
  const port = await listenOn(app)
  const client = http.get({host: '127.0.0.1', port, agent: false})
  client.on('error', () => {})
  await started.promise
  client.destroy()
  await closed.promise
  const shutdown = app.close()
  await closing.promise
  await new Promise<void>(resolve => setImmediate(resolve))
  expect(events).toEqual([])
  gate.resolve()
  await shutdown
  expect(setupScope).not.toHaveBeenCalled()
  expect(events).toEqual(['request', 'root'])
})

it.each([undefined, null, false, 0])('preserves falsy shutdown failures as the cause (%s)', async failure => {
  const app = Fastify()
  app.register(createInferdiFastifyPlugin({
    container: {
      createScope() { return new TestScope() },
      async dispose() { throw failure }
    },
    disposeRootOnClose: true
  }))
  await app.ready()
  await expect(app.close()).rejects.toMatchObject({cause: failure})
})

it.each([false, true])('holds a streaming scope through the first chunk (disconnect %s)', async disconnect => {
  const app = Fastify()
  const root = new TestRoot()
  const stream = new PassThrough()
  app.register(inferdiFastify, {container: root, disposeRootOnClose: true})
  app.get('/', async () => {
    stream.write('first')
    return stream
  })
  const port = await listenOn(app)
  const response = await fetch(`http://127.0.0.1:${port}/`)
  const reader = response.body!.getReader()
  expect((await reader.read()).done).toBe(false)
  expect(root.scopes[0]?.disposeCalls).toBe(0)
  if (disconnect) await reader.cancel()
  else {
    stream.end()
    expect((await reader.read()).done).toBe(true)
  }
  await app.close()
  expect(root.scopes[0]?.disposeCalls).toBe(1)
  expect(root.disposeCalls).toBe(1)
})

it('releases shutdown tracking for a successful skip even when an earlier onResponse stops the chain', async () => {
  const app = Fastify()
  const root = new TestRoot()
  const closed = deferred()
  app.addHook('onResponse', async () => { throw new Error('interrupted') })
  app.register(inferdiFastify, {container: root, disposeRootOnClose: true})
  app.get('/', async (request, reply) => {
    reply.raw.once('close', () => closed.resolve())
    skipInferdiDispose(request)
    return 'ok'
  })
  const port = await listenOn(app)
  expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('ok')
  await closed.promise
  await app.close()
  expect(root.disposeCalls).toBe(1)
  expect(root.scopes[0]?.disposeCalls).toBe(0)
  await root.scopes[0]?.dispose()
})
