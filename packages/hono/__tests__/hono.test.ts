import { Hono, type Context } from 'hono'
import { streamText } from 'hono/streaming'
import {describe, expect, it, vi} from 'vitest'
import {Container as ProductionContainer} from '@inferdi/inferdi/production'
import {Container as DevelopmentContainer} from '@inferdi/inferdi/development'
import {version as honoVersion} from '../node_modules/hono/package.json'
import {
  inferdiHono,
  skipInferdiDispose,
  type InferdiHonoEnv,
  type InferdiScope
} from '../src/index'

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

class TestScope implements InferdiScope {
  disposeCalls = 0
  disposed = false
  requestId = ''

  constructor(
    private readonly options: {
      readonly disposeDelay?: number
      readonly disposeError?: Error
    } = {}
  ) {}

  get(key: 'users') {
    return {
      profile: (id: string) => ({ id, requestId: this.requestId })
    }
  }

  async dispose() {
    this.disposeCalls += 1
    if (this.options.disposeDelay !== undefined) {
      await delay(this.options.disposeDelay)
    }
    this.disposed = true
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

class SyncScope implements InferdiScope {
  disposeCalls = 0

  constructor(private readonly disposeError?: Error) {}

  dispose() {
    this.disposeCalls += 1
    if (this.disposeError !== undefined) {
      throw this.disposeError
    }
  }
}

class SingleScopeRoot<Scope extends InferdiScope> {
  createScopeCalls = 0

  constructor(readonly scope: Scope) {}

  createScope() {
    this.createScopeCalls += 1
    return this.scope
  }
}

function json(error: Error, c: Context, status = 500) {
  return c.json({ message: error.message }, status as 500)
}

const honoMajor = Number(honoVersion.split('.')[0])
const nonErrorFailures = [
  {label: 'a string', failure: 'request failed'},
  {label: 'an object', failure: {reason: 'request failed'}},
  {label: 'undefined', failure: undefined},
  {label: 'null', failure: null},
  {label: 'false', failure: false},
  {label: 'zero', failure: 0}
]

async function expectNonErrorFailure(
  request: Response | Promise<Response>,
  failure: unknown,
  handledErrors: Error[]
) {
  if (honoMajor === 4) {
    await expect(request).rejects.toBe(failure)
    expect(handledErrors).toHaveLength(0)
    return
  }

  // Hono 5 normalizes non-Error throws before calling onError.
  expect(honoMajor).toBe(5)
  const response = await request
  expect(response.status).toBe(503)
  expect(await response.text()).toBe('handled')
  expect(handledErrors).toHaveLength(1)
  expect(handledErrors[0]).toBeInstanceOf(Error)
  expect(handledErrors[0]).toHaveProperty('cause')
  expect(handledErrors[0]?.cause).toBe(failure)
  if (typeof failure === 'string') expect(handledErrors[0]?.message).toBe(failure)
}

describe('@inferdi/hono', () => {
  it('restores a shadowed scope before the enclosing Hono cleanup', async () => {
    const outer = new TestRoot()
    const inner = new TestRoot()
    const cleaned: TestScope[] = []
    const app = new Hono()
      .use(inferdiHono({
        container: outer,
        async disposeScope(scope, context) {
          expect(context.var.di).toBe(scope)
          await scope.dispose()
          cleaned.push(scope)
        }
      }))
      .use(inferdiHono({
        container: inner,
        async disposeScope(scope, context) {
          expect(context.var.di).toBe(scope)
          await scope.dispose()
          cleaned.push(scope)
        }
      }))
      .get('/', (context) => {
        expect(context.var.di).toBe(inner.scopes[0])
        return context.text('ok')
      })

    expect(await (await app.request('/')).text()).toBe('ok')
    expect(cleaned).toEqual([inner.scopes[0], outer.scopes[0]])
  })

  it('keeps a manually owned inner scope visible after outer cleanup', async () => {
    const outer = new TestRoot()
    const middle = new TestRoot()
    const inner = new TestRoot()
    let visible: TestScope | undefined
    const app = new Hono<{Variables: {di: TestScope}}>()
      .use(async (context, next) => {
        await next()
        visible = context.var.di
      })
      .use(inferdiHono({
        container: outer,
        async disposeScope(scope, context) {
          expect(context.var.di).toBe(scope)
          await scope.dispose()
        }
      }))
      .use(inferdiHono({container: middle}))
      .use(inferdiHono({container: inner, autoDispose: false}))
      .get('/', (context) => context.text('ok'))

    expect(await (await app.request('/')).text()).toBe('ok')
    expect(outer.scopes[0]?.disposeCalls).toBe(1)
    expect(middle.scopes[0]?.disposeCalls).toBe(1)
    expect(visible).toBe(inner.scopes[0])
    expect(visible?.disposeCalls).toBe(0)
    await visible?.dispose()
  })

  it('surfaces the development diagnostic for an unready setup read and closes its scope', async () => {
    const root = new DevelopmentContainer()
      .declareScopeInputs<{requestId: string}>()
      .registerFactory('value', (c) => c.get('requestId'), ['requestId'], 'scoped')
    let seen: Error | undefined
    const closed = vi.fn()
    const handler = vi.fn()
    const app = new Hono()
      .use(inferdiHono({
        container: root,
        setupScope(scope) {
          Reflect.apply(scope.get, scope, ['value'])
        },
        async disposeScope(scope, context) {
          expect(context.var.di).toBe(scope)
          await scope.dispose()
          closed(scope.disposed)
        }
      }))
      .get('/', handler)
      .onError((error, context) => {
        seen = error
        return context.text('setup failed', 500)
      })

    expect((await app.request('/')).status).toBe(500)
    expect(seen?.message).toContain('"requestId" for factory "value"')
    expect(closed).toHaveBeenCalledExactlyOnceWith(true)
    expect(handler).not.toHaveBeenCalled()
  })

  it.each([
    {runtime: 'production', Container: ProductionContainer},
    {runtime: 'development', Container: DevelopmentContainer}
  ])('rejects a string in the app-declared di slot before creating a scope ($runtime)', async ({Container}) => {
    const root = new Container().registerValue('service', 'ready')
    const createScope = vi.spyOn(root, 'createScope')
    let downstream = false
    const app = new Hono<{Variables: {di: string}}>()
      .use(async (c, next) => {
        c.set('di', 'upstream')
        await next()
      })
      .use(inferdiHono({container: root}))
      .get('/', (c) => {
        downstream = true
        return c.text(c.var.di.toUpperCase())
      })
      .onError((error, c) => c.json({message: error.message, upstream: c.var.di}, 500))

    const response = await app.request('/')
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({
      message: expect.stringMatching(/request scope key "di".*Choose a different key/),
      upstream: 'upstream'
    })
    expect(downstream).toBe(false)
    expect(createScope).not.toHaveBeenCalled()
  })

  it.each([false, true])('guards a custom slot (collision during creation: %s)', async (late) => {
    type Env = {Variables: {requestScope?: string | TestScope}}
    const root = new TestRoot()
    const disposalError = new Error('cleanup failed')
    root.nextScope = new TestScope({disposeError: disposalError})
    const disposeScope = vi.fn((scope: TestScope) => scope.dispose())
    const setupScope = vi.fn()
    const cleanupReports: unknown[] = []
    const onDisposeError = vi.fn((error: unknown, c: Context<Env>) => {
      cleanupReports.push([error, c.var.requestScope])
    })
    const app = new Hono<Env>()
      .use(async (c, next) => {
        if (!late) c.set('requestScope', 'upstream')
        await next()
      })
      .use(inferdiHono<TestRoot, Env, 'requestScope'>({
        container: root,
        key: 'requestScope',
        async createScope(parent, c) {
          const scope = parent.createScope()
          await Promise.resolve()
          c.set('requestScope', 'upstream')
          return scope
        },
        setupScope,
        disposeScope,
        onDisposeError,
        autoDispose: false
      }))
      .get('/', () => { throw new Error('downstream should not run') })
      .onError((error, c) => c.json({message: error.message, upstream: c.var.requestScope}, 500))

    const response = await app.request('/')
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({
      message: expect.stringMatching(/request scope key "requestScope".*Choose a different key/),
      upstream: 'upstream'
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
    const app = new Hono<{Variables: {di: string; requestScope?: TestScope}}>()
      .use(async (c, next) => {
        c.set('di', 'upstream')
        if (occupied) c.set('requestScope', previous)
        await next()
      })
      .use(inferdiHono({
        container: root,
        key: 'requestScope',
        setupScope(scope, c) {
          expect(scope).not.toBe(previous)
          expect(c.var.requestScope).toBe(scope)
        }
      }))
      .get('/', (c) => c.json({
        upstream: c.var.di.toUpperCase(),
        service: c.var.requestScope.get('users').profile('1')
      }))

    const response = await app.request('/')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({upstream: 'UPSTREAM', service: {id: '1', requestId: ''}})
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(previous.disposeCalls).toBe(0)
  })

  it('rejects null in the selected slot', async () => {
    const root = new TestRoot()
    const app = new Hono<{Variables: {di: null}}>()
      .onError((error, c) => c.text(error.message, 500))
      .use(async (c, next) => {
        c.set('di', null)
        await next()
      })
      .use(inferdiHono({container: root}))

    const response = await app.request('/')
    expect(response.status).toBe(500)
    expect(await response.text()).toContain('request scope key "di"')
    expect(root.createScopeCalls).toBe(0)
  })

  it('creates one request scope and disposes it after a successful response', async () => {
    const root = new TestRoot()
    const app = new Hono<InferdiHonoEnv<TestRoot>>()

    app.use('*', inferdiHono({ container: root }))
    app.get('/users/:id', async (c) => {
      return c.json(c.var.di.get('users').profile(c.req.param('id')))
    })

    const response = await app.request('/users/42')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ id: '42', requestId: '' })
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
    const app = new Hono()

    app.use('*', inferdiHono({
      container: root,
      createScope: (receivedRoot, c) => {
        const scope = receivedRoot.createScope({
          requestId: c.req.header('x-request-id') ?? ''
        })
        const dispose = scope.dispose.bind(scope)
        vi.spyOn(scope, 'dispose').mockImplementation(() => {
          scopeDisposeCalls += 1
          return dispose()
        })
        return scope
      }
    }))
    app.get('/service', async (c) => {
      const lazy = c.var.di.get('serviceLazy')
      const pending = lazy.get()
      expect(c.var.di.getAsync('service')).toBe(pending)
      const service = await pending
      return c.json({ requestId: service.requestId })
    })

    const response = await app.request('/service', {
      headers: { 'x-request-id': 'hono-request' }
    })
    await resourceDisposed.promise

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ requestId: 'hono-request' })
    expect(scopeDisposeCalls).toBe(1)
    expect(resourceDisposeCalls).toBe(1)
  })

  it('keeps scoped state isolated between requests', async () => {
    const root = new TestRoot()
    const app = new Hono<InferdiHonoEnv<TestRoot>>()

    app.use('*', inferdiHono({
      container: root,
      setupScope: (scope, c) => {
        scope.requestId = c.req.header('x-request-id') ?? ''
      }
    }))
    app.get('/users/:id', async (c) => {
      return c.json(c.var.di.get('users').profile(c.req.param('id')))
    })

    const first = await app.request('/users/1', {
      headers: { 'x-request-id': 'first' }
    })
    const second = await app.request('/users/2', {
      headers: { 'x-request-id': 'second' }
    })

    expect(await first.json()).toEqual({ id: '1', requestId: 'first' })
    expect(await second.json()).toEqual({ id: '2', requestId: 'second' })
    expect(root.scopes).toHaveLength(2)
    expect(root.scopes[0]).not.toBe(root.scopes[1])
    expect(root.scopes.map((scope) => scope.disposeCalls)).toEqual([1, 1])
  })

  it('supports a custom Hono context key', async () => {
    const root = new TestRoot()
    const app = new Hono<InferdiHonoEnv<TestRoot, 'container'>>()

    app.use('*', inferdiHono({ container: root, key: 'container' }))
    app.get('/users/:id', async (c) => {
      return c.json(c.get('container').get('users').profile(c.req.param('id')))
    })

    const response = await app.request('/users/7')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ id: '7', requestId: '' })
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('uses custom async createScope, setupScope, and disposeScope hooks', async () => {
    const root = new TestRoot()
    const customScope = new TestScope()
    const disposed: TestScope[] = []
    const app = new Hono<InferdiHonoEnv<TestRoot>>()

    app.use('*', inferdiHono({
      container: root,
      createScope: async (receivedRoot, c) => {
        expect(receivedRoot).toBe(root)
        expect(c.req.path).toBe('/users/8')
        await delay(1)
        return customScope
      },
      setupScope: async (scope, c) => {
        await delay(1)
        scope.requestId = c.req.header('x-request-id') ?? ''
      },
      disposeScope: async (scope, c) => {
        expect(c.var.di).toBe(scope)
        await delay(1)
        disposed.push(scope)
      }
    }))
    app.get('/users/:id', async (c) => {
      return c.json(c.var.di.get('users').profile(c.req.param('id')))
    })

    const response = await app.request('/users/8', {
      headers: { 'x-request-id': 'custom' }
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ id: '8', requestId: 'custom' })
    expect(root.createScopeCalls).toBe(0)
    expect(disposed).toEqual([customScope])
  })

  it('forwards createScope failures without disposing', async () => {
    const root = new TestRoot()
    const createError = new Error('create failed')
    let handledError: Error | undefined
    root.createScopeError = createError
    const app = new Hono()

    app.use('*', inferdiHono({ container: root }))
    app.onError((error, c) => {
      handledError = error
      return json(error, c, 503)
    })
    app.get('/ok', (c) => c.json({ ok: true }))

    const response = await app.request('/ok')

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ message: 'create failed' })
    expect(handledError).toBe(createError)
    expect(root.scopes).toHaveLength(0)
  })

  it('disposes a half-built scope when setupScope fails', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    let handledError: Error | undefined
    const app = new Hono()

    app.use('*', inferdiHono({
      container: root,
      setupScope: () => {
        throw setupError
      }
    }))
    app.onError((error, c) => {
      handledError = error
      return json(error, c, 418)
    })
    app.get('/ok', (c) => c.json({ ok: true }))

    const response = await app.request('/ok')

    expect(response.status).toBe(418)
    expect(handledError).toBe(setupError)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('supports synchronous setup cleanup hooks', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    let handledError: Error | undefined
    let disposed = false
    const app = new Hono()

    app.use('*', inferdiHono({
      container: root,
      setupScope: () => {
        throw setupError
      },
      disposeScope: () => {
        disposed = true
      }
    }))
    app.onError((error, c) => {
      handledError = error
      return json(error, c, 418)
    })
    app.get('/ok', (c) => c.json({ ok: true }))

    const response = await app.request('/ok')

    expect(response.status).toBe(418)
    expect(handledError).toBe(setupError)
    expect(disposed).toBe(true)
  })

  it('surfaces only the setup error and logs the cleanup failure', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const disposeError = new Error('setup cleanup failed')
    let handledError: Error | undefined
    root.nextScope = new TestScope({ disposeError })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const app = new Hono()

    app.use('*', inferdiHono({
      container: root,
      setupScope: async () => {
        throw setupError
      }
    }))
    app.onError((error, c) => {
      handledError = error
      return json(error, c)
    })
    app.get('/ok', (c) => c.json({ ok: true }))

    const response = await app.request('/ok')

    expect(response.status).toBe(500)
    expect(handledError).toBe(setupError)
    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to dispose InferDI Hono request scope',
      disposeError
    )
    errorSpy.mockRestore()
  })

  it('disposes after handled route errors without replacing the response', async () => {
    const root = new TestRoot()
    const routeError = new Error('route failed')
    let handledError: Error | undefined
    const app = new Hono<InferdiHonoEnv<TestRoot>>()

    app.use('*', inferdiHono({ container: root }))
    app.onError((error, c) => {
      handledError = error
      return json(error, c, 409)
    })
    app.get('/boom', () => {
      throw routeError
    })

    const response = await app.request('/boom')

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ message: 'route failed' })
    expect(handledError).toBe(routeError)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('logs disposal errors by default without replacing the response', async () => {
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    let handledError: Error | undefined
    root.nextScope = new TestScope({ disposeError })
    const app = new Hono()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    app.use('*', inferdiHono({ container: root }))
    app.onError((error, c) => {
      handledError = error
      return json(error, c)
    })
    app.get('/ok', (c) => c.json({ ok: true }))

    const response = await app.request('/ok')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(handledError).toBeUndefined()
    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to dispose InferDI Hono request scope',
      disposeError
    )

    errorSpy.mockRestore()
  })

  it('logs synchronous disposeScope throws by default', async () => {
    const root = new TestRoot()
    const disposeError = new Error('sync dispose failed')
    let handledError: Error | undefined
    const app = new Hono()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    app.use('*', inferdiHono({
      container: root,
      disposeScope: () => {
        throw disposeError
      }
    }))
    app.onError((error, c) => {
      handledError = error
      return json(error, c)
    })
    app.get('/ok', (c) => c.json({ ok: true }))

    const response = await app.request('/ok')

    expect(response.status).toBe(200)
    expect(handledError).toBeUndefined()
    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to dispose InferDI Hono request scope',
      disposeError
    )

    errorSpy.mockRestore()
  })

  it('swallows fallback logging failures after the response is produced', async () => {
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    root.nextScope = new TestScope({ disposeError })
    const app = new Hono()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      throw new Error('logger failed')
    })

    app.use('*', inferdiHono({ container: root }))
    app.get('/ok', (c) => c.json({ ok: true }))

    const response = await app.request('/ok')

    expect(response.status).toBe(200)
    expect(errorSpy).toHaveBeenCalled()

    errorSpy.mockRestore()
  })

  it('propagates the route error and logs disposal failures separately', async () => {
    const root = new TestRoot()
    const routeError = new Error('route failed')
    const disposeError = new Error('dispose failed')
    const handled: Error[] = []
    root.nextScope = new TestScope({ disposeError })
    const app = new Hono()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    app.use('*', inferdiHono({ container: root }))
    app.onError((error, c) => {
      handled.push(error)
      return json(error, c)
    })
    app.get('/boom', () => {
      throw routeError
    })

    const response = await app.request('/boom')

    expect(response.status).toBe(500)
    /*
     * The route error reaches onError once; the dispose error is logged, never
     * aggregated into the response
     */
    expect(handled).toEqual([routeError])
    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to dispose InferDI Hono request scope',
      disposeError
    )

    errorSpy.mockRestore()
  })

  it('lets onDisposeError swallow cleanup failures', async () => {
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    const logged: unknown[] = []
    root.nextScope = new TestScope({ disposeError })
    const app = new Hono()

    app.use('*', inferdiHono({
      container: root,
      onDisposeError: (error, c) => {
        logged.push(error)
        expect(c.req.path).toBe('/ok')
      }
    }))
    app.get('/ok', (c) => c.json({ ok: true }))

    const response = await app.request('/ok')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(logged).toEqual([disposeError])
  })

  it('lets an async onDisposeError handle cleanup failures', async () => {
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    const logged: unknown[] = []
    root.nextScope = new TestScope({ disposeError })
    const app = new Hono()

    app.use('*', inferdiHono({
      container: root,
      onDisposeError: async (error) => {
        await Promise.resolve()
        logged.push(error)
      }
    }))
    app.get('/ok', (c) => c.json({ ok: true }))

    const response = await app.request('/ok')

    expect(response.status).toBe(200)
    expect(logged).toEqual([disposeError])
  })

  it('logs an aggregate when onDisposeError throws, still propagating the route error', async () => {
    const root = new TestRoot()
    const routeError = new Error('route failed')
    const disposeError = new Error('dispose failed')
    const handlerError = new Error('logger failed')
    const handled: Error[] = []
    root.nextScope = new TestScope({ disposeError })
    const app = new Hono()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    app.use('*', inferdiHono({
      container: root,
      onDisposeError: () => {
        throw handlerError
      }
    }))
    app.onError((error, c) => {
      handled.push(error)
      return json(error, c)
    })
    app.get('/boom', () => {
      throw routeError
    })

    const response = await app.request('/boom')
    const aggregate = errorSpy.mock.calls[0]?.[1] as AggregateError

    expect(response.status).toBe(500)
    expect(handled).toEqual([routeError])
    expect(aggregate).toBeInstanceOf(AggregateError)
    expect(aggregate.errors).toEqual([disposeError, handlerError])

    errorSpy.mockRestore()
  })

  it('logs an aggregate when an async onDisposeError rejects', async () => {
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    const handlerError = new Error('async logger failed')
    let handledError: Error | undefined
    root.nextScope = new TestScope({ disposeError })
    const app = new Hono()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    app.use('*', inferdiHono({
      container: root,
      onDisposeError: async () => {
        throw handlerError
      }
    }))
    app.onError((error, c) => {
      handledError = error
      return json(error, c)
    })
    app.get('/ok', (c) => c.json({ ok: true }))

    const response = await app.request('/ok')
    const aggregate = errorSpy.mock.calls[0]?.[1] as AggregateError

    expect(response.status).toBe(200)
    expect(handledError).toBeUndefined()
    expect(aggregate).toBeInstanceOf(AggregateError)
    expect(aggregate.errors).toEqual([disposeError, handlerError])

    errorSpy.mockRestore()
  })

  it('clears c.var[key] before the error handler runs on a setupScope failure', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    let scopeInErrorHandler: unknown = 'unset'
    const app = new Hono<InferdiHonoEnv<TestRoot>>()

    app.use('*', inferdiHono({
      container: root,
      setupScope: () => {
        throw setupError
      }
    }))
    app.onError((error, c) => {
      scopeInErrorHandler = c.var.di
      return json(error, c, 418)
    })
    app.get('/ok', (c) => c.json({ ok: true }))

    const response = await app.request('/ok')

    expect(response.status).toBe(418)
    expect(scopeInErrorHandler).toBeUndefined()
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('supports boolean and predicate autoDispose controls', async () => {
    const booleanRoot = new TestRoot()
    const predicateRoot = new TestRoot()
    const booleanApp = new Hono()
    const predicateApp = new Hono()

    booleanApp.use('*', inferdiHono({
      container: booleanRoot,
      autoDispose: false
    }))
    booleanApp.get('/manual', (c) => c.json({ ok: true }))

    predicateApp.use('*', inferdiHono({
      container: predicateRoot,
      autoDispose: (c) => c.req.path !== '/manual'
    }))
    predicateApp.get('/manual', (c) => c.json({ ok: true }))
    predicateApp.get('/auto', (c) => c.json({ ok: true }))

    await booleanApp.request('/manual')
    await predicateApp.request('/manual')
    await predicateApp.request('/auto')

    expect(booleanRoot.scopes[0]?.disposeCalls).toBe(0)
    expect(predicateRoot.scopes[0]?.disposeCalls).toBe(0)
    expect(predicateRoot.scopes[1]?.disposeCalls).toBe(1)
  })

  it('supports an asynchronous autoDispose predicate', async () => {
    const root = new TestRoot()
    const app = new Hono()

    app.use('*', inferdiHono({
      container: root,
      autoDispose: async (c) => c.req.path !== '/manual'
    }))
    app.get('/manual', (c) => c.json({ ok: true }))
    app.get('/auto', (c) => c.json({ ok: true }))

    await app.request('/manual')
    await app.request('/auto')

    expect(root.scopes[0]?.disposeCalls).toBe(0)
    expect(root.scopes[1]?.disposeCalls).toBe(1)
  })

  it.each([
    ['autoDispose: false', false],
    ['a false predicate', () => false]
  ] as const)('keeps manual ownership after a handled route error with %s', async (_label, autoDispose) => {
    const root = new TestRoot()
    const routeError = new Error('route failed')
    const app = new Hono<InferdiHonoEnv<TestRoot>>()

    app.use('*', inferdiHono({ container: root, autoDispose }))
    app.onError((error, c) => json(error, c))
    app.get('/boom', () => {
      throw routeError
    })

    const response = await app.request('/boom')
    const scope = root.scopes[0]

    try {
      expect(response.status).toBe(500)
      expect(await response.json()).toEqual({ message: 'route failed' })
      expect(scope?.disposed).toBe(false)
      expect(scope?.disposeCalls).toBe(0)
    } finally {
      await scope?.dispose()
    }

    expect(scope?.disposeCalls).toBe(1)
  })

  it('logs an aggregate of autoDispose predicate and cleanup failures', async () => {
    const root = new TestRoot()
    const predicateError = new Error('predicate failed')
    const disposeError = new Error('dispose failed')
    let handledError: Error | undefined
    root.nextScope = new TestScope({ disposeError })
    const app = new Hono()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    app.use('*', inferdiHono({
      container: root,
      autoDispose: async () => {
        throw predicateError
      }
    }))
    app.onError((error, c) => {
      handledError = error
      return json(error, c)
    })
    app.get('/ok', (c) => c.json({ ok: true }))

    const response = await app.request('/ok')
    const aggregate = errorSpy.mock.calls[0]?.[1] as AggregateError

    expect(response.status).toBe(200)
    expect(handledError).toBeUndefined()
    expect(aggregate).toBeInstanceOf(AggregateError)
    expect(aggregate.errors).toEqual([predicateError, disposeError])

    errorSpy.mockRestore()
  })

  it('awaits an async onDisposeError for autoDispose predicate failures', async () => {
    const root = new TestRoot()
    const predicateError = new Error('predicate failed')
    const handled: unknown[] = []
    const app = new Hono()

    app.use('*', inferdiHono({
      container: root,
      autoDispose: () => {
        throw predicateError
      },
      onDisposeError: async (error) => {
        await Promise.resolve()
        handled.push(error)
      }
    }))
    app.get('/ok', (c) => c.json({ ok: true }))

    const response = await app.request('/ok')

    expect(response.status).toBe(200)
    expect(handled).toEqual([predicateError])
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('uses the default synchronous disposal path', async () => {
    const scope = new SyncScope()
    const root = new SingleScopeRoot(scope)
    const app = new Hono()

    app.use('*', inferdiHono({ container: root }))
    app.get('/ok', (c) => c.json({ ok: true }))

    const response = await app.request('/ok')

    expect(response.status).toBe(200)
    expect(scope.disposeCalls).toBe(1)
  })

  it('logs synchronous default disposal throws without replacing the response', async () => {
    const disposeError = new Error('sync default dispose failed')
    const scope = new SyncScope(disposeError)
    const root = new SingleScopeRoot(scope)
    const app = new Hono()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    app.use('*', inferdiHono({ container: root }))
    app.get('/ok', (c) => c.json({ ok: true }))

    const response = await app.request('/ok')

    expect(response.status).toBe(200)
    expect(scope.disposeCalls).toBe(1)
    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to dispose InferDI Hono request scope',
      disposeError
    )

    errorSpy.mockRestore()
  })

  it('rethrows the route error and logs cleanup failures separately', async () => {
    const root = new TestRoot()
    const nextError = new Error('next failed')
    const disposeError = new Error('dispose failed')
    root.nextScope = new TestScope({ disposeError })
    const middleware = inferdiHono({ container: root })
    const fakeContext = { get: () => undefined, set: () => {} } as unknown as Context
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(
      middleware(fakeContext, async () => {
        throw nextError
      })
    ).rejects.toBe(nextError)

    expect(errorSpy).toHaveBeenCalledWith(
      'Failed to dispose InferDI Hono request scope',
      disposeError
    )

    errorSpy.mockRestore()
  })

  it('rethrows the route error unchanged when cleanup succeeds', async () => {
    const root = new TestRoot()
    const nextError = new Error('next failed')
    const middleware = inferdiHono({ container: root })
    const fakeContext = { get: () => undefined, set: () => {} } as unknown as Context

    await expect(
      middleware(fakeContext, async () => {
        throw nextError
      })
    ).rejects.toBe(nextError)

    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('skipInferdiDispose skips every middleware instance on a successful request', async () => {
    const firstRoot = new TestRoot()
    const secondRoot = new TestRoot()
    const app = new Hono<
      InferdiHonoEnv<TestRoot> & InferdiHonoEnv<TestRoot, 'other'>
    >()

    app.use('*', inferdiHono({ container: firstRoot }))
    app.use('*', inferdiHono({ container: secondRoot, key: 'other' }))
    app.get('/stream', (c) => {
      skipInferdiDispose(c)
      return c.json({ skipped: true })
    })

    const response = await app.request('/stream')

    expect(response.status).toBe(200)
    expect(firstRoot.scopes[0]?.disposeCalls).toBe(0)
    expect(secondRoot.scopes[0]?.disposeCalls).toBe(0)
  })

  it('transfers a streaming scope until the stream callback disposes it', async () => {
    const root = new TestRoot()
    const streamStarted = deferred<TestScope>()
    const releaseStream = deferred()
    const streamDisposed = deferred()
    const app = new Hono<InferdiHonoEnv<TestRoot>>()

    app.use('*', inferdiHono({ container: root }))
    app.get('/stream', (c) => {
      const scope = c.var.di
      skipInferdiDispose(c)
      return streamText(c, async (stream) => {
        streamStarted.resolve(scope)
        try {
          await releaseStream.promise
          expect(scope.disposed).toBe(false)
          await stream.write(scope.get('users').profile('stream').id)
        } finally {
          try {
            await scope.dispose()
          } finally {
            streamDisposed.resolve()
          }
        }
      })
    })

    const response = await app.request('/stream')
    const scope = await streamStarted.promise

    try {
      expect(scope.disposeCalls).toBe(0)
      expect(scope.disposed).toBe(false)
    } finally {
      releaseStream.resolve()
      await streamDisposed.promise
    }

    expect(await response.text()).toBe('stream')
    expect(scope.disposeCalls).toBe(1)
    expect(scope.disposed).toBe(true)
  })

  it('leaves a cancelled response body scope with the stream owner', async () => {
    const root = new TestRoot()
    const cancelled = deferred()
    const app = new Hono<InferdiHonoEnv<TestRoot>>()
    let exposed: TestScope | undefined

    app.use('*', inferdiHono({container: root}))
    app.get('/stream', (c) => {
      const scope = c.var.di
      exposed = scope
      skipInferdiDispose(c)
      const body = new ReadableStream<string>({
        start(controller) {
          controller.enqueue(scope.get('users').profile('first').id)
        },
        async cancel() {
          try {
            expect(scope.disposeCalls).toBe(0)
            expect(c.var.di).toBe(scope)
            await scope.dispose()
          } finally {
            cancelled.resolve()
          }
        }
      })
      return new Response(body)
    })

    const response = await app.request('/stream')
    const reader = response.body!.getReader()
    expect(await reader.read()).toEqual({done: false, value: 'first'})
    expect(exposed).toBe(root.scopes[0])
    expect(exposed?.disposed).toBe(false)
    await reader.cancel()
    await cancelled.promise
    expect(exposed?.disposed).toBe(true)
    expect(exposed?.disposeCalls).toBe(1)
  })

  it('skipInferdiDispose does not skip disposal when the request fails', async () => {
    const root = new TestRoot()
    const routeError = new Error('route failed')
    let handledError: Error | undefined
    const app = new Hono<InferdiHonoEnv<TestRoot>>()

    app.use('*', inferdiHono({ container: root }))
    app.onError((error, c) => {
      handledError = error
      return json(error, c, 500)
    })
    app.get('/boom', (c) => {
      skipInferdiDispose(c)
      throw routeError
    })

    const response = await app.request('/boom')

    expect(response.status).toBe(500)
    expect(handledError).toBe(routeError)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  describe.each(nonErrorFailures)('throwing $label', ({failure}) => {
    it.each([true, false])('honors autoDispose: %s when a route fails after skip', async (autoDispose) => {
      const root = new TestRoot()
      const handledErrors: Error[] = []
      const app = new Hono<InferdiHonoEnv<TestRoot>>()
        .use(inferdiHono({container: root, autoDispose}))
        .onError((error, context) => {
          handledErrors.push(error)
          expect(context.error).toBe(error)
          expect(context.var.di).toBe(root.scopes[0])
          expect(context.var.di.disposed).toBe(false)
          return context.text('handled', 503)
        })
        .get('/', (context) => {
          skipInferdiDispose(context)
          throw failure
        })

      try {
        await expectNonErrorFailure(app.fetch(new Request('http://localhost/')), failure, handledErrors)
        expect(root.scopes[0]?.disposed).toBe(autoDispose)
        expect(root.scopes[0]?.disposeCalls).toBe(autoDispose ? 1 : 0)
      } finally {
        if (!autoDispose) await root.scopes[0]?.dispose()
      }
    })

    it('disposes a half-built scope before surfacing a setup failure', async () => {
      const root = new TestRoot()
      const handledErrors: Error[] = []
      const route = vi.fn((context: Context) => context.text('unexpected route'))
      const app = new Hono<InferdiHonoEnv<TestRoot>>()
        .use(inferdiHono({
          container: root,
          autoDispose: false,
          setupScope(scope, context) {
            expect(context.var.di).toBe(scope)
            throw failure
          }
        }))
        .onError((error, context) => {
          handledErrors.push(error)
          expect(context.var.di).toBeUndefined()
          expect(root.scopes[0]?.disposed).toBe(true)
          return context.text('handled', 503)
        })
        .get('/', route)

      await expectNonErrorFailure(app.fetch(new Request('http://localhost/')), failure, handledErrors)
      expect(route).not.toHaveBeenCalled()
      expect(root.scopes[0]?.disposed).toBe(true)
      expect(root.scopes[0]?.disposeCalls).toBe(1)
    })
  })

  it('skipInferdiDispose skips disposal for one request only', async () => {
    const root = new TestRoot()
    const app = new Hono<InferdiHonoEnv<TestRoot>>()

    app.use('*', inferdiHono({ container: root }))
    app.get('/stream', (c) => {
      skipInferdiDispose(c)
      return c.json({ skipped: true })
    })
    app.get('/normal', (c) => c.json({ skipped: false }))

    const skipped = await app.request('/stream')
    const normal = await app.request('/normal')

    expect(skipped.status).toBe(200)
    expect(normal.status).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(0)
    expect(root.scopes[1]?.disposeCalls).toBe(1)
  })
})
