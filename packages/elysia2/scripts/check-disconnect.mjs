import assert from 'node:assert/strict'
import {Elysia, sse} from 'elysia'
import {Container} from '@inferdi/inferdi/production'
import {inferdiElysia} from '@inferdi/elysia2'

const adapter = process.versions.bun ? undefined : (await import('@elysia/node')).node()

function withDeadline(promise) {
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out waiting for the request lifecycle')), 3000)
  })
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer))
}

for (const phase of ['setup', 'stream']) {
  const gate = Promise.withResolvers()
  const entered = Promise.withResolvers()
  const observed = Promise.withResolvers()
  const disposed = Promise.withResolvers()
  const controller = new AbortController()
  let disposeCount = 0
  let handlerCount = 0
  const root = new Container().registerFactory('service', () => ({
    dispose() {
      disposeCount++
      disposed.resolve()
    }
  }), 'scoped')
  const app = new Elysia(adapter ? {adapter} : undefined)
    .use(inferdiElysia({
      container: root,
      autoDispose: phase !== 'setup',
      setupScope(scope, {request}) {
        scope.get('service')
        request.signal.addEventListener('abort', () => observed.resolve(), {once: true})
        if (phase === 'setup') {
          entered.resolve()
          return gate.promise
        }
      }
    }))
    .get('/', async function* () {
      handlerCount++
      entered.resolve()
      yield sse('first')
      await gate.promise
      yield sse('second')
    })
    .listen({hostname: '127.0.0.1', port: 0})

  try {
    let port = app.server.port
    if (adapter) {
      // The Node adapter reports the configured port, so read the OS-assigned port from srvx.
      await withDeadline(app.server.raw.ready())
      port = app.server.raw.node.server.address().port
    }
    const response = fetch(`http://127.0.0.1:${port}/`, {signal: controller.signal}).catch(error => error)
    await withDeadline(entered.promise)
    if (phase === 'stream') {
      const first = await withDeadline((await withDeadline(response)).body.getReader().read())
      assert.equal(first.done, false)
    }
    controller.abort()
    await withDeadline(observed.promise)
    gate.resolve()
    await withDeadline(disposed.promise)
    assert.equal(handlerCount, phase === 'setup' ? 0 : 1)
    assert.equal(disposeCount, 1)
    assert.equal(root.disposed, false)
  } finally {
    controller.abort()
    gate.resolve()
    await app.stop()
  }
}

console.log(`Elysia disconnect checks passed on ${process.versions.bun ? `Bun ${process.versions.bun}` : process.version}`)
