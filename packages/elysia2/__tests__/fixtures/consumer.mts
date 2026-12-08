import {Container} from '@inferdi/inferdi/production'
import {inferdiElysia} from '@inferdi/elysia2'
import {Elysia} from 'elysia'

const container = new Container().declareScopeInputs<{tenant: string}>()
const plugin = inferdiElysia({
  container,
  key: 'binding',
  createScope: (root, {request}) => root.createScope({tenant: request.url})
})

new Elysia().use(plugin).get('/', ({binding}) => {
  const tenant: string = binding.scope.get('tenant')
  // @ts-expect-error Production scope does not expose override
  binding.scope.override('tenant', tenant)
  return tenant
})
