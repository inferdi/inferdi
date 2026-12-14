import { EventEmitter } from 'node:events'
import {
  createServer,
  request as httpRequest,
  type Server
} from 'node:http'
import type { AddressInfo } from 'node:net'
import { PassThrough } from 'node:stream'
import Koa, { type Context } from 'koa'
import {describe, expect, it, vi} from 'vitest'
import {Container as ProductionContainer} from '@inferdi/inferdi/production'
import {Container as DevelopmentContainer} from '@inferdi/inferdi/development'
import {
  inferdiKoa,
  skipInferdiDispose,
  type InferdiKoaState,
  type InferdiScope
} from '../src/index'

type AppState = InferdiKoaState<TestScope>

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

function tick() {
  return new Promise<void>((resolve) => setImmediate(resolve))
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

async function listen(server: Server) {
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address() as AddressInfo
  return `http://127.0.0.1:${address.port}`
}

async function close(server: Server) {
  if (!server.listening) return

  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error !== undefined) {
        reject(error)
        return
      }
      resolve()
    })
  })
}

async function withServer<T>(
  app: Koa,
  run: (baseUrl: string) => Promise<T>
) {
  const server = createServer(app.callback())
  const baseUrl = await listen(server)
  try {
    return await run(baseUrl)
  } finally {
    await close(server)
  }
}

async function requestJson(app: Koa, path: string, init?: RequestInit) {
  return withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${path}`, init)
    const body = await response.json()
    return { body, status: response.status }
  })
}

async function requestText(app: Koa, path: string, init?: RequestInit) {
  return withServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}${path}`, init)
    const body = await response.text()
    return { body, status: response.status }
  })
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
      readonly onDispose?: () => void
    } = {}
  ) {}

  get(key: 'users') {
    return {
      profile: (id: string) => ({ id, requestId: this.requestId })
    }
  }

  async dispose() {
    this.disposeCalls += 1

    if (this.options.disposeSyncError !== undefined) {
      throw this.options.disposeSyncError
    }

    if (this.options.disposeDelay !== undefined) {
      await delay(this.options.disposeDelay)
    }

    this.disposed = true
    this.options.onDispose?.()

    if (this.options.disposeError !== undefined) {
      throw this.options.disposeError
    }
  }
}

class TestRoot {
  scopes: TestScope[] = []
  createScopeCalls = 0
  nextScope: TestScope | undefined
  createScopeError: Error | undefined

  createScope() {
    this.createScopeCalls += 1
    if (this.createScopeError !== undefined) {
      throw this.createScopeError
    }

    const scope = this.nextScope ?? new TestScope()
    this.nextScope = undefined
    this.scopes.push(scope)
    return scope
  }
}

describe('@inferdi/koa', () => {
  it.each([
    {runtime: 'production', Container: ProductionContainer},
    {runtime: 'development', Container: DevelopmentContainer}
  ])('rejects a string in the app-declared di slot before creating a scope ($runtime)', async ({Container}) => {
    const root = new Container().registerValue('service', 'ready')
    const createScope = vi.spyOn(root, 'createScope')
    let downstream = false
    const app = new Koa<{di: string}>()
      .use(async (ctx, next) => {
        ctx.state.di = 'upstream'
        try {
          await next()
        } catch (error) {
          expect(error).toBeInstanceOf(Error)
          ctx.status = 500
          ctx.body = {message: String(error), upstream: ctx.state.di}
        }
      })
      .use(inferdiKoa({container: root}))
      .use((ctx) => {
        downstream = true
        ctx.body = ctx.state.di.toUpperCase()
      })

    const response = await requestJson(app, '/')
    expect(response).toEqual({
      status: 500,
      body: {
        message: expect.stringMatching(/request scope key "di".*Choose a different key/),
        upstream: 'upstream'
      }
    })
    expect(downstream).toBe(false)
    expect(createScope).not.toHaveBeenCalled()
  })

  it.each([false, true])('guards a custom slot (collision during creation: %s)', async (late) => {
    type State = {requestScope?: string | TestScope}
    const root = new TestRoot()
    const disposalError = new Error('cleanup failed')
    root.nextScope = new TestScope({disposeError: disposalError})
    const disposeScope = vi.fn((scope: TestScope) => scope.dispose())
    const setupScope = vi.fn()
    const cleanupReports: unknown[] = []
    const onDisposeError = vi.fn((error: unknown, ctx: {state: State}) => {
      cleanupReports.push([error, ctx.state.requestScope])
    })
    const app = new Koa<State>()
      .use(async (ctx, next) => {
        if (!late) ctx.state.requestScope = 'upstream'
        try {
          await next()
        } catch (error) {
          ctx.status = 500
          ctx.body = {message: String(error), upstream: ctx.state.requestScope}
        }
      })
      .use(inferdiKoa<TestRoot, State, {}, 'requestScope'>({
        container: root,
        key: 'requestScope',
        async createScope(parent, ctx) {
          const scope = parent.createScope()
          await Promise.resolve()
          ctx.state = {requestScope: 'upstream'}
          return scope
        },
        setupScope,
        disposeScope,
        onDisposeError,
        autoDispose: false
      }))
      .use(() => { throw new Error('downstream should not run') })

    expect(await requestJson(app, '/')).toEqual({
      status: 500,
      body: {
        message: expect.stringMatching(/request scope key "requestScope".*Choose a different key/),
        upstream: 'upstream'
      }
    })
    expect(setupScope).not.toHaveBeenCalled()
    expect(root.createScopeCalls).toBe(late ? 1 : 0)
    expect(disposeScope).toHaveBeenCalledTimes(late ? 1 : 0)
    expect(cleanupReports).toEqual(late ? [[disposalError, 'upstream']] : [])
    if (late) expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it.each([false, true])('preserves upstream di with a separate key (existing scope: %s)', async (occupied) => {
    const previous = new TestScope()
    const root = new TestRoot()
    const app = new Koa<{di: string; requestScope?: TestScope}>()
      .use(async (ctx, next) => {
        ctx.state.di = 'upstream'
        if (occupied) ctx.state.requestScope = previous
        await next()
      })
      .use(inferdiKoa({
        container: root,
        key: 'requestScope',
        setupScope(scope, ctx) {
          expect(scope).not.toBe(previous)
          expect(ctx.state.requestScope).toBe(scope)
        }
      }))
      .use((ctx) => {
        ctx.body = {
          upstream: ctx.state.di.toUpperCase(),
          service: ctx.state.requestScope.get('users').profile('1')
        }
      })

    expect(await requestJson(app, '/')).toEqual({
      status: 200,
      body: {upstream: 'UPSTREAM', service: {id: '1', requestId: ''}}
    })
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(previous.disposeCalls).toBe(0)
  })

  describe.each([
    {runtime: 'production', Container: ProductionContainer},
    {runtime: 'development', Container: DevelopmentContainer}
  ])('nested middleware ($runtime)', ({Container}) => {
    it.each(['di', 'inner'] as const)('coordinates cleanup for inner key %s', async (key) => {
      const root = new Container()
      const release = deferred()
      const innerDone = deferred()
      const outerDone = deferred()
      const events: Array<[string, boolean]> = []
      const outer = root.createScope()
      const inner = root.createScope()
      let seen: Context
      const app = new Koa()
        .use(inferdiKoa({
          container: root, createScope: () => outer,
          async disposeScope(scope, ctx) {
            events.push(['outer start', ctx.state.di === scope])
            await release.promise
            events.push(['outer end', ctx.state.di === scope])
            await scope.dispose()
            outerDone.resolve()
          }
        }))
        .use(inferdiKoa({
          container: root, key, createScope: () => inner,
          async disposeScope(scope, ctx) {
            events.push(['inner', ctx.state[key] === scope])
            await scope.dispose()
            innerDone.resolve()
          }
        }))
        .use((ctx) => {
          seen = ctx
          ctx.body = ctx.state[key] === inner ? 'inner' : 'wrong'
        })

      expect(await requestText(app, '/')).toEqual({status: 200, body: 'inner'})
      await tick()
      expect(events).toEqual(key === 'di'
        ? [['outer start', true]]
        : [['outer start', true], ['inner', true]])
      release.resolve()
      await Promise.all([innerDone.promise, outerDone.promise])
      await tick()
      expect(events.at(-1)).toEqual(key === 'di' ? ['inner', true] : ['outer end', true])
      expect(events).toHaveLength(3)
      expect(seen!.state.di).toBe(key === 'di' ? inner : outer)
      expect(seen!.state[key]).toBe(inner)
    })

    it('waits for setup before borrowing its slot on response finish', async () => {
      const root = new Container()
      const release = deferred()
      const complete = deferred()
      const events: boolean[] = []
      const app = new Koa()
        .use(inferdiKoa({
          container: root,
          disposeScope(scope, ctx) {
            events.push(ctx.state.di === scope)
            scope[Symbol.dispose]()
          }
        }))
        .use(inferdiKoa({
          container: root,
          async setupScope(scope, ctx) {
            ctx.respond = false
            ctx.status = 200
            ctx.res.end('done')
            await release.promise
            events.push(ctx.state.di === scope)
          },
          disposeScope(scope, ctx) {
            events.push(ctx.state.di === scope)
            scope[Symbol.dispose]()
            complete.resolve()
          }
        }))

      expect(await requestText(app, '/')).toEqual({status: 200, body: 'done'})
      expect(events).toEqual([])
      release.resolve()
      await complete.promise
      expect(events).toEqual([true, true, true])
    })

    it('waits to expose a scope returned during an enclosing cleanup', async () => {
      const root = new Container()
      const create = deferred()
      const release = deferred()
      const cleanupStarted = deferred()
      const complete = deferred()
      const events: Array<[string, boolean]> = []
      const app = new Koa()
        .use(inferdiKoa({
          container: root,
          async disposeScope(scope, ctx) {
            cleanupStarted.resolve()
            await release.promise
            events.push(['outer', ctx.state.di === scope])
            await scope.dispose()
          }
        }))
        .use(inferdiKoa({
          container: root,
          async createScope(container, ctx) {
            ctx.respond = false
            ctx.status = 200
            ctx.res.end('done')
            await create.promise
            return container.createScope()
          },
          setupScope(scope, ctx) { events.push(['setup', ctx.state.di === scope]) },
          async disposeScope(scope, ctx) {
            events.push(['inner', ctx.state.di === scope])
            await scope.dispose()
            complete.resolve()
          }
        }))

      expect(await requestText(app, '/')).toEqual({status: 200, body: 'done'})
      await cleanupStarted.promise
      create.resolve()
      await tick()
      expect(events).toEqual([])
      release.resolve()
      await complete.promise
      expect(events).toEqual([['outer', true], ['setup', true], ['inner', true]])
    })

    it('restores the enclosing scope and its skip after async setup cleanup', async () => {
      const root = new Container()
      const setupError = new Error('inner setup failed')
      const outer = root.createScope()
      const inner = root.createScope()
      const seen: unknown[] = []
      const app = new Koa()
        .use(inferdiKoa({
          container: root, createScope: () => outer,
          setupScope(_scope, ctx) { skipInferdiDispose(ctx) }
        }))
        .use(async (ctx, next) => {
          try {
            await next()
          } catch (error) {
            seen.push(error, ctx.state.di)
            ctx.status = 409
            ctx.body = 'handled'
          }
        })
        .use(inferdiKoa({
          container: root, createScope: () => inner,
          async setupScope() { throw setupError },
          async disposeScope(scope, ctx) {
            await tick()
            seen.push(ctx.state.di)
            await scope.dispose()
          }
        }))

      expect(await requestText(app, '/')).toEqual({status: 409, body: 'handled'})
      expect(seen).toEqual([inner, setupError, outer])
      expect(inner.disposed).toBe(true)
      expect(outer.disposed).toBe(false)
      await outer.dispose()
    })
  })

  it('rejects null in the selected slot', async () => {
    const root = new TestRoot()
    const app = new Koa<{di: null}>()
      .use(async (ctx, next) => {
        ctx.state.di = null
        try {
          await next()
        } catch (error) {
          ctx.status = 500
          ctx.body = String(error)
        }
      })
      .use(inferdiKoa({container: root}))

    const response = await requestText(app, '/')
    expect(response.status).toBe(500)
    expect(response.body).toContain('request scope key "di"')
    expect(root.createScopeCalls).toBe(0)
  })

  it('creates one request scope and disposes it after a successful response', async () => {
    const root = new TestRoot()
    const app = new Koa()
      .use(inferdiKoa({ container: root }))
      .use((ctx) => {
        const id = ctx.path.split('/').pop() ?? ''
        ctx.body = ctx.state.di.get('users').profile(id)
      })

    const response = await requestJson(app, '/users/42')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ id: '42', requestId: '' })
    expect(root.createScopeCalls).toBe(1)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(root.scopes[0]?.disposed).toBe(true)
  })

  it.each([
    {runtime: 'production', Container: ProductionContainer},
    {runtime: 'development', Container: DevelopmentContainer}
  ])('resolves an input-refined async service from a real Container ($runtime)', async ({Container}) => {
    const resourceDisposed = deferred()
    let resourceDisposeCalls = 0
    let scopeDisposeCalls = 0
    const root = new Container()
      .declareScopeInputs<{requestId: string}>()
      .registerAsyncFactory(
        'service',
        async (requestId: string) => ({
          requestId,
          async dispose() {
            resourceDisposeCalls += 1
            resourceDisposed.resolve()
          }
        }),
        ['requestId'],
        'scoped',
        'serviceLazy'
      )
    const app = new Koa()
      .use(inferdiKoa({
        container: root,
        createScope: (receivedRoot, ctx) => {
          const scope = receivedRoot.createScope({
            requestId: ctx.get('x-request-id')
          })
          const dispose = scope.dispose.bind(scope)
          vi.spyOn(scope, 'dispose').mockImplementation(() => {
            scopeDisposeCalls += 1
            return dispose()
          })
          return scope
        }
      }))
      .use(async (ctx) => {
        const lazy = ctx.state.di.get('serviceLazy')
        const pending = lazy.get()
        expect(ctx.state.di.getAsync('service')).toBe(pending)
        const service = await pending
        ctx.body = { requestId: service.requestId }
      })

    const response = await withServer(app, async (baseUrl) => {
      const result = await fetch(`${baseUrl}/service`, {
        headers: { 'x-request-id': 'koa-request' }
      })
      const body = await result.json()
      await resourceDisposed.promise
      return { body, status: result.status }
    })

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ requestId: 'koa-request' })
    expect(scopeDisposeCalls).toBe(1)
    expect(resourceDisposeCalls).toBe(1)
  })

  it('keeps scoped state isolated between requests', async () => {
    const root = new TestRoot()
    const app = new Koa()
      .use(inferdiKoa({
        container: root,
        setupScope: (scope, ctx) => {
          scope.requestId = ctx.get('x-request-id')
        }
      }))
      .use((ctx) => {
        const id = ctx.path.split('/').pop() ?? ''
        ctx.body = ctx.state.di.get('users').profile(id)
      })

    const first = await requestJson(app, '/users/1', {
      headers: { 'x-request-id': 'first' }
    })
    const second = await requestJson(app, '/users/2', {
      headers: { 'x-request-id': 'second' }
    })

    expect(first.body).toEqual({ id: '1', requestId: 'first' })
    expect(second.body).toEqual({ id: '2', requestId: 'second' })
    expect(root.scopes).toHaveLength(2)
    expect(root.scopes[0]).not.toBe(root.scopes[1])
    expect(root.scopes.map((scope) => scope.disposeCalls)).toEqual([1, 1])
  })

  it('supports a custom Koa state key', async () => {
    const root = new TestRoot()
    const app = new Koa()
      .use(inferdiKoa({ container: root, key: 'container' }))
      .use((ctx) => {
        ctx.body = ctx.state.container.get('users').profile('7')
      })

    const response = await requestJson(app, '/users/7')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ id: '7', requestId: '' })
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('uses custom async createScope, setupScope, and disposeScope hooks', async () => {
    const root = new TestRoot()
    const customScope = new TestScope()
    const disposed = deferred<TestScope>()
    const app = new Koa()
      .use(inferdiKoa({
        container: root,
        createScope: async (receivedRoot, ctx) => {
          expect(receivedRoot).toBe(root)
          expect(ctx.path).toBe('/users/8')
          await delay(1)
          return customScope
        },
        setupScope: async (scope, ctx) => {
          await delay(1)
          scope.requestId = ctx.get('x-request-id')
        },
        disposeScope: async (scope, ctx) => {
          expect(ctx.state.di).toBe(scope)
          await delay(1)
          disposed.resolve(scope)
        }
      }))
      .use((ctx) => {
        ctx.body = ctx.state.di.get('users').profile('8')
      })

    const response = await withServer(app, async (baseUrl) => {
      const result = await fetch(`${baseUrl}/users/8`, {
        headers: { 'x-request-id': 'custom' }
      })
      const body = await result.json()
      await disposed.promise
      return { body, status: result.status }
    })

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ id: '8', requestId: 'custom' })
    expect(root.createScopeCalls).toBe(0)
    expect(await disposed.promise).toBe(customScope)
  })

  it('uses a synchronous custom createScope hook', async () => {
    const root = new TestRoot()
    const customScope = new TestScope()
    const app = new Koa()
      .use(inferdiKoa({
        container: root,
        createScope: (receivedRoot, ctx) => {
          expect(receivedRoot).toBe(root)
          expect(ctx.path).toBe('/users/9')
          return customScope
        }
      }))
      .use((ctx) => {
        ctx.body = ctx.state.di.get('users').profile('9')
      })

    const response = await requestJson(app, '/users/9')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ id: '9', requestId: '' })
    expect(root.createScopeCalls).toBe(0)
    expect(customScope.disposeCalls).toBe(1)
  })

  it('forwards createScope failures without disposing', async () => {
    const root = new TestRoot()
    const createError = new Error('create failed')
    const emitted: unknown[] = []
    root.createScopeError = createError
    const app = new Koa()

    app.on('error', (error) => {
      emitted.push(error)
    })
    app.use(inferdiKoa({ container: root }))
    app.use((ctx) => {
      ctx.body = { ok: true }
    })

    const response = await requestText(app, '/ok')

    expect(response.status).toBe(500)
    expect(emitted).toEqual([createError])
    expect(root.scopes).toHaveLength(0)
  })

  it('disposes a half-built scope when setupScope fails', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const emitted: unknown[] = []
    const app = new Koa()

    app.on('error', (error) => {
      emitted.push(error)
    })
    app.use(inferdiKoa({
      container: root,
      setupScope: () => {
        throw setupError
      }
    }))
    app.use((ctx) => {
      ctx.body = { unreachable: true }
    })

    const response = await requestText(app, '/ok')

    expect(response.status).toBe(500)
    expect(emitted).toEqual([setupError])
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('exposes ctx.state to setup-failure disposal hooks', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const seen: unknown[] = []
    const app = new Koa<AppState>()

    app.on('error', () => {})
    app.use(inferdiKoa({
      container: root,
      setupScope: () => {
        throw setupError
      },
      disposeScope: (scope, ctx) => {
        seen.push(ctx.state.di === scope)
      }
    }))

    const response = await requestText(app, '/ok')

    expect(response.status).toBe(500)
    expect(seen).toEqual([true])
  })

  it('disposes the scope when the client disconnects during async setup', async () => {
    const root = new TestRoot()
    const cleaned = deferred()
    root.nextScope = new TestScope({ onDispose: cleaned.resolve })
    const setupStarted = deferred()
    const releaseSetup = deferred()
    let scopeRes: Context['res'] | undefined
    const app = new Koa()

    app.on('error', () => {})
    app.use(inferdiKoa({
      container: root,
      setupScope: async (_scope, ctx) => {
        scopeRes = ctx.res
        setupStarted.resolve()
        await releaseSetup.promise
      }
    }))
    app.use((ctx) => {
      ctx.body = { ok: true }
    })

    const server = createServer(app.callback())
    const baseUrl = await listen(server)
    try {
      const req = httpRequest(baseUrl)
      req.once('error', () => {})
      req.end()

      /*
       * Abort the connection while setupScope is mid-await, so the response
       * `close` event fires before the middleware registers its listeners
       */
      await setupStarted.promise
      const closed = deferred()
      scopeRes?.once('close', closed.resolve)
      req.destroy()
      await closed.promise
      releaseSetup.resolve()
      await cleaned.promise
    } finally {
      await close(server)
    }

    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('surfaces the setup error and emits the setup-cleanup failure separately', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const disposeError = new Error('setup cleanup failed')
    const emitted: unknown[] = []
    root.nextScope = new TestScope({ disposeError })
    const app = new Koa()

    app.on('error', (error) => {
      emitted.push(error)
    })
    app.use(inferdiKoa({
      container: root,
      setupScope: () => {
        throw setupError
      }
    }))
    app.use((ctx) => {
      ctx.body = { unreachable: true }
    })

    const response = await requestText(app, '/ok')

    expect(response.status).toBe(500)
    /*
     * The cleanup failure is emitted through the app sink first; the setup
     * error is the request error Koa surfaces. They are never aggregated
     */
    expect(emitted).toEqual([disposeError, setupError])
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('lets onDisposeError handle setup-cleanup failures', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const disposeError = new Error('setup cleanup failed')
    const handled: unknown[] = []
    const emitted: unknown[] = []
    root.nextScope = new TestScope({ disposeSyncError: disposeError })
    const app = new Koa()

    app.on('error', (error) => {
      emitted.push(error)
    })
    app.use(inferdiKoa({
      container: root,
      setupScope: async () => {
        throw setupError
      },
      onDisposeError: (error, ctx) => {
        handled.push([error, ctx.path])
      }
    }))

    const response = await requestText(app, '/ok')

    expect(response.status).toBe(500)
    expect(emitted).toEqual([setupError])
    expect(handled).toEqual([[disposeError, '/ok']])
  })

  it('emits cleanup and onDisposeError failures separately from the setup error', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const disposeError = new Error('setup cleanup failed')
    const handlerError = new Error('logger failed')
    const emitted: unknown[] = []
    root.nextScope = new TestScope({ disposeError })
    const app = new Koa()

    app.on('error', (error) => {
      emitted.push(error)
    })
    app.use(inferdiKoa({
      container: root,
      setupScope: () => {
        throw setupError
      },
      onDisposeError: async () => {
        throw handlerError
      }
    }))

    const response = await requestText(app, '/ok')
    const aggregate = emitted[0] as AggregateError

    expect(response.status).toBe(500)
    expect(aggregate).toBeInstanceOf(AggregateError)
    expect(aggregate.errors).toEqual([disposeError, handlerError])
    expect(emitted[1]).toBe(setupError)
  })

  it('emits synchronous cleanup and onDisposeError failures separately from the setup error', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const disposeError = new Error('setup cleanup failed')
    const handlerError = new Error('logger failed')
    const emitted: unknown[] = []
    const app = new Koa()

    app.on('error', (error) => {
      emitted.push(error)
    })
    app.use(inferdiKoa({
      container: root,
      setupScope: () => {
        throw setupError
      },
      disposeScope: () => {
        throw disposeError
      },
      onDisposeError: () => {
        throw handlerError
      }
    }))

    const response = await requestText(app, '/ok')
    const aggregate = emitted[0] as AggregateError

    expect(response.status).toBe(500)
    expect(aggregate).toBeInstanceOf(AggregateError)
    expect(aggregate.errors).toEqual([disposeError, handlerError])
    expect(emitted[1]).toBe(setupError)
  })

  it('registers cleanup before downstream middleware runs', async () => {
    const root = new TestRoot()
    let finishListeners = 0
    let closeListeners = 0
    const app = new Koa()
      .use(inferdiKoa({ container: root }))
      .use((ctx) => {
        finishListeners = ctx.res.listenerCount('finish')
        closeListeners = ctx.res.listenerCount('close')
        ctx.body = { ok: true }
      })

    const response = await requestJson(app, '/ok')

    expect(response.status).toBe(200)
    expect(finishListeners).toBeGreaterThan(0)
    expect(closeListeners).toBeGreaterThan(0)
  })

  it.each([undefined, false])('handles a response finished during setup (autoDispose: %s)', async (autoDispose) => {
    const root = new TestRoot()
    const response = Object.assign(new EventEmitter(), {destroyed: false, writableFinished: false})
    const setup = deferred()
    const middleware = inferdiKoa({
      container: root,
      ...(autoDispose === false ? {autoDispose} : {}),
      async setupScope() { await setup.promise }
    })
    const next = vi.fn(async () => {})
    const context = {app: new EventEmitter(), res: response, state: {}} as unknown as Context
    const handling = middleware(context, next)
    response.writableFinished = true
    response.emit('finish')
    setup.resolve()
    await handling

    expect(root.scopes[0]?.disposeCalls).toBe(autoDispose === false ? 0 : 1)
    expect(next).not.toHaveBeenCalled()
    expect(response.listenerCount('close')).toBe(0)
  })

  it('observes an asynchronous disposer when an error handler is configured', async () => {
    const root = new TestRoot()
    const started = deferred()
    const release = deferred()
    const finished = deferred()
    const onDisposeError = vi.fn()
    const app = new Koa().use(inferdiKoa({
      container: root,
      onDisposeError,
      async disposeScope(scope, ctx) {
        expect(ctx.state.di).toBe(scope)
        started.resolve()
        await release.promise
        await scope.dispose()
        finished.resolve()
      }
    })).use((ctx) => { ctx.body = 'ok' })

    try {
      expect(await requestText(app, '/')).toEqual({status: 200, body: 'ok'})
      await started.promise
      expect(root.scopes[0]?.disposeCalls).toBe(0)
    } finally {
      release.resolve()
    }
    await finished.promise
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(onDisposeError).not.toHaveBeenCalled()
  })

  it('removes the opposite listener and keeps cleanup idempotent', async () => {
    const root = new TestRoot()
    const app = inferdiKoa({ container: root })
    const res = new EventEmitter() as Context['res']
    const koaApp = new EventEmitter() as Context['app']
    const context = {
      app: koaApp,
      res,
      state: {}
    } as Context

    await app(context, async () => {})

    expect(res.listenerCount('finish')).toBe(1)
    expect(res.listenerCount('close')).toBe(1)

    const finish = res.listeners('finish')[0] as () => void
    const close = res.listeners('close')[0] as () => void
    finish()
    close()
    await tick()

    expect(res.listenerCount('close')).toBe(0)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('does not attach response cleanup listeners when autoDispose is false', async () => {
    const root = new TestRoot()
    const app = inferdiKoa({
      container: root,
      autoDispose: false
    })
    const res = Object.assign(new EventEmitter(), {
      destroyed: false
    }) as Context['res']
    const context = {
      app: new EventEmitter() as Context['app'],
      res,
      state: {}
    } as Context
    const next = vi.fn(async () => {})

    await app(context, next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(res.listenerCount('finish')).toBe(0)
    expect(res.listenerCount('close')).toBe(0)
    expect(root.scopes[0]?.disposeCalls).toBe(0)
  })

  it('force-cleans and stops downstream when the response is already destroyed', async () => {
    const root = new TestRoot()
    const app = inferdiKoa({
      container: root,
      autoDispose: false,
      setupScope: async (_scope, ctx) => {
        skipInferdiDispose(ctx)
        await delay(1)
      }
    })
    const res = Object.assign(new EventEmitter(), {
      destroyed: true
    }) as Context['res']
    const context = {
      app: new EventEmitter() as Context['app'],
      res,
      state: {}
    } as Context
    const next = vi.fn(async () => {})

    await app(context, next)

    expect(next).not.toHaveBeenCalled()
    expect(res.listenerCount('finish')).toBe(0)
    expect(res.listenerCount('close')).toBe(0)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('force-cleans when the response is destroyed immediately after listeners attach', async () => {
    const root = new TestRoot()
    const app = inferdiKoa({ container: root })
    const res = Object.assign(new EventEmitter(), {
      destroyed: false
    }) as Context['res']
    const originalOn = res.on.bind(res)
    const context = {
      app: new EventEmitter() as Context['app'],
      res,
      state: {}
    } as Context
    const next = vi.fn(async () => {})

    res.on = ((event: string | symbol, listener: (...args: any[]) => void) => {
      const result = originalOn(event, listener)
      if (event === 'close') {
        res.destroyed = true
      }
      return result
    }) as Context['res']['on']

    await app(context, next)

    expect(next).not.toHaveBeenCalled()
    expect(res.listenerCount('finish')).toBe(0)
    expect(res.listenerCount('close')).toBe(0)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('clears ctx.state after setup-failure cleanup', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const app = inferdiKoa({
      container: root,
      setupScope: () => {
        throw setupError
      }
    })
    const context = {
      app: new EventEmitter() as Context['app'],
      res: new EventEmitter() as Context['res'],
      state: {}
    } as Context
    const next = vi.fn(async () => {})

    await expect(app(context, next)).rejects.toBe(setupError)

    expect(next).not.toHaveBeenCalled()
    expect(Object.prototype.hasOwnProperty.call(context.state, 'di')).toBe(false)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('restores an existing ctx.state key after setup-failure cleanup', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const previous = new TestScope()
    const app = inferdiKoa({
      container: root,
      setupScope: () => {
        throw setupError
      }
    })
    const context = {
      app: new EventEmitter() as Context['app'],
      res: new EventEmitter() as Context['res'],
      state: { di: previous }
    } as Context
    const next = vi.fn(async () => {})

    await expect(app(context, next)).rejects.toBe(setupError)

    expect(next).not.toHaveBeenCalled()
    expect(context.state.di).toBe(previous)
    expect(previous.disposeCalls).toBe(0)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('disposes the scope when exposing it through ctx.state fails', async () => {
    const root = new TestRoot()
    const app = inferdiKoa({ container: root })
    const context = {
      app: new EventEmitter() as Context['app'],
      res: new EventEmitter() as Context['res'],
      state: Object.freeze({})
    } as Context
    const next = vi.fn(async () => {})

    await expect(app(context, next)).rejects.toBeInstanceOf(TypeError)

    expect(next).not.toHaveBeenCalled()
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('disposes the scope when response listener activation fails', async () => {
    const root = new TestRoot()
    const activationError = new Error('activation failed')
    const app = inferdiKoa({ container: root })
    const res = Object.assign(new EventEmitter(), {
      destroyed: false
    }) as Context['res']
    const context = {
      app: new EventEmitter() as Context['app'],
      res,
      state: {}
    } as Context
    const next = vi.fn(async () => {})

    res.on = (() => {
      throw activationError
    }) as Context['res']['on']

    await expect(app(context, next)).rejects.toBe(activationError)

    expect(next).not.toHaveBeenCalled()
    expect(Object.prototype.hasOwnProperty.call(context.state, 'di')).toBe(false)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('normalizes non-Error cleanup failures before emitting them through Koa', async () => {
    const root = new TestRoot()
    const emitted: unknown[] = []
    const app = inferdiKoa({
      container: root,
      disposeScope: () => {
        throw 'dispose failed'
      }
    })
    const res = Object.assign(new EventEmitter(), {
      destroyed: false
    }) as Context['res']
    const koaApp = new EventEmitter() as Context['app']
    const context = {
      app: koaApp,
      res,
      state: {}
    } as Context

    koaApp.on('error', (error) => {
      emitted.push(error)
    })

    await app(context, async () => {})
    res.emit('finish')
    await tick()

    expect(emitted[0]).toBeInstanceOf(Error)
    expect((emitted[0] as Error).message).toBe(
      'non-error thrown: dispose failed'
    )
  })

  it('supports synchronous response disposal hooks', async () => {
    const root = new TestRoot()
    const disposed: TestScope[] = []
    const onDisposeError = vi.fn()
    const app = new Koa()
      .use(inferdiKoa({
        container: root,
        onDisposeError,
        disposeScope: (scope, ctx) => {
          expect(ctx.state.di).toBe(scope)
          disposed.push(scope)
        }
      }))
      .use((ctx) => {
        ctx.body = { ok: true }
      })

    const response = await requestJson(app, '/ok')

    expect(response.status).toBe(200)
    expect(onDisposeError).not.toHaveBeenCalled()
    expect(disposed).toEqual([root.scopes[0]])
  })

  it('keeps the scope alive for stream bodies until response completion', async () => {
    const root = new TestRoot()
    const started = deferred<PassThrough>()
    let scope: TestScope | undefined
    const app = new Koa<AppState>()

    app.use(inferdiKoa({ container: root }))
    app.use((ctx) => {
      const body = new PassThrough()
      scope = ctx.state.di
      ctx.body = body
      body.write('hello ')
      started.resolve(body)
    })

    const response = await withServer(app, async (baseUrl) => {
      const pending = fetch(`${baseUrl}/stream`)
      const stream = await started.promise
      expect(scope?.disposeCalls).toBe(0)
      stream.end('world')

      const result = await pending
      const body = await result.text()
      await tick()
      return { body, status: result.status }
    })

    expect(response.status).toBe(200)
    expect(response.body).toBe('hello world')
    expect(scope?.disposeCalls).toBe(1)
  })

  it('runs cleanup exactly once when the connection closes early', async () => {
    const cleaned = deferred()
    const root = new TestRoot()
    root.nextScope = new TestScope({ onDispose: cleaned.resolve })
    const started = deferred<PassThrough>()
    const app = new Koa<AppState>()

    app.use(inferdiKoa({ container: root }))
    app.use((ctx) => {
      const body = new PassThrough()
      ctx.body = body
      body.write('chunk')
      started.resolve(body)
    })

    await withServer(app, async (baseUrl) => {
      await new Promise<void>((resolve, reject) => {
        const req = httpRequest(`${baseUrl}/stream`, (res) => {
          res.once('data', () => {
            req.destroy()
            resolve()
          })
        })
        req.once('error', reject)
        req.end()
      })

      const stream = await started.promise
      stream.destroy()
      await cleaned.promise
    })

    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('preserves downstream Koa error handling and still disposes', async () => {
    const root = new TestRoot()
    const routeError = new Error('route failed')
    const emitted: unknown[] = []
    const app = new Koa()

    app.on('error', (error) => {
      emitted.push(error)
    })
    app.use(async (ctx, next) => {
      try {
        await next()
      } catch (error) {
        ctx.status = 409
        ctx.body = { message: (error as Error).message }
        ctx.app.emit('error', error, ctx)
      }
    })
    app.use(inferdiKoa({ container: root }))
    app.use(() => {
      throw routeError
    })

    const response = await requestJson(app, '/boom')

    expect(response.status).toBe(409)
    expect(response.body).toEqual({ message: 'route failed' })
    expect(emitted).toEqual([routeError])
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('disposes on a downstream error even when skipInferdiDispose was called', async () => {
    const root = new TestRoot()
    const routeError = new Error('route failed')
    const app = new Koa()

    app.on('error', () => {})
    app.use(async (ctx, next) => {
      try {
        await next()
      } catch (error) {
        ctx.status = 409
        ctx.body = { message: (error as Error).message }
        ctx.app.emit('error', error, ctx)
      }
    })
    app.use(inferdiKoa({ container: root }))
    app.use((ctx) => {
      skipInferdiDispose(ctx)
      throw routeError
    })

    const response = await requestJson(app, '/boom')

    expect(response.status).toBe(409)
    /*
     * Finding 3: skipInferdiDispose only suppresses successful cleanup; a failed
     * request disposes regardless of the skip marker
     */
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('emits response cleanup failures through Koa error events', async () => {
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    const emitted: unknown[] = []
    root.nextScope = new TestScope({ disposeError })
    const app = new Koa()

    app.on('error', (error) => {
      emitted.push(error)
    })
    app.use(inferdiKoa({ container: root }))
    app.use((ctx) => {
      ctx.body = { ok: true }
    })

    const response = await requestJson(app, '/ok')

    expect(response.status).toBe(200)
    expect(emitted).toEqual([disposeError])
  })

  it('swallows cleanup reporting failures after response completion', async () => {
    const root = new TestRoot()
    root.nextScope = new TestScope({
      disposeError: new Error('dispose failed')
    })
    const app = new Koa()

    app.use(inferdiKoa({ container: root }))
    app.use((ctx) => {
      ctx.body = { ok: true }
    })

    const response = await requestJson(app, '/ok')
    await tick()

    expect(response.status).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('calls onDisposeError with the typed Koa context', async () => {
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    const handled: unknown[] = []
    root.nextScope = new TestScope({ disposeError })
    const app = new Koa<AppState>()

    app.use(inferdiKoa({
      container: root,
      onDisposeError: (error, ctx) => {
        handled.push([error, ctx.state.di, ctx.path])
      }
    }))
    app.use((ctx) => {
      ctx.body = { ok: true }
    })

    const response = await requestJson(app, '/ok')

    expect(response.status).toBe(200)
    expect(handled).toEqual([[disposeError, root.scopes[0], '/ok']])
  })

  it('emits an aggregate when onDisposeError rejects during response cleanup', async () => {
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    const handlerError = new Error('logger failed')
    const emitted: unknown[] = []
    root.nextScope = new TestScope({ disposeError })
    const app = new Koa()

    app.on('error', (error) => {
      emitted.push(error)
    })
    app.use(inferdiKoa({
      container: root,
      onDisposeError: async () => {
        throw handlerError
      }
    }))
    app.use((ctx) => {
      ctx.body = { ok: true }
    })

    const response = await requestJson(app, '/ok')
    const aggregate = emitted[0] as AggregateError

    expect(response.status).toBe(200)
    expect(aggregate).toBeInstanceOf(AggregateError)
    expect(aggregate.errors).toEqual([disposeError, handlerError])
  })

  it('supports boolean and predicate autoDispose controls', async () => {
    const booleanRoot = new TestRoot()
    const predicateRoot = new TestRoot()
    const booleanApp = new Koa()
      .use(inferdiKoa({
        container: booleanRoot,
        autoDispose: false
      }))
      .use((ctx) => {
        ctx.body = { ok: true }
      })
    const predicateApp = new Koa()
      .use(inferdiKoa({
        container: predicateRoot,
        autoDispose: (ctx) => ctx.path !== '/manual'
      }))
      .use((ctx) => {
        ctx.body = { ok: true }
      })

    await requestJson(booleanApp, '/manual')
    await requestJson(predicateApp, '/manual')
    await requestJson(predicateApp, '/auto')

    expect(booleanRoot.scopes[0]?.disposeCalls).toBe(0)
    expect(predicateRoot.scopes[0]?.disposeCalls).toBe(0)
    expect(predicateRoot.scopes[1]?.disposeCalls).toBe(1)
  })

  it.each([
    ['autoDispose: false', false],
    ['a false predicate', () => false]
  ] as const)('keeps manual ownership after a handled route error with %s', async (_label, autoDispose) => {
    const root = new TestRoot()
    const routeError = new Error('route failed')
    const app = new Koa()

    app.use(async (ctx, next) => {
      try {
        await next()
      } catch (error) {
        ctx.status = 409
        ctx.body = { message: (error as Error).message }
      }
    })
    app.use(inferdiKoa({ container: root, autoDispose }))
    app.use(() => {
      throw routeError
    })

    const response = await requestJson(app, '/boom')
    const scope = root.scopes[0]

    try {
      expect(response.status).toBe(409)
      expect(response.body).toEqual({ message: 'route failed' })
      expect(scope?.disposed).toBe(false)
      expect(scope?.disposeCalls).toBe(0)
    } finally {
      await scope?.dispose()
    }

    expect(scope?.disposeCalls).toBe(1)
  })

  it('routes autoDispose predicate failures through cleanup handling', async () => {
    const root = new TestRoot()
    const predicateError = new Error('predicate failed')
    const disposeError = new Error('dispose failed')
    const emitted: unknown[] = []
    root.nextScope = new TestScope({ disposeError })
    const app = new Koa()

    app.on('error', (error) => {
      emitted.push(error)
    })
    app.use(inferdiKoa({
      container: root,
      autoDispose: async () => {
        throw predicateError
      }
    }))
    app.use((ctx) => {
      ctx.body = { ok: true }
    })

    const response = await requestJson(app, '/ok')
    const aggregate = emitted[0] as AggregateError

    expect(response.status).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(aggregate).toBeInstanceOf(AggregateError)
    expect(aggregate.errors).toEqual([predicateError, disposeError])
  })

  it('awaits async onDisposeError handling for autoDispose failures', async () => {
    const root = new TestRoot()
    const predicateError = new Error('predicate failed')
    const handled: unknown[] = []
    const handledDone = deferred()
    const disposedDone = deferred()
    root.nextScope = new TestScope({ onDispose: disposedDone.resolve })
    const app = new Koa()

    app.use(inferdiKoa({
      container: root,
      autoDispose: () => {
        throw predicateError
      },
      onDisposeError: async (error, ctx) => {
        await delay(1)
        handled.push([error, ctx.path])
        handledDone.resolve()
      }
    }))
    app.use((ctx) => {
      ctx.body = { ok: true }
    })

    const response = await requestJson(app, '/ok')
    await handledDone.promise
    await disposedDone.promise

    expect(response.status).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(handled).toEqual([[predicateError, '/ok']])
  })

  it('skipInferdiDispose skips response cleanup for one request only', async () => {
    const root = new TestRoot()
    const app = new Koa()
      .use(inferdiKoa({ container: root }))
      .use((ctx) => {
        if (ctx.path === '/manual') {
          skipInferdiDispose(ctx)
        }
        ctx.body = { ok: true }
      })

    await requestJson(app, '/manual')
    await requestJson(app, '/auto')

    expect(root.scopes[0]?.disposeCalls).toBe(0)
    expect(root.scopes[1]?.disposeCalls).toBe(1)
  })

  it('keeps skipInferdiDispose effective for every middleware on the request', async () => {
    const firstRoot = new TestRoot()
    const secondRoot = new TestRoot()
    const app = new Koa()
      .use(inferdiKoa({ container: firstRoot, key: 'first' }))
      .use(inferdiKoa({ container: secondRoot, key: 'second' }))
      .use((ctx) => {
        if (ctx.path === '/manual') skipInferdiDispose(ctx)
        ctx.body = { ok: true }
      })

    try {
      await requestJson(app, '/manual')
      await requestJson(app, '/auto')

      for (const root of [firstRoot, secondRoot]) {
        expect(root.scopes[0]?.disposeCalls).toBe(0)
        expect(root.scopes[1]?.disposeCalls).toBe(1)
      }
    } finally {
      await firstRoot.scopes[0]?.dispose()
      await secondRoot.scopes[0]?.dispose()
    }
  })

  it('skipInferdiDispose does not suppress setup-failure cleanup', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const emitted: unknown[] = []
    const app = new Koa()

    app.on('error', (error) => {
      emitted.push(error)
    })
    app.use(inferdiKoa({
      container: root,
      setupScope: (_scope, ctx) => {
        skipInferdiDispose(ctx)
        throw setupError
      }
    }))

    const response = await requestText(app, '/ok')

    expect(response.status).toBe(500)
    expect(emitted).toEqual([setupError])
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })
})

it.each(['predicate', 'sink'])('restores a borrowed slot synchronously with a sync %s', async policy => {
  const events: string[] = []
  const inner = new TestScope()
  const app = new Koa<AppState>()
    .use(inferdiKoa({
      container: new TestRoot(),
      ...(policy === 'predicate' ? {autoDispose: () => true} : {onDisposeError() {}}),
      disposeScope() {
        events.push('dispose')
        queueMicrotask(() => events.push('microtask'))
      }
    }))
    .use(inferdiKoa({container: new TestRoot(), createScope: () => inner}))
    .use(ctx => {
      ctx.res.once('finish', () => events.push(ctx.state.di === inner ? 'inner' : 'outer'))
      ctx.body = 'ok'
    })

  await requestText(app, '/')
  expect(events).toEqual(['dispose', 'inner', 'microtask'])
  expect(inner.disposeCalls).toBe(1)
})
