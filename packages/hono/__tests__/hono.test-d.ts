import { Hono, type Context } from 'hono'
import {describe, expectTypeOf, it} from 'vitest'
import {Container} from '@inferdi/inferdi'
import {
  inferdiHono,
  type InferdiHonoEnv,
  type InferdiHonoOptions,
  type InferdiHonoScopeEnv,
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

describe('@inferdi/hono types', () => {
  it('only guarantees the selected dynamic slot after narrowing', () => {
    expectTypeOf<InferdiHonoScopeEnv<RequestContainer, typeof union>['Variables']['left']>()
      .toEqualTypeOf<RequestContainer | undefined>()
    expectTypeOf<InferdiHonoEnv<RootContainer, typeof wide>['Variables']['anything']>()
      .toEqualTypeOf<RequestContainer | undefined>()
    expectTypeOf<InferdiHonoScopeEnv<RequestContainer, typeof pattern>['Variables']['scope:1']>()
      .toEqualTypeOf<RequestContainer | undefined>()
    new Hono().use(inferdiHono({container: root, key: union})).get('/', c => {
      expectTypeOf(c.var.left).toEqualTypeOf<RequestContainer | undefined>()
      expectTypeOf(c.get('right')).toEqualTypeOf<RequestContainer | undefined>()
      // @ts-expect-error a union key installs only one slot
      c.var.left.get('users')
      return c.text(String(c.var.left?.has('users')))
    })
    new Hono().use(inferdiHono({container: root, key: wide})).get('/', c => {
      expectTypeOf(c.var.anything).toEqualTypeOf<RequestContainer | undefined>()
      return c.text('ok')
    })
    new Hono().use(inferdiHono({container: root, key: pattern})).get('/', c => {
      expectTypeOf(c.var['scope:1']).toEqualTypeOf<RequestContainer | undefined>()
      return c.text('ok')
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
    const options: InferdiHonoOptions<typeof inputRoot, {}, 'di', typeof refined> = {container: inputRoot}
    void options
  })

  it('infers a refined scope from the custom createScope hook', () => {
    const middleware = inferdiHono({
      container: inputRoot,
      createScope: (receivedRoot) => receivedRoot.createScope({
        requestInput: new RequestContext()
      })
    })
    const app = new Hono()
      .use('*', middleware)
      .get('/input-users', (c) => {
        expectTypeOf(c.var.di.getAsync('inputUsers')).toEqualTypeOf<
          Promise<InputUserService>
        >()

        // @ts-expect-error — declarative async services require getAsync()
        c.var.di.get('inputUsers')

        return c.text('ok')
      })

    void app
  })

  it('accepts InferDI containers through structural root and scope types', () => {
    expectTypeOf<RequestContainer>().toMatchTypeOf<InferdiScope>()
    expectTypeOf<RootContainer>().toMatchTypeOf<InferdiRoot<RequestContainer>>()
    expectTypeOf<InferdiScopeOf<RootContainer>>().toEqualTypeOf<RequestContainer>()
  })

  it('exposes the default di variable through c.var and c.get', () => {
    const app = new Hono()
      .use('*', inferdiHono({ container: root }))
      .get('/users/:id', (c) => {
        expectTypeOf(c.var.di).toEqualTypeOf<RequestContainer>()
        expectTypeOf(c.get('di')).toEqualTypeOf<RequestContainer>()
        expectTypeOf(c.var.di.get('users')).toEqualTypeOf<UserService>()

        // @ts-expect-error — missing DI keys remain compile errors
        c.var.di.get('missing')

        return c.json(c.var.di.get('users').profile(c.req.param('id')))
      })

    void app
  })

  it('preserves the default key as the literal di key', () => {
    type Env = InferdiHonoEnv<RootContainer>
    expectTypeOf<keyof Env['Variables']>().toEqualTypeOf<'di'>()

    /*
     * An explicit `key: 'di'` produces the same middleware type as omitting the
     * key entirely (both take the default-key overload)
     */
    const explicit = inferdiHono({ container: root, key: 'di' })
    const implicit = inferdiHono({ container: root })
    expectTypeOf(explicit).toEqualTypeOf<typeof implicit>()
  })

  it('supports custom context variable keys', () => {
    const app = new Hono()
      .use('*', inferdiHono({ container: root, key: 'container' }))
      .get('/users/:id', (c) => {
        expectTypeOf(c.var.container).toEqualTypeOf<RequestContainer>()
        expectTypeOf(c.get('container')).toEqualTypeOf<RequestContainer>()
        return c.json(c.var.container.get('users').profile(c.req.param('id')))
      })

    type Env = InferdiHonoEnv<RootContainer, 'container'>
    expectTypeOf<keyof Env['Variables']>().toEqualTypeOf<'container'>()
    void app
  })

  it('preserves custom createScope return types', () => {
    class CustomScope extends Container {
      readonly custom = true as const
    }

    const customRoot = {
      createScope: () => new CustomScope()
    }

    const app = new Hono()
      .use('*', inferdiHono({ container: customRoot }))
      .get('/custom', (c) => {
        expectTypeOf(c.var.di).toEqualTypeOf<CustomScope>()
        expectTypeOf(c.var.di.custom).toEqualTypeOf<true>()
        return c.text('ok')
      })

    void app
  })

  it('types setup hooks with existing Hono Bindings and Variables', () => {
    type UpstreamEnv = {
      Bindings: {
        DATABASE_URL: string
      }
      Variables: {
        authUser: { id: string }
      }
    }

    const middleware = inferdiHono<RootContainer, UpstreamEnv>({
      container: root,
      createScope: (_root, c) => {
        expectTypeOf(c).toEqualTypeOf<Context<UpstreamEnv>>()
        expectTypeOf(c.env.DATABASE_URL).toEqualTypeOf<string>()
        expectTypeOf(c.var.authUser.id).toEqualTypeOf<string>()
        return root.createScope()
      },
      setupScope: (scope, c) => {
        expectTypeOf(scope).toEqualTypeOf<RequestContainer>()
        expectTypeOf(c.var.di).toEqualTypeOf<RequestContainer>()
        expectTypeOf(c.env.DATABASE_URL).toEqualTypeOf<string>()
        scope.get('request').requestId = c.var.authUser.id
      }
    })

    expectTypeOf(middleware).toMatchTypeOf<
      (c: Context<UpstreamEnv & InferdiHonoEnv<RootContainer>>, next: () => Promise<void>) => unknown
    >()
  })

  it('supports separately typed default options and refined custom slots', () => {
    const options = {
      container: root,
      setupScope: (scope, c) => {
        expectTypeOf(c.var.di).toEqualTypeOf<typeof scope>()
      }
    } satisfies InferdiHonoOptions<RootContainer>
    inferdiHono(options)

    const createScope = (parent: typeof inputRoot) => parent.createScope({
      requestInput: new RequestContext()
    })
    const custom = {
      container: inputRoot,
      key: 'requestScope',
      createScope,
      setupScope(scope, c) {
        expectTypeOf(c.var.requestScope).toEqualTypeOf<typeof scope>()
        expectTypeOf(c.var.requestScope.getAsync('inputUsers')).toEqualTypeOf<Promise<InputUserService>>()
      }
    } satisfies InferdiHonoOptions<typeof inputRoot, {}, 'requestScope', ReturnType<typeof createScope>>
    new Hono().use('*', inferdiHono(custom)).get('/', (c) => {
      expectTypeOf(c.var.requestScope).toEqualTypeOf<ReturnType<typeof createScope>>()
      return c.text('ok')
    })
  })

  it('replaces the selected setup variable and rejects a known incompatible upstream slot', () => {
    type Upstream = {Bindings: {region: string}; Variables: {di: string; requestId: string}}
    const options = {
      container: root,
      createScope(parent, c) {
        expectTypeOf(c.var.di).toEqualTypeOf<string>()
        return parent.createScope()
      },
      setupScope(scope, c) {
        expectTypeOf(c.var.di).toEqualTypeOf<typeof scope>()
        expectTypeOf(c.var.requestId).toEqualTypeOf<string>()
        expectTypeOf(c.env.region).toEqualTypeOf<string>()
        // @ts-expect-error the adapter has replaced the selected variable
        c.var.di.toUpperCase()
      }
    } satisfies InferdiHonoOptions<RootContainer, Upstream>
    // @ts-expect-error Hono would intersect the old and new types downstream
    inferdiHono<RootContainer, Upstream>(options)
    // @ts-expect-error the upstream type is also known from createScope
    inferdiHono(options)

    inferdiHono<RootContainer, {Variables: {di: InferdiScope}}>({container: root})
    type RouteEnv = {Variables: {di: InferdiScope} | {di: string; other: number}}
    // @ts-expect-error one possible upstream slot has an incompatible type
    inferdiHono<RootContainer, RouteEnv>({container: root})
  })

  it('allows explicit option typing', () => {
    const options: InferdiHonoOptions<
      RootContainer,
      {},
      'container',
      RequestContainer
    > = {
      container: root,
      key: 'container',
      autoDispose: (c) => {
        expectTypeOf(c.var.container).toEqualTypeOf<RequestContainer>()
        return true
      },
      onDisposeError: (_error, c) => {
        expectTypeOf(c.var.container.get('users')).toEqualTypeOf<UserService>()
      }
    }

    void options
  })

  it('can expose a scope env directly', () => {
    type Env = InferdiHonoScopeEnv<RequestContainer, 'scope'>
    expectTypeOf<Env['Variables']['scope']>().toEqualTypeOf<RequestContainer>()
  })

  it('leaves conflicts declared only on the Hono application to the runtime check', () => {
    new Hono<{Variables: {di: string}}>()
      .use(inferdiHono({container: root}))
      .get('/', (c) => {
        expectTypeOf(c.var.di.toUpperCase()).toEqualTypeOf<string>()
        return c.text('ok')
      })
    new Hono<{Variables: {requestScope: string}}>()
      .use(inferdiHono({container: root, key: 'requestScope'}))
      .get('/', (c) => c.text(c.var.requestScope.toUpperCase()))

    // @ts-expect-error an explicitly known custom slot has an incompatible type
    inferdiHono<RootContainer, {Variables: {requestScope: string}}, 'requestScope'>({container: root, key: 'requestScope'})
  })

  it('infers a refined scope with a separate literal key alongside an upstream di', () => {
    new Hono<{Variables: {di: string}}>()
      .use(inferdiHono({
        container: inputRoot,
        key: 'requestScope',
        createScope: (parent) => parent.createScope({requestInput: new RequestContext()})
      }))
      .get('/', (c) => {
        expectTypeOf(c.var.di).toEqualTypeOf<string>()
        expectTypeOf(c.var.requestScope.getAsync('inputUsers')).toEqualTypeOf<Promise<InputUserService>>()
        return c.text(c.var.di.toUpperCase())
      })
  })

  it('does not expose di before middleware or app env typing', () => {
    const app = new Hono()

    app.get('/before', (c) => {
      // @ts-expect-error — the di variable is not globally augmented
      c.var.di
      return c.text('ok')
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
inferdiHono({container: overloaded})
inferdiHono({container: overloaded, createScope: r => r.createScope(), setupScope(scope) {
  expectTypeOf(scope).toEqualTypeOf<typeof empty>()
}})
inferdiHono({container: overloaded, createScope: r => r.createScope('ok'), setupScope(scope) {
  expectTypeOf(scope.get('name')).toEqualTypeOf<string>()
}})

type Named = InferdiHonoOptions<typeof root, {}, 'custom'>
const named: Named = {container: root, key: 'custom'}
inferdiHono(named)
// @ts-expect-error Omitting the key would install di instead of custom
const missingKey: Named = {container: root}

declare const overlap: {
  createScope(): typeof empty
  createScope(name?: string): typeof ready
}
declare const unionRoot: typeof overlap | typeof inputs
// @ts-expect-error An optional overload does not prove which zero-argument result wins
inferdiHono({container: overlap})
// @ts-expect-error An unsafe branch cannot disappear from a union
inferdiHono({container: unionRoot})
// @ts-expect-error A never return does not establish a scope
inferdiHono({container: {createScope(): never { throw new Error() }}})
declare const optional: {createScope(name?: string): typeof empty}
declare const rest: {createScope(...names: string[]): typeof ready}
declare const generic: {createScope<T extends string>(name?: T): typeof empty}
expectTypeOf<InferdiScopeOf<typeof optional | typeof rest>>().toEqualTypeOf<typeof empty | typeof ready>()
inferdiHono({container: generic, setupScope(s) { expectTypeOf(s).toEqualTypeOf<typeof empty>() }})
inferdiHono({container: optional})
inferdiHono({container: rest})

declare const dynamicOptions: InferdiHonoOptions<typeof root, {}, string>
inferdiHono(dynamicOptions)
declare const patternOptions: InferdiHonoOptions<typeof root, {}, `tenant-${string}`>
inferdiHono(patternOptions)
// @ts-expect-error A pattern that excludes the default slot needs a key
const missingPattern: InferdiHonoOptions<typeof root, {}, `tenant-${string}`> = {container: root}

declare const alternatives: InferdiHonoOptions<typeof root, {}, 'custom' | 'di'>
inferdiHono(alternatives)

declare const longList: {
  createScope(): typeof empty
  createScope(value: number): typeof empty
  createScope(value: string): typeof empty
  createScope(value?: boolean): typeof ready
}
declare const restOverlap: {
  createScope(...args: string[]): typeof empty
  createScope(): typeof ready
}
declare const conditional: {
  createScope<T extends string | undefined = undefined>(value?: T): [T] extends [undefined] ? typeof empty : typeof ready
}
// @ts-expect-error The first overload lies outside the supported list
inferdiHono({container: longList})
// @ts-expect-error The earlier rest overload accepts zero arguments
inferdiHono({container: restOverlap})
// @ts-expect-error The generic result depends on the type argument
inferdiHono({container: conditional})
inferdiHono({container: conditional, createScope: async parent => parent.createScope(), setupScope(scope) {
  expectTypeOf(scope).toEqualTypeOf<typeof empty>()
}})

declare function mixedCreator(parent: typeof inputs, context: unknown): typeof empty
declare function mixedCreator(): typeof ready
// @ts-expect-error The adapter passes the root and context
inferdiHono({container: inputs, createScope: mixedCreator})
inferdiHono({
  container: inputs,
  createScope: (parent, ctx) => mixedCreator(parent, ctx),
  setupScope(scope) { expectTypeOf(scope).toEqualTypeOf<typeof empty>() }
})

// Optional factories still need a safe default, even through a spread.
declare const optionalFactory: {container: typeof inputs, createScope?: () => typeof empty}
inferdiHono(optionalFactory)
declare const optionalInput: {container: typeof inputs, createScope?: () => typeof ready}
// @ts-expect-error The input may be missing at setup
inferdiHono({...optionalInput, setupScope(scope: typeof ready) { scope.get('name') }})

// Preserve contextual typing when setup precedes a context-sensitive factory.
inferdiHono({
  container: inputs,
  setupScope(scope) { expectTypeOf(scope).toEqualTypeOf<typeof empty>() },
  createScope: parent => parent.createScope()
})

declare const beyondLimit: {
  createScope(name: string): typeof empty
  createScope(id: number): typeof empty
  createScope(value: boolean): typeof empty
  createScope(): typeof ready
}
// @ts-expect-error Even a final zero-argument overload needs a wrapper beyond the bound
inferdiHono({container: beyondLimit})
inferdiHono({container: beyondLimit, createScope: parent => parent.createScope()})
