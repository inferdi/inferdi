import {Container} from '@inferdi/inferdi/production'
import {Container as DevelopmentContainer} from '@inferdi/inferdi/development'
import {Elysia, t} from 'elysia'
import {expectTypeOf} from 'vitest'
import {inferdiElysia, skipInferdiDispose, type InferdiElysiaContext, type InferdiElysiaOptions, type InferdiScopeOf} from '../src/index'

const symbol = Symbol('service')
declare const readyKey: 'one' | typeof symbol
declare const broadService: string
const root = new Container()
  .declareScopeInputs<{tenant: string}>()
  .registerValue('one', 1)
  .registerValue(symbol, 'symbol')
  .registerFactory('scoped', () => ({id: 1}), 'scoped')
  .registerAsyncFactory('later', async () => ({id: 2}), [], 'scoped')
const development = new DevelopmentContainer().registerValue('dev', true)
const directScope = root.createScope()
const directDevelopmentScope = development.createScope()
expectTypeOf<InferdiScopeOf<typeof root>>().toEqualTypeOf<typeof directScope>()
expectTypeOf<InferdiScopeOf<typeof development>>().toEqualTypeOf<typeof directDevelopmentScope>()

new Elysia()
  .use(inferdiElysia({container: root}))
  .get('/', ({di, ...context}) => {
    expectTypeOf(di.scope).toEqualTypeOf<InferdiScopeOf<typeof root>>()
    expectTypeOf(di.scope.get('scoped')).toEqualTypeOf<{id: number}>()
    expectTypeOf(di.scope.get(readyKey)).toEqualTypeOf<1 | 'symbol'>()
    // @ts-expect-error A broad string cannot establish service readiness
    di.scope.get(broadService)
    expectTypeOf(di.scope.getAsync('later')).toEqualTypeOf<Promise<{id: number}>>()
    skipInferdiDispose(context)
    // @ts-expect-error Async registration
    di.scope.get('later')
    // @ts-expect-error Missing scope input
    di.scope.get('tenant')
    // @ts-expect-error No such service
    di.scope.get('unknown')
    // @ts-expect-error Production API has no override capability
    di.scope.override('one', 2)
  })

new Elysia()
  .use(inferdiElysia({container: development}))
  .get('/', ({di}) => {
    expectTypeOf(di.scope).toEqualTypeOf<InferdiScopeOf<typeof development>>()
    expectTypeOf(di.scope.get('dev')).toEqualTypeOf<true>()
  })

new Elysia().use(inferdiElysia({
  container: root,
  key: 'binding',
  createScope: async (container, context) => {
    expectTypeOf(container).toEqualTypeOf<typeof root>()
    expectTypeOf(context.body).toEqualTypeOf<unknown>()
    return container.createScope({tenant: context.request.url})
  },
  setupScope(scope, context) {
    expectTypeOf(scope.get('tenant')).toEqualTypeOf<string>()
    expectTypeOf(context.request).toEqualTypeOf<Request>()
  },
  disposeScope(scope, context) {
    expectTypeOf(context.binding.scope).toEqualTypeOf<typeof scope>()
    return scope.dispose()
  },
  autoDispose(context) {
    expectTypeOf(context.binding.scope.get('tenant')).toEqualTypeOf<string>()
    return true
  },
  onDisposeError(error, context) {
    expectTypeOf(error).toEqualTypeOf<unknown>()
    expectTypeOf(context.binding.scope.get('tenant')).toEqualTypeOf<string>()
  }
})).post('/', {body: t.Object({tenant: t.String()})}, ({binding, body}) => {
  expectTypeOf(body.tenant).toEqualTypeOf<string>()
  return binding.scope.get('tenant')
})

new Elysia()
  .use(inferdiElysia({container: root, scopePerRequest: false, key: 'root'}))
  .get('/', ({root: binding}) => {
    expectTypeOf(binding.scope).toEqualTypeOf<typeof root>()
    // @ts-expect-error Root cannot resolve scoped registrations
    binding.scope.get('scoped')
    return binding.scope.get('one')
  })

declare const union: 'first' | 'second'
new Elysia()
  .decorate('existing', 123)
  .use(inferdiElysia({container: root, key: union}))
  .use(inferdiElysia({container: root, key: 'root', scopePerRequest: false}))
  .post('/', {
    body: t.Object({tenant: t.String()}),
    query: t.Object({search: t.String()})
  }, context => {
    expectTypeOf(context.request).toEqualTypeOf<Request>()
    expectTypeOf(context.body.tenant).toEqualTypeOf<string>()
    expectTypeOf(context.query.search).toEqualTypeOf<string>()
    expectTypeOf(context.existing).toEqualTypeOf<number>()
    expectTypeOf(context.root.scope).toEqualTypeOf<typeof root>()
    skipInferdiDispose(context)
    // @ts-expect-error Union key does not guarantee the slot
    context.first.scope.get('one')
    return context.second?.scope.get('one')
  })

declare const broad: string
declare const pattern: `di-${string}`
declare const nativePattern: `bo${string}`
declare const mixed: 'binding' | `other-${string}`
expectTypeOf<keyof InferdiElysiaContext<typeof directScope, string>>().toEqualTypeOf<never>()
expectTypeOf<keyof InferdiElysiaContext<typeof directScope, typeof pattern>>().toEqualTypeOf<never>()
// @ts-expect-error A broad key would conflict with native and derived fields
new Elysia().use(inferdiElysia({container: root, key: broad}))
// @ts-expect-error A pattern can match a field from another plugin
new Elysia().decorate('di-other', 123).use(inferdiElysia({container: root, key: pattern, scopePerRequest: false}))
// @ts-expect-error A pattern can claim the framework's body slot
new Elysia().use(inferdiElysia({container: root, key: nativePattern}))
// @ts-expect-error Every possible key must be finite
inferdiElysia({container: root, key: mixed})
// @ts-expect-error The native after-response marker is reserved
inferdiElysia({container: root, key: '_arf'})
// @ts-expect-error The native parse field is reserved in root mode as well
inferdiElysia({container: root, key: 'contentType', scopePerRequest: false})
// @ts-expect-error Elysia reserves prototype keys
inferdiElysia({container: root, key: 'constructor'})
// @ts-expect-error Elysia reserves prototype keys in root mode as well
inferdiElysia({container: root, key: 'prototype', scopePerRequest: false})

new Elysia().use(inferdiElysia({container: root, key: '', scopePerRequest: false})).get('/', ctx => {
  expectTypeOf(ctx[''].scope).toEqualTypeOf<typeof root>()
  return 'ok'
})

// @ts-expect-error Cleanup options are scoped
inferdiElysia({container: root, scopePerRequest: false, autoDispose: true})
// @ts-expect-error The scope cannot be fabricated with explicit generics
inferdiElysia<typeof root, ReturnType<() => {dispose(): void, extra: true}>>({container: root})
// @ts-expect-error A custom explicit key requires an actual key
inferdiElysia<typeof root, 'custom'>({container: root})
// @ts-expect-error Reserved framework slot
inferdiElysia({container: root, key: 'defer'})
// @ts-expect-error A union containing a reserved key is invalid
inferdiElysia({container: root, key: '' as 'di' | 'error'})
// @ts-expect-error A request alone cannot identify its invocation
skipInferdiDispose(new Request('http://localhost'))
// @ts-expect-error Removed option
inferdiElysia({container: root, setupValidatedScope() {}})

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

inferdiElysia({
  container: root,
  setupScope(_scope, ctx) {
    ctx.defer(after => {
      expectTypeOf(after.responseValue).toBeUnknown()
      expectTypeOf(after.query).toBeUnknown()
      expectTypeOf(after.params).toBeUnknown()
      expectTypeOf(after.headers).toBeUnknown()
    })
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
