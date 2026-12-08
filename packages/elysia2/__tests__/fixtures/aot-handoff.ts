import assert from 'node:assert/strict'
import {Elysia, inAotBuild} from 'elysia'
import {Container as Production} from '@inferdi/inferdi/production'
import {Container as Development} from '@inferdi/inferdi/development'
import {inferdiElysia} from '@inferdi/elysia2'

const setupEntered = Promise.withResolvers<void>()
const setupGate = Promise.withResolvers<void>()
let disposed = 0
const value = () => ({
  dispose() { disposed++ }
})
const root = process.env.INFERDI_ELYSIA2_TEST_RUNTIME === 'development'
  ? new Development().registerFactory('value', value, 'scoped')
  : new Production().registerFactory('value', value, 'scoped')

export const app = new Elysia().use(inferdiElysia({
  container: root,
  autoDispose: false,
  setupScope(scope) {
    scope.get('value')
    setupEntered.resolve()
    return setupGate.promise
  }
})).get('/', () => 'unexpected').compile()

if (!inAotBuild()) {
  const controller = new AbortController()
  const pending = app.handle(new Request('http://localhost/', {signal: controller.signal}))
  await setupEntered.promise
  setupGate.resolve()
  queueMicrotask(() => controller.abort())
  assert.equal(await (await pending).text(), '')
  await new Promise(setImmediate)
  assert.equal(disposed, 1)
}
