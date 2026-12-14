// Run in a separate Node process after building the adapter. A pending
// top-level await exits with code 13 once the loopback connection is gone.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {get} from 'node:http'
import Fastify from 'fastify'
import {inferdiFastify} from '@inferdi/fastify'

const outcome = process.argv[2]
assert.ok(outcome === 'resolve' || outcome === 'reject')
const app = Fastify()
const events = []
let resume
const gate = new Promise(resolve => { resume = resolve })

app.addHook('onResponse', async request => {
  events.push('hook')
  await gate
  assert.ok(request.di)
  events.push(outcome)
  if (outcome === 'reject') throw new Error('interrupted onResponse')
})

await app.register(inferdiFastify, {
  container: {
    createScope() {
      return {dispose() { events.push('scope') }}
    },
    dispose() { events.push('root') }
  },
  disposeRootOnClose: true
})

// Fastify invokes close hooks in reverse registration order.
app.addHook('onClose', async () => {
  events.push('onClose')
  resume()
})
app.get('/', async () => 'ok')
await app.listen({host: '127.0.0.1', port: 0})
const [response] = await once(get({
  host: '127.0.0.1',
  port: app.server.address().port,
  agent: false
}), 'response')
await once(response.resume(), 'end')

process.once('beforeExit', () => console.log(app.version, process.version, events))
await app.close()
events.push('closed')
assert.deepEqual(events, ['hook', 'onClose', 'resolve', 'scope', 'root', 'closed'])
