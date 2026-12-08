import type {ComponentProps, Key, ReactNode} from 'react'
import {describe, expectTypeOf, it} from 'vitest'
import {Container} from '@inferdi/inferdi'
import {inferdiReact, type InferdiReactBinding} from '../src/index'
import {
  inferdiReactScope,
  type InferdiReactScopeBinding,
  type InferdiReactScopeOptions
} from '../src/scopes.ts'

const inputRoot = new Container()
  .declareScopeInputs<{requestId: string}>()
  .registerFactory('requestValue', (c) => c.get('requestId'), ['requestId'], 'scoped')
const scope = inputRoot.createScope({requestId: 'request'})
const ScopeDI = inferdiReact<typeof scope>()

describe('@inferdi/react/scopes types', () => {
  it('infers managed no-input and input scope props', () => {
    const defaultChild = inferdiReactScope(ScopeDI, {createScope: (parent) => parent.createScope()})
    type DefaultProps = ComponentProps<typeof defaultChild.ScopeProvider>
    expectTypeOf<DefaultProps['scopeKey']>().toEqualTypeOf<Key | undefined>()

    // @ts-expect-error no-input providers reject input
    const invalidDefault: DefaultProps = {input: 'value'}
    void invalidDefault

    const requestChild = inferdiReactScope(inferdiReact<typeof inputRoot>(), {
      createScope: (parent, input: {requestId: string}) => parent.createScope(input)
    })
    expectTypeOf(requestChild.useService('requestValue')).toEqualTypeOf<string>()
    type RequestProps = ComponentProps<typeof requestChild.ScopeProvider>
    expectTypeOf<RequestProps['input']>().toEqualTypeOf<{requestId: string}>()
    expectTypeOf<RequestProps['scopeKey']>().toEqualTypeOf<Key>()

    // @ts-expect-error input-bearing providers require input and scopeKey
    const missingInput: RequestProps = {}
    void missingInput
  })

  it('rejects asynchronous scope creation', () => {
    inferdiReactScope(inferdiReact<typeof inputRoot>(), {
      // @ts-expect-error managed ownership requires a synchronous scope result
      createScope: async (parent) => parent.createScope()
    })
  })

  it('requires a factory result with definite child scope state', () => {
    inferdiReactScope(ScopeDI, {
      // @ts-expect-error a root has no child-scope state
      createScope: () => inputRoot
    })
  })

  it('preserves refined scope types without carrying the parent type', () => {
    type Input = {requestId: string}
    type ScopeOptions = InferdiReactScopeOptions<typeof inputRoot, typeof scope, Input>
    type ScopeBinding = InferdiReactScopeBinding<typeof scope, Input>

    expectTypeOf<ComponentProps<ScopeBinding['ScopeProvider']>['fallback']>()
      .toEqualTypeOf<ReactNode | undefined>()
    expectTypeOf<Parameters<ScopeOptions['createScope']>[0]>().toEqualTypeOf<typeof inputRoot>()
    expectTypeOf<ReturnType<ScopeOptions['createScope']>>().toEqualTypeOf<typeof scope>()
    expectTypeOf<ScopeBinding['Provider']>().toEqualTypeOf<InferdiReactBinding<typeof scope>['Provider']>()
  })

  it('requires an explicit factory and a synchronous sink', () => {
    // @ts-expect-error the factory is required
    inferdiReactScope(ScopeDI, {})
    inferdiReactScope(ScopeDI, {
      createScope: (parent) => parent.createScope(),
      // @ts-expect-error setup belongs to the application
      setupScope: () => {}
    })
    inferdiReactScope(ScopeDI, {
      createScope: (parent) => parent.createScope(),
      // @ts-expect-error managed scopes always use the container disposer
      disposeScope: () => {}
    })
    const createScope = (parent: typeof scope) => parent.createScope()
    inferdiReactScope(ScopeDI, {
      createScope,
      // @ts-expect-error telemetry must not block cleanup
      onDisposeError: async () => {}
    })
    async function reportError(_error: unknown) {}
    inferdiReactScope(ScopeDI, {
      createScope: (parent) => parent.createScope(),
      onDisposeError(error) {
        void reportError(error)
      }
    })
  })
})
