import {describe, expectTypeOf, it} from 'vitest'
import {
  Container,
  type AsyncSpec,
  type Spec
} from '@inferdi/inferdi'
import {
  inferdiReact,
  type InferdiReactBinding,
  type InferdiStableAsyncKey,
  type InferdiStableSyncKey
} from '../src/index'

class SyncService {
  readonly kind = 'sync'
}

class AsyncService {
  readonly kind = 'async'
}

const inputRoot = new Container()
  .declareScopeInputs<{requestId: string}>()
  .registerClass('singleton', SyncService, [])
  .registerClass('scoped', SyncService, [], 'scoped')
  .registerClass('transient', SyncService, [], 'transient')
  .registerAsyncFactory('asyncSingleton', async () => new AsyncService(), [])
  .registerAsyncFactory('asyncScoped', async () => new AsyncService(), [], 'scoped')
  .registerAsyncFactory('asyncTransient', async () => new AsyncService(), [], 'transient')
  .registerFactory('requestValue', (c) => c.get('requestId'), ['requestId'], 'scoped')

const scope = inputRoot.createScope({requestId: 'request'})
const ScopeDI = inferdiReact<typeof scope>()
declare const broadKey: string
declare const unionKey: 'left' | 'right'

type MixedGraph = {
  mixed: Spec<SyncService, 'scoped'> | AsyncSpec<AsyncService, 'scoped'>
  maybeTransient: Spec<SyncService, 'scoped'> | AsyncSpec<AsyncService, 'transient'>
}
declare const mixed: Container.Scope<MixedGraph>
const MixedDI = inferdiReact<typeof mixed>()

describe('@inferdi/react types', () => {
  it('preserves the exact container graph and service values', () => {
    expectTypeOf(ScopeDI.useContainer()).toEqualTypeOf<typeof scope>()
    expectTypeOf(ScopeDI.useService('singleton')).toEqualTypeOf<SyncService>()
    expectTypeOf<Container.Resolve<typeof scope>['singleton']>().toEqualTypeOf<SyncService>()
    expectTypeOf(ScopeDI).toMatchTypeOf<InferdiReactBinding<typeof scope>>()
  })

  it('filters stable synchronous keys', () => {
    type Keys = InferdiStableSyncKey<typeof scope>
    expectTypeOf<Keys>().toEqualTypeOf<'singleton' | 'scoped' | 'requestId' | 'requestValue'>()

    ScopeDI.useService('singleton')
    ScopeDI.useService('scoped')
    ScopeDI.useService('requestValue')

    // @ts-expect-error declarative async services require an async hook
    ScopeDI.useService('asyncSingleton')
    // @ts-expect-error transient services are unsafe during render
    ScopeDI.useService('transient')
    // @ts-expect-error mixed keys are not definitely synchronous
    MixedDI.useService('mixed')
  })

  it('filters stable asynchronous keys', () => {
    type Keys = InferdiStableAsyncKey<typeof scope>
    expectTypeOf<Keys>().toEqualTypeOf<'asyncSingleton' | 'asyncScoped'>()

    ScopeDI.useAsyncService('asyncSingleton')
    ScopeDI.useAsyncService('asyncScoped')
    expectTypeOf(MixedDI.useAsyncService('mixed')).toEqualTypeOf<SyncService | AsyncService>()

    // @ts-expect-error definitely synchronous services use useService
    ScopeDI.useAsyncService('singleton')
    // @ts-expect-error async transient services are unsafe during render
    ScopeDI.useAsyncService('asyncTransient')
    // @ts-expect-error a possibly transient union is rejected as a whole
    MixedDI.useAsyncService('maybeTransient')
  })

  it('requires a definite scope even when a mixed key is stable', () => {
    const UncertainDI = inferdiReact<Container<MixedGraph>>()
    // @ts-expect-error a possibly root container cannot resolve a scoped service
    UncertainDI.useAsyncService('mixed')

    const root = new Container().registerClass('scoped', SyncService, [], 'scoped')
    const child = root.createScope()
    const ChildDI = inferdiReact<typeof child>()
    ChildDI.Provider({container: child})
    // @ts-expect-error identical graph keys do not make a root usable as a scope
    ChildDI.Provider({container: root})
    // @ts-expect-error root bindings also retain their exact scope state
    inferdiReact<typeof root>().Provider({container: child})
  })

  it('keeps async tuple positions exact and readonly', () => {
    const values = ScopeDI.useAsyncServices('asyncSingleton', 'asyncScoped')
    expectTypeOf(values).toEqualTypeOf<readonly [AsyncService, AsyncService]>()

    // @ts-expect-error the returned tuple is readonly
    values[0] = new AsyncService()
  })

  it('keeps unready scope-input dependencies out of hooks', () => {
    const RootDI = inferdiReact<typeof inputRoot>()

    // @ts-expect-error requestValue is blocked until requestId is supplied
    RootDI.useService('requestValue')
    RootDI.Provider({container: inputRoot})
    // @ts-expect-error the root binding has a different readiness type-state
    RootDI.Provider({container: scope})
  })

  it('reads exact keys and excludes possible registrations inherited from core', () => {
    const token = Symbol('service')
    const symbolContainer = new Container().registerClass(token, SyncService, [])
    const SymbolDI = inferdiReact<typeof symbolContainer>()
    expectTypeOf(SymbolDI.useService(token)).toEqualTypeOf<SyncService>()

    const broadContainer = new Container().registerClass(broadKey, SyncService, [])
    // @ts-expect-error — a broad key registers only one of its possible values
    inferdiReact<typeof broadContainer>().useService(broadKey)

    const unionContainer = new Container().registerClass(unionKey, SyncService, [])
      .registerClass('stable', SyncService, [])
    const UnionDI = inferdiReact<typeof unionContainer>()
    expectTypeOf(UnionDI.useService('stable')).toEqualTypeOf<SyncService>()
    // @ts-expect-error — neither member of the union is guaranteed
    UnionDI.useService(unionKey)
  })

  it('keeps scope ownership out of the root binding', () => {
    // @ts-expect-error managed ownership is accessed through /scopes
    ScopeDI.createScope()
  })
})
