import { Elysia } from 'elysia'
import {describe, expectTypeOf, it} from 'vitest'
import {Container} from '@inferdi/inferdi'
import {
  inferdiElysia,
  type InferdiElysiaContext,
  type InferdiElysiaLifecycleContext,
  type InferdiElysiaOptions,
  type InferdiElysiaRootContext,
  type InferdiElysiaValidatedContext,
  type InferdiRoot,
  type InferdiScope,
  type InferdiScopeOf
} from '../src/index'

class HealthService {
  check() {
    return true as const
  }
}

class RequestContext {
  requestId = ''
}

class UserService {
  profile(id: string) {
    return { id }
  }
}

const root = new Container()
  .registerClass('health', HealthService, [])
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
declare const withReserved: 'scope' | 'set'

describe('@inferdi/elysia types', () => {
  it('only guarantees the selected dynamic slot after narrowing', () => {
    expectTypeOf<InferdiElysiaContext<RequestContainer, typeof union>['left']>()
      .toEqualTypeOf<RequestContainer | undefined>()
    expectTypeOf<InferdiElysiaRootContext<RootContainer, typeof wide>['anything']>()
      .toEqualTypeOf<RootContainer | undefined>()
    expectTypeOf<InferdiElysiaLifecycleContext<RequestContainer, typeof pattern>['scope:1']>()
      .toEqualTypeOf<RequestContainer | undefined>()
    new Elysia().use(inferdiElysia({container: root, key: union})).get('/', ctx => {
      expectTypeOf(ctx.left).toEqualTypeOf<RequestContainer | undefined>()
      expectTypeOf(ctx.right).toEqualTypeOf<RequestContainer | undefined>()
      // @ts-expect-error a union key installs only one slot
      ctx.left.get('users')
      return 'ok'
    })
    new Elysia().use(inferdiElysia({container: root, key: wide})).get('/', ctx => {
      expectTypeOf(ctx.anything).toEqualTypeOf<RequestContainer | undefined>()
      return 'ok'
    })
    new Elysia().use(inferdiElysia({container: root, key: pattern})).get('/', ctx => {
      expectTypeOf(ctx['scope:1']).toEqualTypeOf<RequestContainer | undefined>()
      return 'ok'
    })
    new Elysia().use(inferdiElysia({container: root, key: union, scopePerRequest: false})).get('/', ctx => {
      expectTypeOf(ctx.left).toEqualTypeOf<RootContainer | undefined>()
      return 'ok'
    })
  })

  it('rejects statically known reserved context keys', () => {
    // @ts-expect-error Elysia owns set
    inferdiElysia({container: root, key: 'set'})
    // @ts-expect-error cleanup owns phase
    inferdiElysia({container: root, key: 'phase', scopePerRequest: false})
    // @ts-expect-error one possible key is reserved
    inferdiElysia({container: root, key: withReserved})
    // @ts-expect-error Elysia filters constructor during context merge
    inferdiElysia({container: root, key: 'constructor'})
    // @ts-expect-error Elysia filters prototype during decorator merge
    inferdiElysia({container: root, key: 'prototype', scopePerRequest: false})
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
    const options: InferdiElysiaOptions<typeof inputRoot, 'di', typeof refined> = {container: inputRoot}
    void options
  })

  it('infers a refined scope from the custom createScope hook', () => {
    const plugin = inferdiElysia({
      container: inputRoot,
      createScope: (receivedRoot) => receivedRoot.createScope({
        requestInput: new RequestContext()
      })
    })
    const app = new Elysia()
      .use(plugin)
      .get('/input-users', ({ di }) => {
        expectTypeOf(di.getAsync('inputUsers')).toEqualTypeOf<
          Promise<InputUserService>
        >()

        // @ts-expect-error — declarative async services require getAsync()
        di.get('inputUsers')

        return 'ok'
      })

    void app
  })

  it('accepts InferDI containers through structural root and scope types', () => {
    expectTypeOf<RequestContainer>().toMatchTypeOf<InferdiScope>()
    expectTypeOf<RootContainer>().toMatchTypeOf<InferdiRoot<RequestContainer>>()
    expectTypeOf<InferdiScopeOf<RootContainer>>().toEqualTypeOf<RequestContainer>()
  })

  it('exposes the default di context value', () => {
    const app = new Elysia()
      .use(inferdiElysia({ container: root }))
      .get('/users/:id', ({ di, params }) => {
        expectTypeOf(di).toEqualTypeOf<RequestContainer>()
        expectTypeOf(di.get('users')).toEqualTypeOf<UserService>()
        expectTypeOf(params.id).toEqualTypeOf<string>()

        // @ts-expect-error — missing DI keys remain compile errors
        di.get('missing')

        return di.get('users').profile(params.id)
      })

    void app
  })

  it('preserves the default key as the literal di key', () => {
    type Ctx = InferdiElysiaContext<RequestContainer>
    expectTypeOf<keyof Ctx>().toEqualTypeOf<'di'>()

    const plugin = inferdiElysia({ container: root, key: 'di' })
    const app = new Elysia().use(plugin).get('/ok', ({ di }) => {
      expectTypeOf(di).toEqualTypeOf<RequestContainer>()
      return 'ok'
    })

    void app
  })

  it('supports custom context keys', () => {
    const app = new Elysia()
      .use(inferdiElysia({ container: root, key: 'container' }))
      .get('/users/:id', ({ container, params }) => {
        expectTypeOf(container).toEqualTypeOf<RequestContainer>()
        expectTypeOf(container.get('users')).toEqualTypeOf<UserService>()

        // @ts-expect-error — default di is not exposed for a custom key
        container.di

        return container.get('users').profile(params.id)
      })

    type Ctx = InferdiElysiaContext<RequestContainer, 'container'>
    expectTypeOf<keyof Ctx>().toEqualTypeOf<'container'>()
    void app
  })

  it('accepts separately typed default options and a custom refined factory', () => {
    const defaults = {container: root} satisfies InferdiElysiaOptions<RootContainer>
    new Elysia().use(inferdiElysia(defaults)).get('/', ({di}) => {
      expectTypeOf(di).toEqualTypeOf<RequestContainer>()
      return 'ok'
    })

    const createScope = (parent: typeof inputRoot) => parent.createScope({
      requestInput: new RequestContext()
    })
    const custom = {
      container: inputRoot,
      key: 'requestScope',
      createScope,
      setupValidatedScope(scope, context) {
        expectTypeOf(context.requestScope).toEqualTypeOf<typeof scope>()
      }
    } satisfies InferdiElysiaOptions<typeof inputRoot, 'requestScope', ReturnType<typeof createScope>>
    new Elysia().use(inferdiElysia(custom)).get('/', ({requestScope}) => {
      expectTypeOf(requestScope.getAsync('inputUsers')).toEqualTypeOf<Promise<InputUserService>>()
      return 'ok'
    })
  })

  it('preserves custom createScope return types', () => {
    class CustomScope extends Container {
      readonly custom = true as const
    }

    const customRoot = {
      createScope: () => new CustomScope()
    }

    const app = new Elysia()
      .use(inferdiElysia({ container: customRoot }))
      .get('/custom', ({ di }) => {
        expectTypeOf(di).toEqualTypeOf<CustomScope>()
        expectTypeOf(di.custom).toEqualTypeOf<true>()
        return 'ok'
      })

    void app
  })

  it('types scoped hooks and cleanup callbacks', () => {
    const options: InferdiElysiaOptions<
      RootContainer,
      'di',
      RequestContainer
    > = {
      container: root,
      createScope: (receivedRoot, context) => {
        expectTypeOf(receivedRoot).toEqualTypeOf<RootContainer>()
        expectTypeOf(context.request).toEqualTypeOf<Request>()
        return root.createScope()
      },
      setupScope: (scope, context) => {
        expectTypeOf(scope).toEqualTypeOf<RequestContainer>()
        expectTypeOf(context.request).toEqualTypeOf<Request>()
        scope.get('request').requestId = 'typed'
      },
      setupValidatedScope: (scope, context) => {
        expectTypeOf(scope).toEqualTypeOf<RequestContainer>()
        expectTypeOf(context).toEqualTypeOf<
          InferdiElysiaValidatedContext<RequestContainer, 'di'>
        >()
        expectTypeOf(context.di).toEqualTypeOf<RequestContainer>()
        scope.get('request').requestId = context.request.method
      },
      disposeScope: (scope, context) => {
        expectTypeOf(scope).toEqualTypeOf<RequestContainer>()
        expectTypeOf(context).toEqualTypeOf<
          InferdiElysiaLifecycleContext<RequestContainer, 'di'>
        >()
        expectTypeOf(context.di).toEqualTypeOf<RequestContainer>()
      },
      autoDispose: (context) => {
        expectTypeOf(context.phase).toEqualTypeOf<
          'setup' | 'error' | 'afterResponse'
        >()
        return context.request.method !== 'LOCK'
      },
      onDisposeError: (_error, context) => {
        expectTypeOf(context.error).toEqualTypeOf<unknown>()
      }
    }

    void options
  })

  it('exposes root types in root-only mode', () => {
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        scopePerRequest: false
      }))
      .get('/health', ({ di }) => {
        expectTypeOf(di).toEqualTypeOf<RootContainer>()
        expectTypeOf(di.get('health').check()).toEqualTypeOf<true>()
        return di.get('health').check()
      })

    type Ctx = InferdiElysiaRootContext<RootContainer>
    expectTypeOf<keyof Ctx>().toEqualTypeOf<'di'>()
    void app
  })

  it('supports custom root-only keys', () => {
    const app = new Elysia()
      .use(inferdiElysia({
        container: root,
        key: 'root',
        scopePerRequest: false
      }))
      .get('/health', ({ root: container }) => {
        expectTypeOf(container).toEqualTypeOf<RootContainer>()
        return container.get('health').check()
      })

    type Ctx = InferdiElysiaRootContext<RootContainer, 'root'>
    expectTypeOf<keyof Ctx>().toEqualTypeOf<'root'>()
    void app
  })

  it('rejects request-scope options in root-only mode', () => {
    const validRootOnly: InferdiElysiaOptions<RootContainer, 'di'> = {
      container: root,
      scopePerRequest: false
    }
    void validRootOnly

    /*
     * The forbidden property makes the object incompatible with the discriminated
     * union, and TS attributes that error to the assignment, so `@ts-expect-error`
     * goes on the `const` line rather than the property line
     */

    // @ts-expect-error — createScope is scoped-mode behavior
    const invalidCreateScope: InferdiElysiaOptions<RootContainer, 'di'> = {
      container: root,
      scopePerRequest: false,
      createScope: () => root.createScope()
    }
    void invalidCreateScope

    // @ts-expect-error — setupScope is scoped-mode behavior
    const invalidSetupScope: InferdiElysiaOptions<RootContainer, 'di'> = {
      container: root,
      scopePerRequest: false,
      setupScope: () => {}
    }
    void invalidSetupScope

    // @ts-expect-error — setupValidatedScope is scoped-mode behavior
    const invalidSetupValidatedScope: InferdiElysiaOptions<RootContainer, 'di'> = {
      container: root,
      scopePerRequest: false,
      setupValidatedScope: () => {}
    }
    void invalidSetupValidatedScope

    // @ts-expect-error — disposeScope is scoped-mode behavior
    const invalidDisposeScope: InferdiElysiaOptions<RootContainer, 'di'> = {
      container: root,
      scopePerRequest: false,
      disposeScope: () => {}
    }
    void invalidDisposeScope

    // @ts-expect-error — autoDispose is scoped-mode behavior
    const invalidAutoDispose: InferdiElysiaOptions<RootContainer, 'di'> = {
      container: root,
      scopePerRequest: false,
      autoDispose: false
    }
    void invalidAutoDispose

    // @ts-expect-error — onDisposeError is scoped-mode behavior
    const invalidDisposeHandler: InferdiElysiaOptions<RootContainer, 'di'> = {
      container: root,
      scopePerRequest: false,
      onDisposeError: () => {}
    }
    void invalidDisposeHandler
  })

  it('does not expose di before plugin installation', () => {
    const app = new Elysia().get('/before', (context) => {
      // @ts-expect-error — the di context property is not globally augmented
      context.di
      return 'ok'
    })

    void app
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
inferdiElysia({container: overloaded})
inferdiElysia({container: overloaded, createScope: r => r.createScope(), setupScope(scope) {
  expectTypeOf(scope).toEqualTypeOf<typeof empty>()
}})
inferdiElysia({container: overloaded, createScope: r => r.createScope('ok'), setupScope(scope) {
  expectTypeOf(scope.get('name')).toEqualTypeOf<string>()
}})

type Named = InferdiElysiaOptions<typeof root, 'custom'>
const named: Named = {container: root, key: 'custom'}
inferdiElysia(named)
// @ts-expect-error Omitting the key would install di instead of custom
const missingKey: Named = {container: root}

inferdiElysia({
  container: root,
  setupValidatedScope(_scope, ctx) {
    expectTypeOf(ctx.query).toBeUnknown()
    expectTypeOf(ctx.params).toBeUnknown()
    expectTypeOf(ctx.headers).toBeUnknown()
    // @ts-expect-error Static routes may have no params
    ctx.params.id
    // @ts-expect-error Schemas can decode strings into numbers
    ctx.params?.id?.toUpperCase()
    // @ts-expect-error Validated fields need narrowing
    ctx.query.page?.trim()
    // @ts-expect-error Headers are also decoded
    ctx.headers.count?.trim()
    // @ts-expect-error Cookie values are schema-dependent
    ctx.cookie?.token?.value.trim()
    // @ts-expect-error Body schema is unknown
    ctx.body.id
  }
})

inferdiElysia({container: root, setupScope(_scope, ctx) {
  // @ts-expect-error Static routes have no params in AOT
  ctx.params.id
  // @ts-expect-error A query parameter can be absent
  ctx.query.id.trim()
  // @ts-expect-error Dynamic schema defaults may be numbers
  ctx.params?.id?.trim()
  // @ts-expect-error Header defaults are also schema-dependent
  ctx.headers.count?.trim()
}})

declare const dynamicOptions: InferdiElysiaOptions<typeof root, string> & {scopePerRequest?: true}
inferdiElysia(dynamicOptions)
declare const patternOptions: InferdiElysiaOptions<typeof root, `tenant-${string}`> & {scopePerRequest?: true}
inferdiElysia(patternOptions)
// @ts-expect-error A pattern that excludes the default slot needs a key
const missingPattern: InferdiElysiaOptions<typeof root, `tenant-${string}`> = {container: root}

declare const alternatives: InferdiElysiaOptions<typeof root, 'custom' | 'di'> & {scopePerRequest?: true}
inferdiElysia(alternatives)

const rootOptions: InferdiElysiaOptions<typeof root, 'custom'> = {
  container: root, scopePerRequest: false, key: 'custom'
}
inferdiElysia(rootOptions)
// @ts-expect-error A reserved key invalidates the entire union
const reservedOptions: InferdiElysiaOptions<typeof root, 'di' | 'body'> = {container: root, key: 'di'}

declare function mixedCreator(parent: typeof inputs, context: unknown): typeof empty
declare function mixedCreator(): typeof ready
// @ts-expect-error The adapter passes the root and context
inferdiElysia({container: inputs, createScope: mixedCreator})
inferdiElysia({
  container: inputs,
  createScope: (parent, ctx) => mixedCreator(parent, ctx),
  setupScope(scope) { expectTypeOf(scope).toEqualTypeOf<typeof empty>() }
})

// Optional factories still need a safe default, even through a spread.
declare const optionalFactory: {container: typeof inputs, createScope?: () => typeof empty}
inferdiElysia(optionalFactory)
declare const optionalInput: {container: typeof inputs, createScope?: () => typeof ready}
// @ts-expect-error The input may be missing at setup
inferdiElysia({...optionalInput, setupScope(scope: typeof ready) { scope.get('name') }})

// Preserve contextual typing when setup precedes a context-sensitive factory.
inferdiElysia({
  container: inputs,
  setupScope(scope) { expectTypeOf(scope).toEqualTypeOf<typeof empty>() },
  createScope: parent => parent.createScope()
})

// @ts-expect-error A root-only alternative must not make a required factory optional
const missingFactory: import('../src/index').InferdiElysiaOptions<typeof inputs, 'di', typeof ready> = optionalInput
