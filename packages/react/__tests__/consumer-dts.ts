import type {ComponentProps} from 'react'
import {Container} from '@inferdi/inferdi'
import {
  inferdiReact,
  type InferdiReactBinding,
  type InferdiStableAsyncKey,
  type InferdiStableSyncKey
} from '@inferdi/react'
import {inferdiReactScope} from '@inferdi/react/scopes'
// @ts-expect-error use Container.Resolve for service types
import type {InferdiService} from '@inferdi/react'
// @ts-expect-error derive Provider props using ComponentProps
import type {InferdiProviderProps} from '@inferdi/react'

class Service {
  readonly ready = true
}

const container = new Container()
  .registerClass('service', Service, [])
  .registerAsyncFactory('asyncService', async () => new Service(), [])

const binding: InferdiReactBinding<typeof container> = inferdiReact<typeof container>()
const props: ComponentProps<typeof binding.Provider> = {container}
void props

type SyncKey = InferdiStableSyncKey<typeof container>
type AsyncKey = InferdiStableAsyncKey<typeof container>
type Resolved = Container.Resolve<typeof container>['service']

const syncKey: SyncKey = 'service'
const asyncKey: AsyncKey = 'asyncService'
const resolved: Resolved = container.get(syncKey)

void binding
void asyncKey
void resolved

const scopeBinding = inferdiReactScope(binding, {
  createScope: (parent) => parent.createScope(),
  onDisposeError() {}
})
const service: Service = scopeBinding.useService('service')
void service

const createScope = (parent: typeof container) => parent.createScope()
inferdiReactScope(binding, {
  createScope,
  // @ts-expect-error an async sink is incompatible with the published scope options
  onDisposeError: async () => {}
})
// @ts-expect-error the published root binding has no managed ownership API
binding.createScope()

type Removed = InferdiService | InferdiProviderProps
