import Koa, {
  type DefaultContext,
  type DefaultState,
  type Middleware,
  type ParameterizedContext
} from 'koa'
import {describe, expectTypeOf, it} from 'vitest'
import {Container} from '@inferdi/inferdi'
import {
  inferdiKoa,
  type InferdiKoaContext,
  type InferdiKoaOptions,
  type InferdiKoaState,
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

const root = new Container()
  .registerClass('request', RequestContext, [], 'scoped')
  .registerClass('users', UserService, [], 'scoped')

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

declare const union: 'left' | 'right'
declare const wide: string
declare const pattern: `scope:${number}`

describe('@inferdi/koa types', () => {
  it('only guarantees the selected dynamic slot after narrowing', () => {
    expectTypeOf<InferdiKoaState<RequestContainer, typeof union>['left']>()
      .toEqualTypeOf<RequestContainer | undefined>()
    expectTypeOf<InferdiKoaState<RequestContainer, typeof wide>['anything']>()
      .toEqualTypeOf<RequestContainer | undefined>()
    expectTypeOf<InferdiKoaState<RequestContainer, typeof pattern>['scope:1']>()
      .toEqualTypeOf<RequestContainer | undefined>()
    new Koa().use(inferdiKoa({container: root, key: union})).use(ctx => {
      expectTypeOf(ctx.state.left).toEqualTypeOf<RequestContainer | undefined>()
      expectTypeOf(ctx.state.right).toEqualTypeOf<RequestContainer | undefined>()
      // @ts-expect-error a union key installs only one slot
      ctx.state.left.get('users')
    })
    new Koa<{}>().use(inferdiKoa<RootContainer, {}, DefaultContext, string>({container: root, key: wide})).use(ctx => {
      expectTypeOf(ctx.state.anything).toEqualTypeOf<RequestContainer | undefined>()
    })
    new Koa().use(inferdiKoa({container: root, key: pattern})).use(ctx => {
      expectTypeOf(ctx.state['scope:1']).toEqualTypeOf<RequestContainer | undefined>()
    })
  })

  it('keeps the default createScope path in the unrefined type-state', () => {
    const scope = inputRoot.createScope()

    expectTypeOf<InferdiScopeOf<typeof inputRoot>>().toEqualTypeOf<typeof scope>()
    // @ts-expect-error — default adapter scope creation provides no inputs
    scope.getAsync('inputUsers')
  })

  it('requires a factory when options promise a refined scope', () => {
    const refined = inputRoot.createScope({requestInput: new RequestContext()})
    // @ts-expect-error the zero-argument factory does not provision requestInput
    const options: InferdiKoaOptions<typeof inputRoot, {}, {}, 'di', typeof refined> = {container: inputRoot}
    void options
  })

  it('infers a refined scope from the custom createScope hook', () => {
    const middleware = inferdiKoa({
      container: inputRoot,
      createScope: (receivedRoot) => receivedRoot.createScope({
        requestInput: new RequestContext()
      })
    })
    const app = new Koa<{}>()
      .use(middleware)
      .use((ctx) => {
        expectTypeOf(ctx.state.di.getAsync('inputUsers')).toEqualTypeOf<
          Promise<InputUserService>
        >()

        // @ts-expect-error — declarative async services require getAsync()
        ctx.state.di.get('inputUsers')

        ctx.body = 'ok'
      })

    void app
  })

  it('accepts InferDI containers through structural root and scope types', () => {
    expectTypeOf<RequestContainer>().toMatchTypeOf<InferdiScope>()
    expectTypeOf<RootContainer>().toMatchTypeOf<InferdiRoot<RequestContainer>>()
    expectTypeOf<InferdiScopeOf<RootContainer>>().toEqualTypeOf<RequestContainer>()
  })

  it('exposes the default di state key', () => {
    type State = InferdiKoaState<RequestContainer>

    expectTypeOf<State['di']>().toEqualTypeOf<RequestContainer>()
    expectTypeOf<keyof State>().toEqualTypeOf<'di'>()
  })

  it('preserves custom state keys as literals', () => {
    type State = InferdiKoaState<RequestContainer, 'container'>

    expectTypeOf<State['container']>().toEqualTypeOf<RequestContainer>()
    expectTypeOf<keyof State>().toEqualTypeOf<'container'>()
  })

  it('returns middleware that augments Koa state with the default key', () => {
    type UpstreamState = { user: { id: string } }
    type UpstreamContext = { traceId: string }

    const middleware = inferdiKoa<RootContainer, UpstreamState, UpstreamContext>({
      container: root,
      createScope: (_root, ctx) => {
        expectTypeOf(ctx).toEqualTypeOf<
          ParameterizedContext<UpstreamState, UpstreamContext>
        >()
        expectTypeOf(ctx.state.user.id).toEqualTypeOf<string>()
        expectTypeOf(ctx.traceId).toEqualTypeOf<string>()
        return root.createScope()
      },
      setupScope: (scope, ctx) => {
        expectTypeOf(scope).toEqualTypeOf<RequestContainer>()
        scope.get('request').requestId = ctx.state.user.id
      }
    })

    expectTypeOf(middleware).toMatchTypeOf<
      Middleware<
        UpstreamState & InferdiKoaState<RequestContainer, 'di'>,
        UpstreamContext
      >
    >()
  })

  it('replaces the upstream slot in setup while preserving other state and context', () => {
    type State = {scope: string; user: {id: string}}
    type Context = {traceId: string}
    const options = {
      container: root,
      key: 'scope',
      createScope(parent, ctx) {
        expectTypeOf(ctx.state.scope).toEqualTypeOf<string>()
        return parent.createScope()
      },
      setupScope(scope, ctx) {
        expectTypeOf(ctx.state.scope).toEqualTypeOf<typeof scope>()
        expectTypeOf(ctx.state.user.id).toEqualTypeOf<string>()
        expectTypeOf(ctx.traceId).toEqualTypeOf<string>()
        // @ts-expect-error the upstream string has been replaced
        ctx.state.scope.toUpperCase()
      }
    } satisfies InferdiKoaOptions<RootContainer, State, Context, 'scope'>
    // @ts-expect-error an explicitly known string slot cannot accept a scope
    inferdiKoa<RootContainer, State, Context, 'scope'>(options)
  })

  it('preserves branch-specific state fields after exposing the scope', () => {
    type State =
      | {di?: InferdiScope; kind: 'user'; userId: string}
      | {di?: InferdiScope; kind: 'guest'; guestId: number}
    inferdiKoa<RootContainer, State>({
      container: root,
      setupScope(scope, ctx) {
        expectTypeOf(ctx.state.di).toEqualTypeOf<typeof scope>()
        if (ctx.state.kind === 'user') {
          expectTypeOf(ctx.state.userId).toEqualTypeOf<string>()
        } else {
          expectTypeOf(ctx.state.guestId).toEqualTypeOf<number>()
        }
      }
    })
  })

  it('types handlers through Koa use inference', () => {
    const app = new Koa<{}>()
      .use(inferdiKoa({ container: root }))
      .use((ctx) => {
        expectTypeOf(ctx.state.di).toEqualTypeOf<RequestContainer>()
        expectTypeOf(ctx.state.di.get('users')).toEqualTypeOf<UserService>()

        // @ts-expect-error — missing DI keys remain compile errors
        ctx.state.di.get('missing')

        ctx.body = ctx.state.di.get('users').profile('1')
      })

    void app
  })

  it('types handlers with custom state keys', () => {
    const app = new Koa<{}>()
      .use(inferdiKoa({ container: root, key: 'container' }))
      .use((ctx) => {
        expectTypeOf(ctx.state.container).toEqualTypeOf<RequestContainer>()
        expectTypeOf(ctx.state.container.get('users')).toEqualTypeOf<UserService>()
        ctx.body = ctx.state.container.get('users').profile('1')
      })

    void app
  })

  it('can describe local Koa contexts without global augmentation', () => {
    type State =
      & DefaultState
      & InferdiKoaState<RequestContainer, 'scope'>
    type AppContext = InferdiKoaContext<
      DefaultState,
      DefaultContext,
      RequestContainer,
      'scope'
    >

    expectTypeOf<State['scope']>().toEqualTypeOf<RequestContainer>()
    expectTypeOf<AppContext['state']['scope']>().toEqualTypeOf<RequestContainer>()
  })

  it('types disposal hooks with the concrete DI state', () => {
    const options: InferdiKoaOptions<
      RootContainer,
      {},
      {},
      'container',
      RequestContainer
    > = {
      container: root,
      key: 'container',
      disposeScope: (scope, ctx) => {
        expectTypeOf(scope).toEqualTypeOf<RequestContainer>()
        expectTypeOf(ctx.state.container).toEqualTypeOf<RequestContainer>()
      },
      autoDispose: (ctx) => {
        expectTypeOf(ctx.state.container.get('users')).toEqualTypeOf<UserService>()
        return true
      },
      onDisposeError: (_error, ctx) => {
        expectTypeOf(ctx.state.container).toEqualTypeOf<RequestContainer>()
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

    const app = new Koa<{}>()
      .use(inferdiKoa({ container: customRoot }))
      .use((ctx) => {
        expectTypeOf(ctx.state.di).toEqualTypeOf<CustomScope>()
        expectTypeOf(ctx.state.di.custom).toEqualTypeOf<true>()
        ctx.body = 'ok'
      })

    void app
  })

  it('leaves conflicts declared only on the Koa application to the runtime check', () => {
    new Koa<{di: string}>()
      .use(inferdiKoa({container: root}))
      .use((ctx) => {
        expectTypeOf(ctx.state.di.toUpperCase()).toEqualTypeOf<string>()
      })
    new Koa<{requestScope: string}>()
      .use(inferdiKoa({container: root, key: 'requestScope'}))
      .use((ctx) => { ctx.body = ctx.state.requestScope.toUpperCase() })

    // @ts-expect-error the explicitly known default slot has an incompatible type
    inferdiKoa<RootContainer, {di: string}>({container: root})
    // @ts-expect-error the explicitly known custom slot has an incompatible type
    inferdiKoa<RootContainer, {requestScope: string}, {}, 'requestScope'>({container: root, key: 'requestScope'})
    inferdiKoa<RootContainer, {di: InferdiScope}>({container: root})
  })

  it('infers a refined scope with a separate literal key alongside an upstream di', () => {
    new Koa<{di: string}>()
      .use(inferdiKoa({
        container: inputRoot,
        key: 'requestScope',
        createScope: (parent) => parent.createScope({requestInput: new RequestContext()})
      }))
      .use((ctx) => {
        expectTypeOf(ctx.state.di).toEqualTypeOf<string>()
        expectTypeOf(ctx.state.requestScope.getAsync('inputUsers')).toEqualTypeOf<Promise<InputUserService>>()
      })
  })

  it('does not expose di before middleware or user state typing', () => {
    const app = new Koa<{}>()

    app.use((ctx) => {
      // @ts-expect-error — the di state key is not globally augmented
      ctx.state.di
      ctx.body = 'ok'
    })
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
inferdiKoa({container: overloaded})
inferdiKoa({container: overloaded, createScope: r => r.createScope(), setupScope(scope) {
  expectTypeOf(scope).toEqualTypeOf<typeof empty>()
}})
inferdiKoa({container: overloaded, createScope: r => r.createScope('ok'), setupScope(scope) {
  expectTypeOf(scope.get('name')).toEqualTypeOf<string>()
}})

type Named = InferdiKoaOptions<typeof root, {}, {}, 'custom'>
const named: Named = {container: root, key: 'custom'}
inferdiKoa(named)
// @ts-expect-error Omitting the key would install di instead of custom
const missingKey: Named = {container: root}

declare const dynamicOptions: InferdiKoaOptions<typeof root, {}, {}, string>
inferdiKoa(dynamicOptions)
declare const patternOptions: InferdiKoaOptions<typeof root, {}, {}, `tenant-${string}`>
inferdiKoa(patternOptions)
// @ts-expect-error A pattern that excludes the default slot needs a key
const missingPattern: InferdiKoaOptions<typeof root, {}, {}, `tenant-${string}`> = {container: root}

declare const alternatives: InferdiKoaOptions<typeof root, {}, {}, 'custom' | 'di'>
inferdiKoa(alternatives)

declare function mixedCreator(parent: typeof inputs, context: unknown): typeof empty
declare function mixedCreator(): typeof ready
// @ts-expect-error The adapter passes the root and context
inferdiKoa({container: inputs, createScope: mixedCreator})
inferdiKoa({
  container: inputs,
  createScope: (parent, ctx) => mixedCreator(parent, ctx),
  setupScope(scope) { expectTypeOf(scope).toEqualTypeOf<typeof empty>() }
})

// Optional factories still need a safe default, even through a spread.
declare const optionalFactory: {container: typeof inputs, createScope?: () => typeof empty}
inferdiKoa(optionalFactory)
declare const optionalInput: {container: typeof inputs, createScope?: () => typeof ready}
// @ts-expect-error The input may be missing at setup
inferdiKoa({...optionalInput, setupScope(scope: typeof ready) { scope.get('name') }})

// Preserve contextual typing when setup precedes a context-sensitive factory.
inferdiKoa({
  container: inputs,
  setupScope(scope) { expectTypeOf(scope).toEqualTypeOf<typeof empty>() },
  createScope: parent => parent.createScope()
})
