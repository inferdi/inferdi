import assert from 'node:assert/strict'
import {Elysia, inAotBuild} from 'elysia'
import {Container as Production} from '@inferdi/inferdi/production'
import {Container as Development} from '@inferdi/inferdi/development'
import {inferdiElysia} from '@inferdi/elysia2'

let disposed = 0
const value = () => ({
  message: 'scope',
  dispose() { disposed++ }
})
const root = process.env.INFERDI_ELYSIA2_TEST_RUNTIME === 'development'
  ? new Development().registerFactory('value', value, 'scoped')
  : new Production().registerFactory('value', value, 'scoped')

export const app = new Elysia().use(inferdiElysia({container: root, key: 'binding'}))
  .post('/', ({binding}) => binding.scope.get('value').message)
  .get('/stream', async function* ({binding}) {
    yield binding.scope.get('value').message
    yield 'done'
  })
  .compile()

if (!inAotBuild()) {
  const input = new Request('http://localhost/', {
    method: 'POST', headers: {'content-type': 'application/json'}, body: '{broken'
  })
  const response = await app.handle(input)
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'scope')
  assert.equal(input.bodyUsed, false)
  const stream = await app.handle(new Request('http://localhost/stream'))
  assert.match(await stream.text(), /done/)
  await new Promise(setImmediate)
  assert.equal(disposed, 2)
}
