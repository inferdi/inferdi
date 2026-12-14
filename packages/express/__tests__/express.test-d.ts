import express, {
  type Request,
  type RequestHandler,
  type Response
} from 'express'
import {describe, expectTypeOf, it} from 'vitest'
import {Container} from '@inferdi/inferdi'
import {
  inferdiExpress,
  type InferdiExpressOptions,
  type InferdiRoot,
  type InferdiScope,
  type InferdiScopeOf
} from '../src/index'

class RequestContext {
  requestId = ''
}

class UserService {
  profile(id: string) {
    return { id }
  }
}

class AsyncUserService {
  constructor(readonly users: UserService) {}
}

const root = new Container()
  .registerClass('request', RequestContext, [], 'scoped')
  .registerClass('users', UserService, [], 'scoped')
  .registerAsyncFactory('asyncUsersSource', async () => new UserService(), [], 'scoped')
  .registerClass('asyncUsers', AsyncUserService, ['asyncUsersSource'], 'scoped')

type RootContainer = typeof root
type RequestContainer = ReturnType<RootContainer['createScope']>

class InputUserService {
  constructor(readonly request: RequestContext) {}
}

const inputRoot = new Container()
  .declareScopeInputs<{requestInput: RequestContext}>()
  .registerAsyncFactory(
    'inputUsers',
    async (request: RequestContext) => new InputUserService(request),
    ['requestInput'],
    'scoped'
  )

declare global {
  namespace Express {
    interface Request {
      di: RequestContainer
    }
  }
}

describe('@inferdi/express types', () => {
  it('keeps the default createScope path in the unrefined type-state', () => {
    const scope = inputRoot.createScope()

    expectTypeOf<InferdiScopeOf<typeof inputRoot>>().toEqualTypeOf<typeof scope>()
    // @ts-expect-error — default adapter scope creation provides no inputs
    scope.getAsync('inputUsers')
  })

  it('requires a factory when options promise a refined scope', () => {
    const refined = inputRoot.createScope({requestInput: new RequestContext()})
    // @ts-expect-error the zero-argument factory does not provision requestInput
    const options: InferdiExpressOptions<typeof inputRoot, typeof refined> = {container: inputRoot}
    void options
  })

  it('infers a refined scope from the custom createScope hook', () => {
    inferdiExpress({
      container: inputRoot,
      createScope: (receivedRoot) => receivedRoot.createScope({
        requestInput: new RequestContext()
      }),
      setupScope: (scope) => {
        expectTypeOf(scope.getAsync('inputUsers')).toEqualTypeOf<
          Promise<InputUserService>
        >()

        // @ts-expect-error — declarative async services require getAsync()
        scope.get('inputUsers')
      }
    })
  })

  it('accepts InferDI containers through structural root and scope types', () => {
    expectTypeOf<RequestContainer>().toMatchTypeOf<InferdiScope>()
    expectTypeOf<RootContainer>().toMatchTypeOf<InferdiRoot<RequestContainer>>()
    expectTypeOf<InferdiScopeOf<RootContainer>>().toEqualTypeOf<RequestContainer>()
  })

  it('returns a standard Express request handler', () => {
    const middleware = inferdiExpress({ container: root })

    expectTypeOf(middleware).toMatchTypeOf<RequestHandler>()
  })

  it('preserves exact request container types through declaration merging', () => {
    const app = express()

    app.use(inferdiExpress({ container: root }))
    app.get('/users/:id', (req, res) => {
      expectTypeOf(req.di).toEqualTypeOf<RequestContainer>()
      expectTypeOf(req.di.get('users')).toEqualTypeOf<UserService>()
      expectTypeOf(req.di.getAsync('asyncUsers')).toEqualTypeOf<
        Promise<AsyncUserService>
      >()

      // @ts-expect-error — propagated async services require getAsync()
      req.di.get('asyncUsers')

      // @ts-expect-error — missing DI keys remain compile errors
      req.di.get('missing')

      res.json(req.di.get('users').profile(req.params.id))
    })
  })

  it('types scope hooks with Express request and response objects', () => {
    const options: InferdiExpressOptions<RootContainer, RequestContainer> = {
      container: root,
      createScope: (receivedRoot, req, res) => {
        expectTypeOf(receivedRoot).toEqualTypeOf<RootContainer>()
        expectTypeOf(req).toEqualTypeOf<Request>()
        expectTypeOf(res).toEqualTypeOf<Response>()
        return receivedRoot.createScope()
      },
      setupScope: (scope, req, res) => {
        expectTypeOf(scope).toEqualTypeOf<RequestContainer>()
        expectTypeOf(req).toEqualTypeOf<Request>()
        expectTypeOf(res).toEqualTypeOf<Response>()
        scope.get('request').requestId = req.path
      },
      disposeScope: (scope, req, res) => {
        expectTypeOf(scope).toEqualTypeOf<RequestContainer>()
        expectTypeOf(req.di).toEqualTypeOf<RequestContainer>()
        expectTypeOf(res).toEqualTypeOf<Response>()
      },
      autoDispose: (req, res) => {
        expectTypeOf(req.di.get('users')).toEqualTypeOf<UserService>()
        expectTypeOf(res).toEqualTypeOf<Response>()
        return true
      },
      onDisposeError: (_error, req, res) => {
        expectTypeOf(req.di).toEqualTypeOf<RequestContainer>()
        expectTypeOf(res).toEqualTypeOf<Response>()
      }
    }

    void options
  })

  it('preserves custom createScope return types', () => {
    class CustomScope extends Container {
      readonly custom = true as const
    }

    const customRoot = {
      createScope: () => new CustomScope()
    }

    inferdiExpress({ container: customRoot })

    expectTypeOf<InferdiScopeOf<typeof customRoot>>().toEqualTypeOf<CustomScope>()
  })
})

const inputs = new Container().declareScopeInputs<{name: string}>()
const empty = inputs.createScope()
const ready = inputs.createScope({name: 'ready'})
declare const overloaded: {
  createScope(): typeof empty
  createScope(name: string): typeof ready
}
// @ts-expect-error The final overload cannot describe a no-argument call
inferdiExpress({container: overloaded})
inferdiExpress({container: overloaded, createScope: r => r.createScope(), setupScope(scope) {
  expectTypeOf(scope).toEqualTypeOf<typeof empty>()
}})
inferdiExpress({container: overloaded, createScope: r => r.createScope('ok'), setupScope(scope) {
  expectTypeOf(scope.get('name')).toEqualTypeOf<string>()
}})

declare function mixedCreator(parent: typeof inputs, context: unknown): typeof empty
declare function mixedCreator(): typeof ready
// @ts-expect-error The adapter passes the root and context
inferdiExpress({container: inputs, createScope: mixedCreator})
inferdiExpress({
  container: inputs,
  createScope: (parent, ctx) => mixedCreator(parent, ctx),
  setupScope(scope) { expectTypeOf(scope).toEqualTypeOf<typeof empty>() }
})

// Optional factories still need a safe default, even through a spread.
declare const optionalFactory: {container: typeof inputs, createScope?: () => typeof empty}
inferdiExpress(optionalFactory)
declare const optionalInput: {container: typeof inputs, createScope?: () => typeof ready}
// @ts-expect-error The input may be missing at setup
inferdiExpress({...optionalInput, setupScope(scope: typeof ready) { scope.get('name') }})

// Preserve contextual typing when setup precedes a context-sensitive factory.
inferdiExpress({
  container: inputs,
  setupScope(scope) { expectTypeOf(scope).toEqualTypeOf<typeof empty>() },
  createScope: parent => parent.createScope()
})
