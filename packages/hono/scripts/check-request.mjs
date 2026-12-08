import assert from 'node:assert/strict'
import {createRequire} from 'node:module'

const require = createRequire(import.meta.url)
const [fetchHost, honoPeer] = process.argv.slice(2)

// The Node 16 CI host provides Fetch. The adapter has no runtime polyfill.
if (fetchHost !== undefined) {
  const {Request, Response, Headers} = require(fetchHost)
  Object.assign(globalThis, {Request, Response, Headers})
}

const {Hono} = honoPeer === undefined ? await import('hono') : require(honoPeer)

for (const {inferdiHono} of [
  await import('@inferdi/hono'),
  require('@inferdi/hono')
]) {
  for (const {Container} of [
    await import('@inferdi/inferdi/production'),
    await import('@inferdi/inferdi/development')
  ]) {
    const root = new Container().registerValue('message', 'ok')
    let scope
    const app = new Hono()
      .use(inferdiHono({
        container: root,
        createScope(container) {
          scope = container.createScope()
          return scope
        }
      }))
      .get('/', (ctx) => ctx.text(ctx.var.di.get('message')))

    const result = await app.request('/')
    assert.equal(result.status, 200)
    assert.equal(await result.text(), 'ok')
    assert.equal(scope?.disposed, true)
    assert.equal(root.disposed, false)
  }
}
