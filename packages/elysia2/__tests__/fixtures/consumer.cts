import core = require('@inferdi/inferdi/development')
import adapter = require('@inferdi/elysia2')
import elysia = require('elysia')

const container = new core.Container()
  .registerValue('root', 'ok')
  .registerFactory('scoped', () => 'scope', 'scoped')
const plugin = adapter.inferdiElysia({container, scopePerRequest: false})

new elysia.Elysia().use(plugin).get('/', ({di}) => {
  const exact: typeof container = di.scope
  // @ts-expect-error Scoped services are unavailable on the root
  exact.get('scoped')
  return exact.get('root')
})
