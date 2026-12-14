import { Elysia, t } from 'elysia'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {Container as ProductionContainer} from '@inferdi/inferdi/production'
import {Container as DevelopmentContainer} from '@inferdi/inferdi/development'
import {
  inferdiElysia,
  skipInferdiDispose,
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

async function waitForAfterResponse() {
  await delay(5)
}

function request(path: string, init?: RequestInit) {
  return new Request(`http://localhost${path}`, init)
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

  get(key: 'health') {
    return {
      check: () => 'ok'
    }
  }
}

function jsonError(
  target: { value?: unknown },
  status = 500
) {
  return ({ error, set }: { error: Readonly<Error>, set: { status?: number } }) => {
    target.value = error
    set.status = status
    return { message: error.message }
  }
}

describe('@inferdi/elysia', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([false, true])('isolates concurrent executions of the same Request (skip first: %s)', async (skipFirst) => {
    const root = new TestRoot()
    const both = deferred()
    const release = deferred()
    let runs = 0
    const app = new Elysia()
      .use(inferdiElysia({container: root}))
      .get('/reuse', async (context) => {
        const run = ++runs
        if (run === 1 && skipFirst) skipInferdiDispose(context)
        if (run === 2) both.resolve()
        await release.promise
        return String(run)
      })
    const sameRequest = request('/reuse')
    const responses = [app.handle(sameRequest), app.handle(sameRequest)]
    await both.promise
    release.resolve()
    expect(await Promise.all(responses.map(async (response) => (await response).text())))
      .toEqual(['1', '2'])
    await waitForAfterResponse()

    expect(root.scopes.map((scope) => scope.disposeCalls)).toEqual([skipFirst ? 0 : 1, 1])
    if (skipFirst) await root.scopes[0]?.dispose()
  })

  it('honors manual ownership set with a request-only context', async () => {
    const root = new TestRoot()
    const app = new Elysia().use(inferdiElysia({container: root})).get('/manual', () => 'ok')
    const manualRequest = request('/manual')
    skipInferdiDispose({request: manualRequest})
    expect(await (await app.handle(manualRequest)).text()).toBe('ok')
    await waitForAfterResponse()
    expect(root.scopes[0]?.disposeCalls).toBe(0)
    await root.scopes[0]?.dispose()
  })

  it('creates one request scope and disposes it after a successful response', async () => {
    const root = new TestRoot()
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .get('/users/:id', ({ di, params }) =>
        di.get('users').profile(params.id)
      )

    const response = await app.handle(request('/users/42'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ id: '42', requestId: '' })
    expect(root.createScopeCalls).toBe(1)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(root.scopes[0]?.disposed).toBe(true)
  })

  it.each([
    {runtime: 'production', Container: ProductionContainer},
    {runtime: 'development', Container: DevelopmentContainer}
  ])('resolves and disposes a real input-refined async Container scope ($runtime)', async ({Container}) => {
    const resourceDisposed = deferred()
    const laterAfterResponse = deferred<boolean>()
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
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        createScope: (receivedRoot, { request }) => {
          const scope = receivedRoot.createScope({
            requestId: request.headers.get('x-request-id') ?? ''
          })
          const dispose = scope.dispose.bind(scope)
          vi.spyOn(scope, 'dispose').mockImplementation(() => {
            scopeDisposeCalls += 1
            return dispose()
          })
          return scope
        }
      }))
      .onAfterResponse(() => {
        laterAfterResponse.resolve(resourceDisposeCalls === 1)
      })
      .get('/service', async ({ di }) => {
        const lazy = di.get('serviceLazy')
        const pending = lazy.get()
        expect(di.getAsync('service')).toBe(pending)
        const service = await pending
        return { requestId: service.requestId }
      })

    const response = await app.handle(request('/service', {
      headers: { 'x-request-id': 'elysia-request' }
    }))

    expect(await laterAfterResponse.promise).toBe(true)
    await resourceDisposed.promise
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ requestId: 'elysia-request' })
    expect(scopeDisposeCalls).toBe(1)
    expect(resourceDisposeCalls).toBe(1)
  })

  it('keeps scoped state isolated between requests', async () => {
    const root = new TestRoot()
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        setupScope: (scope, { request }) => {
          scope.requestId = request.headers.get('x-request-id') ?? ''
        }
      }))
      .get('/users/:id', ({ di, params }) =>
        di.get('users').profile(params.id)
      )

    const first = await app.handle(request('/users/1', {
      headers: { 'x-request-id': 'first' }
    }))
    const second = await app.handle(request('/users/2', {
      headers: { 'x-request-id': 'second' }
    }))
    await waitForAfterResponse()

    expect(await first.json()).toEqual({ id: '1', requestId: 'first' })
    expect(await second.json()).toEqual({ id: '2', requestId: 'second' })
    expect(root.scopes).toHaveLength(2)
    expect(root.scopes[0]).not.toBe(root.scopes[1])
    expect(root.scopes.map((scope) => scope.disposeCalls)).toEqual([1, 1])
  })

  it('supports a custom context key', async () => {
    const root = new TestRoot()
    const app = new Elysia()
      .use(inferdiElysia({ container: root, key: 'container' }))
      .get('/users/:id', ({ container, params }) =>
        container.get('users').profile(params.id)
      )

    const response = await app.handle(request('/users/7'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ id: '7', requestId: '' })
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('uses custom async createScope, setupScope, and disposeScope hooks', async () => {
    const root = new TestRoot()
    const customScope = new TestScope()
    const disposed: TestScope[] = []
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        createScope: async (receivedRoot, context) => {
          expect(receivedRoot).toBe(root)
          expect(context.request.url).toBe('http://localhost/users/8')
          await delay(1)
          return customScope
        },
        setupScope: async (scope, context) => {
          await delay(1)
          scope.requestId = context.request.headers.get('x-request-id') ?? ''
        },
        disposeScope: async (scope, context) => {
          expect(context.di).toBe(scope)
          expect(context.phase).toBe('afterResponse')
          await delay(1)
          disposed.push(scope)
        }
      }))
      .get('/users/:id', ({ di, params }) =>
        di.get('users').profile(params.id)
      )

    const response = await app.handle(request('/users/8', {
      headers: { 'x-request-id': 'custom' }
    }))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ id: '8', requestId: 'custom' })
    expect(root.createScopeCalls).toBe(0)
    expect(disposed).toEqual([customScope])
  })

  it('awaits async disposal before later afterResponse hooks', async () => {
    const root = new TestRoot()
    const lifecycle: string[] = []
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        disposeScope: async () => {
          await delay(1)
          lifecycle.push('disposed')
        }
      }))
      .onAfterResponse(() => {
        lifecycle.push('afterResponse')
      })
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))

    await vi.waitFor(() => {
      expect(lifecycle).toHaveLength(2)
    })

    expect(response.status).toBe(200)
    expect(lifecycle).toEqual(['disposed', 'afterResponse'])
  })

  it('supports custom createScope without setupScope', async () => {
    const root = new TestRoot()
    const customScope = new TestScope()
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        createScope: () => customScope
      }))
      .get('/users/:id', ({ di, params }) =>
        di.get('users').profile(params.id)
      )

    const response = await app.handle(request('/users/9'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ id: '9', requestId: '' })
    expect(root.createScopeCalls).toBe(0)
    expect(customScope.disposeCalls).toBe(1)
  })

  it('supports synchronous default scope disposal', async () => {
    class SyncScope implements InferdiScope {
      disposeCalls = 0

      dispose() {
        this.disposeCalls += 1
      }
    }

    class SyncRoot {
      readonly scopes: SyncScope[] = []

      createScope() {
        const scope = new SyncScope()
        this.scopes.push(scope)
        return scope
      }
    }

    const root = new SyncRoot()
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('logs synchronous default-dispose throws without replacing the response', async () => {
    const disposeError = new Error('sync default dispose failed')
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})

    class SyncThrowingScope implements InferdiScope {
      disposeCalls = 0

      dispose() {
        this.disposeCalls += 1
        throw disposeError
      }
    }

    class SyncThrowingRoot {
      readonly scopes: SyncThrowingScope[] = []

      createScope() {
        const scope = new SyncThrowingScope()
        this.scopes.push(scope)
        return scope
      }
    }

    const root = new SyncThrowingRoot()
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(consoleError).toHaveBeenCalledWith(
      'Failed to dispose InferDI Elysia request scope',
      {
        err: disposeError,
        phase: 'afterResponse'
      }
    )

    consoleError.mockRestore()
  })

  it('forwards createScope failures without disposing', async () => {
    const root = new TestRoot()
    const createError = new Error('create failed')
    const handled: { value?: unknown } = {}
    root.createScopeError = createError
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .onError(jsonError(handled, 503))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ message: 'create failed' })
    expect(handled.value).toBe(createError)
    expect(root.scopes).toHaveLength(0)
  })

  it('disposes a half-built scope when setupScope fails', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const handled: { value?: unknown } = {}
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        setupScope: () => {
          throw setupError
        }
      }))
      .onError(jsonError(handled, 418))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))

    expect(response.status).toBe(418)
    expect(handled.value).toBe(setupError)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('surfaces only the setup error and logs the cleanup failure', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const disposeError = new Error('setup cleanup failed')
    const handled: { value?: unknown } = {}
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    root.nextScope = new TestScope({ disposeError })
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        setupScope: async () => {
          throw setupError
        }
      }))
      .onError(jsonError(handled))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))

    expect(response.status).toBe(500)
    expect(handled.value).toBe(setupError)
    expect(consoleError).toHaveBeenCalledOnce()
    const [, payload] = consoleError.mock.calls[0] ?? []
    expect(payload).toMatchObject({ phase: 'setup' })
    expect((payload as { err?: unknown }).err).toBe(disposeError)

    consoleError.mockRestore()
  })

  it('keeps setup errors when onDisposeError handles setup cleanup failures', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const disposeError = new Error('setup cleanup failed')
    const handled: { value?: unknown } = {}
    const logged: unknown[] = []
    root.nextScope = new TestScope({ disposeError })
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        setupScope: () => {
          throw setupError
        },
        onDisposeError: async (error, context) => {
          await delay(1)
          logged.push([error, context.phase])
        }
      }))
      .onError(jsonError(handled, 409))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))

    expect(response.status).toBe(409)
    expect(handled.value).toBe(setupError)
    expect(logged).toEqual([[disposeError, 'setup']])
  })

  it('surfaces the setup error and logs synchronous onDisposeError failures', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const disposeError = new Error('setup cleanup failed')
    const handlerError = new Error('logger failed')
    const handled: { value?: unknown } = {}
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    root.nextScope = new TestScope({ disposeError })
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        setupScope: () => {
          throw setupError
        },
        onDisposeError: () => {
          throw handlerError
        }
      }))
      .onError(jsonError(handled))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))

    expect(response.status).toBe(500)
    expect(handled.value).toBe(setupError)
    expect(consoleError).toHaveBeenCalledOnce()
    const [, payload] = consoleError.mock.calls[0] ?? []
    expect(payload).toMatchObject({ phase: 'setup' })
    expect((payload as { err?: unknown }).err).toBeInstanceOf(AggregateError)
    expect(((payload as { err: AggregateError }).err).errors).toEqual([
      disposeError,
      handlerError
    ])
    expect(root.scopes[0]?.disposeCalls).toBe(1)

    consoleError.mockRestore()
  })

  it('surfaces the setup error and logs rejected onDisposeError failures', async () => {
    const root = new TestRoot()
    const setupError = new Error('setup failed')
    const disposeError = new Error('setup cleanup failed')
    const handlerError = new Error('async logger failed')
    const handled: { value?: unknown } = {}
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    root.nextScope = new TestScope({ disposeError })
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        setupScope: async () => {
          throw setupError
        },
        onDisposeError: async () => {
          throw handlerError
        }
      }))
      .onError(jsonError(handled))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))

    expect(response.status).toBe(500)
    expect(handled.value).toBe(setupError)
    expect(consoleError).toHaveBeenCalledOnce()
    const [, payload] = consoleError.mock.calls[0] ?? []
    expect(payload).toMatchObject({ phase: 'setup' })
    expect((payload as { err?: unknown }).err).toBeInstanceOf(AggregateError)
    expect(((payload as { err: AggregateError }).err).errors).toEqual([
      disposeError,
      handlerError
    ])

    consoleError.mockRestore()
  })

  it('disposes after handled route errors without replacing the response', async () => {
    const root = new TestRoot()
    const routeError = new Error('route failed')
    const handled: { value?: unknown } = {}
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .onError(jsonError(handled, 409))
      .get('/boom', () => {
        throw routeError
      })

    const response = await app.handle(request('/boom'))
    await waitForAfterResponse()

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ message: 'route failed' })
    expect(handled.value).toBe(routeError)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('keeps the request scope alive for user onError handlers', async () => {
    const root = new TestRoot()
    const routeError = new Error('route failed')
    const observed: unknown[] = []
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .onError(({ di, set }) => {
        observed.push([di.disposed, di.get('users').profile('error')])
        set.status = 409
        return { handled: true }
      })
      .get('/boom', () => {
        throw routeError
      })

    const response = await app.handle(request('/boom'))

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ handled: true })
    expect(observed).toEqual([
      [false, { id: 'error', requestId: '' }]
    ])
    expect(root.scopes[0]?.disposeCalls).toBe(0)

    await waitForAfterResponse()

    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(root.scopes[0]?.disposed).toBe(true)
  })

  it('disposes after beforeHandle errors', async () => {
    const root = new TestRoot()
    const hookError = new Error('before failed')
    const handled: { value?: unknown } = {}
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .onBeforeHandle(() => {
        throw hookError
      })
      .onError(jsonError(handled, 410))
      .get('/boom', () => ({ unreachable: true }))

    const response = await app.handle(request('/boom'))
    await waitForAfterResponse()

    expect(response.status).toBe(410)
    expect(handled.value).toBe(hookError)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('disposes after validation errors that happen after derive', async () => {
    const root = new TestRoot()
    const handled: { value?: unknown } = {}
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .onError(jsonError(handled, 422))
      .get('/needs-header', ({ di }) => di.get('users').profile('1'), {
        headers: t.Object({
          'x-user-id': t.String()
        })
      })

    const response = await app.handle(request('/needs-header'))
    await waitForAfterResponse()

    expect(response.status).toBe(422)
    expect(handled.value).toBeInstanceOf(Error)
    expect(root.createScopeCalls).toBe(1)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('runs setupValidatedScope after validation with the request scope', async () => {
    const root = new TestRoot()
    const calls: unknown[] = []
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        setupValidatedScope: (scope, context) => {
          if (!context.headers || typeof context.headers !== 'object' || !('x-user-id' in context.headers)) return
          calls.push([context.di === scope, context.headers['x-user-id']])
          const userId = context.headers['x-user-id']
          if (typeof userId === 'string') scope.requestId = userId
        }
      }))
      .get('/needs-header', ({ di }) => di.get('users').profile('1'), {
        headers: t.Object({
          'x-user-id': t.String()
        })
      })

    const response = await app.handle(request('/needs-header', {
      headers: { 'x-user-id': 'validated-user' }
    }))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      id: '1',
      requestId: 'validated-user'
    })
    expect(calls).toEqual([[true, 'validated-user']])
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('does not run setupValidatedScope when validation fails', async () => {
    const root = new TestRoot()
    const handled: { value?: unknown } = {}
    const setupValidatedScope = vi.fn()
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        setupValidatedScope
      }))
      .onError(jsonError(handled, 422))
      .get('/needs-header', ({ di }) => di.get('users').profile('1'), {
        headers: t.Object({
          'x-user-id': t.String()
        })
      })

    const response = await app.handle(request('/needs-header'))
    await waitForAfterResponse()

    expect(response.status).toBe(422)
    expect(handled.value).toBeInstanceOf(Error)
    expect(setupValidatedScope).not.toHaveBeenCalled()
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  describe.each([
    {runtime: 'production', Container: ProductionContainer},
    {runtime: 'development', Container: DevelopmentContainer}
  ])('validated scope composition ($runtime)', ({Container}) => {
    it.each([undefined, false])('closes a failed validated scope before onError (autoDispose %s)', async (autoDispose) => {
      const root = new Container()
      const scope = root.createScope()
      const failure = new Error('validated setup failed')
      const observed: unknown[] = []
      const app = new Elysia()
        .use(inferdiElysia({
          container: root, createScope: () => scope,
          ...(autoDispose === false ? {autoDispose} : {}),
          async setupValidatedScope(_scope, ctx) {
            skipInferdiDispose(ctx)
            throw failure
          },
          async disposeScope(target, ctx) {
            await delay(0)
            observed.push(ctx.phase, ctx.di, ctx.error)
            await target.dispose()
          }
        }))
        .onError((ctx) => {
          observed.push(ctx.error, Reflect.get(ctx, 'di'), scope.disposed)
          return 'handled'
        })
        .get('/', () => 'unexpected route')

      expect(await (await app.handle(request('/'))).text()).toBe('handled')
      await waitForAfterResponse()
      expect(observed).toEqual(['setup', scope, failure, failure, undefined, true])
    })

    it.each([0, 1, 2])('exposes and unwinds same-key scopes (failing hook %s)', async (failing) => {
      const root = new Container()
      const first = root.createScope()
      const secondRoot = new Container()
      const secondCreation = vi.spyOn(secondRoot, 'createScope')
      const failure = new Error('one validated setup failed')
      const events: unknown[] = []
      const app = new Elysia()
        .use(inferdiElysia({
          container: root, createScope: () => first,
          async setupValidatedScope(scope, ctx) {
            await delay(0)
            events.push(ctx.di === scope)
            if (failing === 1) {
              skipInferdiDispose(ctx)
              throw failure
            }
          }
        }))
        .use(inferdiElysia({
          container: secondRoot,
          ...(failing !== 2 ? {autoDispose: false} : {}),
          async setupValidatedScope(scope, ctx) {
            await delay(0)
            events.push(ctx.di === scope)
            if (failing === 2) throw failure
          }
        }))
        .onError(ctx => { events.push(ctx.error, Reflect.get(ctx, 'di')); return 'handled' })
        .get('/', ctx => { events.push(ctx.di); return 'last' })

      expect(await (await app.handle(request('/'))).text()).toBe(failing ? 'handled' : 'last')
      await waitForAfterResponse()
      const second = secondCreation.mock.results[0]?.value
      expect(events).toEqual(failing === 1
        ? [true, failure, second]
        : failing === 2 ? [true, true, failure, first] : [true, true, second])
      expect(first.disposed).toBe(true)
      expect(second?.disposed).toBe(failing !== 0)
      if (failing === 0) await second?.dispose()
    })
  })

  it.each(['set', 'phase', 'request', 'url', 'qi', '__proto__', 'constructor', 'prototype'])('rejects a reserved runtime context key %s', (reserved) => {
    const key: string = reserved
    const root = new TestRoot()
    expect(() => inferdiElysia({container: root, key})).toThrow('is reserved')
    expect(() => inferdiElysia({container: root, key, scopePerRequest: false})).toThrow('is reserved')
    expect(root.createScopeCalls).toBe(0)
  })

  it.each([true, false])('honors skip when an earlier onError handles the error (aot %s)', async (aot) => {
    const root = new TestRoot()
    const app = new Elysia({aot})
      .onError(() => 'handled')
      .use(inferdiElysia({container: root}))
      .get('/', (ctx) => {
        skipInferdiDispose(ctx)
        throw new Error('route failed')
      })
    expect(await (await app.handle(request('/'))).text()).toBe('handled')
    await waitForAfterResponse()
    expect(root.scopes[0]?.disposeCalls).toBe(0)
    await root.scopes[0]?.dispose()
  })

  it('disposes after setupValidatedScope failures without running the handler', async () => {
    const root = new TestRoot()
    const setupError = new Error('validated setup failed')
    const handled: { value?: unknown } = {}
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        setupValidatedScope: () => {
          throw setupError
        }
      }))
      .onError(jsonError(handled, 409))
      .get('/needs-header', () => ({ unreachable: true }), {
        headers: t.Object({
          'x-user-id': t.String()
        })
      })

    const response = await app.handle(request('/needs-header', {
      headers: { 'x-user-id': 'validated-user' }
    }))
    await waitForAfterResponse()

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ message: 'validated setup failed' })
    expect(handled.value).toBe(setupError)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('does not clean up when parsing fails before derive creates a scope', async () => {
    const root = new TestRoot()
    const handled: { value?: unknown } = {}
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .onError(jsonError(handled, 400))
      .post('/json', ({ di }) => di.get('users').profile('1'), {
        body: t.Object({
          name: t.String()
        })
      })

    const response = await app.handle(request('/json', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{'
    }))

    expect(response.status).toBe(400)
    expect(handled.value).toBeInstanceOf(Error)
    expect(root.createScopeCalls).toBe(0)
  })

  it('does not replace error responses when cleanup fails on the error path', async () => {
    const root = new TestRoot()
    const routeError = new Error('route failed')
    const disposeError = new Error('dispose failed')
    const handled: { value?: unknown } = {}
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    root.nextScope = new TestScope({ disposeError })
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .onError(jsonError(handled, 409))
      .get('/boom', () => {
        throw routeError
      })

    const response = await app.handle(request('/boom'))
    await waitForAfterResponse()

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ message: 'route failed' })
    expect(handled.value).toBe(routeError)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(consoleError).toHaveBeenCalledWith(
      'Failed to dispose InferDI Elysia request scope',
      {
        err: disposeError,
        phase: 'error'
      }
    )

    consoleError.mockRestore()
  })

  it('lets onDisposeError observe error-path cleanup failures', async () => {
    const root = new TestRoot()
    const routeError = new Error('route failed')
    const disposeError = new Error('dispose failed')
    const logged: unknown[] = []
    root.nextScope = new TestScope({ disposeError })
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        onDisposeError: (error, context) => {
          logged.push([error, context.phase, context.error])
        }
      }))
      .onError(({ error, set }) => {
        set.status = 409
        return { message: error.message }
      })
      .get('/boom', () => {
        throw routeError
      })

    const response = await app.handle(request('/boom'))
    await waitForAfterResponse()

    expect(response.status).toBe(409)
    expect(logged).toEqual([[disposeError, 'error', routeError]])
  })

  it('logs afterResponse disposal errors by default', async () => {
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    root.nextScope = new TestScope({ disposeError })
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(consoleError).toHaveBeenCalledWith(
      'Failed to dispose InferDI Elysia request scope',
      {
        err: disposeError,
        phase: 'afterResponse'
      }
    )

    consoleError.mockRestore()
  })

  it('logs custom disposeScope failures by default', async () => {
    const root = new TestRoot()
    const disposeError = new Error('custom dispose failed')
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        disposeScope: () => {
          throw disposeError
        }
      }))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(0)
    expect(consoleError).toHaveBeenCalledWith(
      'Failed to dispose InferDI Elysia request scope',
      {
        err: disposeError,
        phase: 'afterResponse'
      }
    )

    consoleError.mockRestore()
  })

  it('lets onDisposeError handle afterResponse cleanup failures', async () => {
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    const logged: unknown[] = []
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    root.nextScope = new TestScope({ disposeError })
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        onDisposeError: async (error, context) => {
          await delay(1)
          logged.push([error, context.phase])
        }
      }))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))

    await vi.waitFor(() => {
      expect(logged).toEqual([[disposeError, 'afterResponse']])
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(consoleError).not.toHaveBeenCalled()

    consoleError.mockRestore()
  })

  it('handles synchronous disposeScope throws', async () => {
    const root = new TestRoot()
    const disposeError = new Error('sync dispose failed')
    const logged: unknown[] = []
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        disposeScope: () => {
          throw disposeError
        },
        onDisposeError: (error, context) => {
          logged.push([error, context.phase])
        }
      }))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(logged).toEqual([[disposeError, 'afterResponse']])
  })

  it('supports boolean and predicate autoDispose controls', async () => {
    const booleanRoot = new TestRoot()
    const predicateRoot = new TestRoot()
    const booleanApp = new Elysia()
      .use(inferdiElysia({
        container: booleanRoot,
        autoDispose: false
      }))
      .get('/manual', () => ({ ok: true }))
    const predicateApp = new Elysia()
      .use(inferdiElysia({
        container: predicateRoot,
        autoDispose: (context) =>
          new URL(context.request.url).pathname !== '/manual'
      }))
      .get('/manual', () => ({ ok: true }))
      .get('/auto', () => ({ ok: true }))

    await booleanApp.handle(request('/manual'))
    await predicateApp.handle(request('/manual'))
    await predicateApp.handle(request('/auto'))
    await waitForAfterResponse()

    expect(booleanRoot.scopes[0]?.disposeCalls).toBe(0)
    expect(predicateRoot.scopes[0]?.disposeCalls).toBe(0)
    expect(predicateRoot.scopes[1]?.disposeCalls).toBe(1)
  })

  it.each([
    ['autoDispose: false', false],
    ['a false predicate', () => false]
  ] as const)('keeps manual ownership after a handled route error with %s', async (_label, autoDispose) => {
    const root = new TestRoot()
    const handled: { value?: unknown } = {}
    const afterResponse = deferred()
    const app = new Elysia()
      .use(inferdiElysia({ container: root, autoDispose }))
      .onError(jsonError(handled))
      .onAfterResponse(() => {
        afterResponse.resolve()
      })
      .get('/boom', () => {
        throw new Error('route failed')
      })

    const response = await app.handle(request('/boom'))
    await afterResponse.promise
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

  it('reports autoDispose failures and still attempts disposal', async () => {
    const root = new TestRoot()
    const predicateError = new Error('predicate failed')
    const disposeError = new Error('dispose failed')
    const logged: unknown[] = []
    root.nextScope = new TestScope({ disposeError })
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        autoDispose: async () => {
          throw predicateError
        },
        onDisposeError: async (error, context) => {
          logged.push([error, context.phase])
        }
      }))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(logged).toEqual([
      [predicateError, 'afterResponse'],
      [disposeError, 'afterResponse']
    ])
  })

  it('logs aggregated cleanup errors by default', async () => {
    const root = new TestRoot()
    const predicateError = new Error('predicate failed')
    const disposeError = new Error('dispose failed')
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    root.nextScope = new TestScope({ disposeError })
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        autoDispose: () => {
          throw predicateError
        }
      }))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(consoleError).toHaveBeenCalledOnce()

    const [, payload] = consoleError.mock.calls[0] ?? []
    expect(payload).toMatchObject({ phase: 'afterResponse' })
    expect(
      (payload as { err?: unknown }).err
    ).toBeInstanceOf(AggregateError)
    expect(
      ((payload as { err: AggregateError }).err).errors
    ).toEqual([predicateError, disposeError])

    consoleError.mockRestore()
  })

  it('logs both cleanup and onDisposeError failures', async () => {
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    const handlerError = new Error('logger failed')
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    root.nextScope = new TestScope({ disposeError })
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        onDisposeError: () => {
          throw handlerError
        }
      }))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(consoleError).toHaveBeenCalledOnce()

    const [, payload] = consoleError.mock.calls[0] ?? []
    expect(payload).toMatchObject({ phase: 'afterResponse' })
    expect(
      (payload as { err?: unknown }).err
    ).toBeInstanceOf(AggregateError)
    expect(
      ((payload as { err: AggregateError }).err).errors
    ).toEqual([disposeError, handlerError])

    consoleError.mockRestore()
  })

  it('ignores failures from the default cleanup logger', async () => {
    const root = new TestRoot()
    const disposeError = new Error('dispose failed')
    const loggerError = new Error('logger failed')
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {
        throw loggerError
      })
    root.nextScope = new TestScope({ disposeError })
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .get('/ok', () => ({ ok: true }))

    const response = await app.handle(request('/ok'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(consoleError).toHaveBeenCalledOnce()

    consoleError.mockRestore()
  })

  it('skipInferdiDispose skips disposal for one request only', async () => {
    const root = new TestRoot()
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .get('/stream', (context) => {
        skipInferdiDispose(context)
        return { skipped: true }
      })
      .get('/normal', () => ({ skipped: false }))

    const skipped = await app.handle(request('/stream'))
    const normal = await app.handle(request('/normal'))
    await waitForAfterResponse()

    expect(skipped.status).toBe(200)
    expect(normal.status).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(0)
    expect(root.scopes[1]?.disposeCalls).toBe(1)
  })

  it('transfers a streaming scope until the stream callback disposes it', async () => {
    const root = new TestRoot()
    const streamStarted = deferred<TestScope>()
    const releaseStream = deferred()
    const afterResponse = deferred()
    const streamDisposed = deferred()
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .onAfterResponse(() => {
        afterResponse.resolve()
      })
      .get('/stream', (context) => {
        const scope = context.di
        skipInferdiDispose(context)
        return new Response(new ReadableStream({
          async start(controller) {
            streamStarted.resolve(scope)
            try {
              await releaseStream.promise
              await afterResponse.promise
              expect(scope.disposed).toBe(false)
              const id = scope.get('users').profile('stream').id
              controller.enqueue(new TextEncoder().encode(id))
              controller.close()
            } catch (error) {
              controller.error(error)
            } finally {
              try {
                await scope.dispose()
              } finally {
                streamDisposed.resolve()
              }
            }
          }
        }))
      })

    const response = await app.handle(request('/stream'))
    const scope = await streamStarted.promise
    await afterResponse.promise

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

  it('skipInferdiDispose skips disposal with custom autoDispose settings', async () => {
    const root = new TestRoot()
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        autoDispose: true
      }))
      .get('/stream', (context) => {
        skipInferdiDispose(context)
        return { skipped: true }
      })

    const response = await app.handle(request('/stream'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(0)
  })

  it('skipInferdiDispose short-circuits the custom disposal path on success', async () => {
    const root = new TestRoot()
    let autoDisposeCalls = 0
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        /*
         * A predicate forces the custom `disposeOnce` path; skip must
         * short-circuit before the predicate is ever evaluated
         */
        autoDispose: () => {
          autoDisposeCalls += 1
          return true
        }
      }))
      .get('/stream', (context) => {
        skipInferdiDispose(context)
        return { skipped: true }
      })

    const response = await app.handle(request('/stream'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(root.scopes[0]?.disposeCalls).toBe(0)
    expect(autoDisposeCalls).toBe(0)
  })

  it('skipInferdiDispose does not skip disposal when the request fails', async () => {
    const root = new TestRoot()
    const routeError = new Error('stream setup failed')
    const handled: { value?: unknown } = {}
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .onError(jsonError(handled, 409))
      .get('/stream', (context) => {
        skipInferdiDispose(context)
        throw routeError
      })

    const response = await app.handle(request('/stream'))
    await waitForAfterResponse()

    expect(response.status).toBe(409)
    expect(handled.value).toBe(routeError)
    expect(root.scopes[0]?.disposeCalls).toBe(1)
  })

  it('skipInferdiDispose skips every plugin instance on the request', async () => {
    const firstRoot = new TestRoot()
    const secondRoot = new TestRoot()
    const app = new Elysia()
      .use(inferdiElysia({ container: firstRoot, key: 'first' }))
      .use(inferdiElysia({ container: secondRoot, key: 'second' }))
      .get('/stream', (context) => {
        skipInferdiDispose(context)
        return {
          same: context.first === context.second
        }
      })

    const response = await app.handle(request('/stream'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ same: false })
    expect(firstRoot.scopes[0]?.disposeCalls).toBe(0)
    expect(secondRoot.scopes[0]?.disposeCalls).toBe(0)
  })

  it('root-only mode exposes the root without request scopes', async () => {
    const root = new TestRoot()
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        scopePerRequest: false
      }))
      .get('/health', ({ di }) => di.get('health').check())

    const response = await app.handle(request('/health'))

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('ok')
    expect(root.createScopeCalls).toBe(0)
  })

  it.each([true, false])('exposes the root under an empty key (AOT %s)', async aot => {
    const root = new TestRoot()
    const app = new Elysia({aot})
      .use(inferdiElysia({container: root, scopePerRequest: false, key: ''}))
      .get('/health', ctx => String(ctx[''] === root))

    const response = await app.handle(request('/health'))

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('true')
    expect(root.createScopeCalls).toBe(0)
  })

  it('keeps differently keyed plugin instances independent', async () => {
    const firstRoot = new TestRoot()
    const secondRoot = new TestRoot()
    const app = new Elysia()
      .use(inferdiElysia({ container: firstRoot, key: 'first' }))
      .use(inferdiElysia({ container: secondRoot, key: 'second' }))
      .get('/both', ({ first, second }) => ({
        same: first === second
      }))

    const response = await app.handle(request('/both'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ same: false })
    expect(firstRoot.createScopeCalls).toBe(1)
    expect(secondRoot.createScopeCalls).toBe(1)
    expect(firstRoot.scopes[0]?.disposeCalls).toBe(1)
    expect(secondRoot.scopes[0]?.disposeCalls).toBe(1)
  })

  it('does not deduplicate separate same-key plugin factory calls', async () => {
    const firstRoot = new TestRoot()
    const secondRoot = new TestRoot()
    const app = new Elysia()
      .use(inferdiElysia({ container: firstRoot }))
      .use(inferdiElysia({ container: secondRoot }))
      .get('/same-key', ({ di }) => ({
        fromSecondPlugin: di === secondRoot.scopes[0]
      }))

    const response = await app.handle(request('/same-key'))
    await waitForAfterResponse()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ fromSecondPlugin: true })
    expect(firstRoot.createScopeCalls).toBe(1)
    expect(secondRoot.createScopeCalls).toBe(1)
    expect(firstRoot.scopes[0]?.disposeCalls).toBe(1)
    expect(secondRoot.scopes[0]?.disposeCalls).toBe(1)
  })

  it.each([false, true])('adds no request-time parsing inference (validated setup %s)', async (validated) => {
    /*
     * Elysia's Sucrose statically analyzes every lifecycle handler; the moment
     * one passes the whole `context` to another function it marks body/query/
     * cookie/header parsing as needed for every request in scope. The plugin's
     * hooks must touch only `request`, so they add no parsing a route did not
     * ask for. Assert the plugin leaves Elysia's inference identical to a bare
     * app with the same no-op route (robust against Elysia changing defaults)
     */
    const readInference = (app: unknown) =>
      (app as { inference: Record<string, boolean> }).inference
    const buildApp = (plugin?: Elysia) => {
      const base = new Elysia()
      return (plugin ? base.use(plugin) : base).get('/noop', () => 'ok')
    }

    const bare = buildApp()
    await bare.modules
    const withPlugin = buildApp(inferdiElysia({
      container: new TestRoot(),
      ...(validated ? {setupValidatedScope() {}} : {})
    }))
    await withPlugin.modules

    const bareInference = readInference(bare)
    const pluginInference = readInference(withPlugin)
    for (const field of ['body', 'query', 'cookie', 'headers'] as const) {
      expect(pluginInference[field]).toBe(bareInference[field])
    }
  })
})

// Elysia 1.4.32 dynamic-handle schedules afterResponse in finally before
// handleError's Promise settles. Revisit this boundary if the dynamic result changes.
for (const aot of [true, false]) {
  it(`observes Elysia afterResponse ordering during asynchronous onError (aot ${aot})`, async () => {
    const root = new TestRoot()
    const app = new Elysia({aot})
      .use(inferdiElysia({container: root}))
      .onError(async ({di}) => {
        await new Promise<void>(resolve => setImmediate(resolve))
        await new Promise<void>(resolve => setImmediate(resolve))
        return di?.disposed ? 'closed' : 'open'
      })
      .get('/', () => { throw new Error('route') })

    const response = await app.handle(request('/'))
    await waitForAfterResponse()
    expect(root.scopes[0]?.disposeCalls).toBe(1)
    expect(await response.text()).toBe(aot ? 'open' : 'closed')
  })
}

it('observes numeric defaults during dynamic derive', async () => {
  const seen: unknown[] = []
  const schema = t.Object({id: t.String({default: 'x'}), count: t.Number({default: 2})})
  const app = new Elysia({aot: false}).use(inferdiElysia({
    container: new TestRoot(),
    setupScope(_scope, {headers, query, params}) {
      seen.push(headers.count, query.count, params?.count)
    }
  })).get('/:id', () => 'ok', {params: schema, headers: schema, query: schema})
  expect((await app.handle(request('/x'))).status).toBe(200)
  expect(seen).toEqual([2, 2, 2])
})

it('allows whole-field transforms in validated setup', async () => {
  const seen: unknown[] = []
  const schema = t.Transform(t.Object({id: t.String()})).Decode(() => null).Encode(() => ({id: 'x'}))
  const app = new Elysia().use(inferdiElysia({
    container: new TestRoot(),
    setupValidatedScope(_scope, {headers, query, params}) {
      seen.push(headers, query, params)
    }
  })).get('/:id', () => 'ok', {params: schema, headers: schema, query: schema})
  expect((await app.handle(request('/x?id=x', {headers: {id: 'x'}}))).status).toBe(200)
  expect(seen).toEqual([null, null, null])
})

// Upstream reproduction without InferDI. Recheck the lifecycle contract when
// Elysia waits for the error handler before dispatching afterResponse.
it('reproduces dynamic afterResponse running inside an unfinished Elysia error handler', async () => {
  const events: string[] = []
  const app = new Elysia({aot: false})
    .onAfterResponse(() => { events.push('after') })
    .onError(async () => {
      events.push('start')
      await new Promise<void>(resolve => setImmediate(resolve))
      await new Promise<void>(resolve => setImmediate(resolve))
      events.push('end')
      return 'handled'
    })
    .get('/', () => { throw new Error('route') })

  expect(await (await app.handle(request('/'))).text()).toBe('handled')
  expect(events).toEqual(['start', 'after', 'end'])
})
