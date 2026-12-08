import assert from 'node:assert/strict'
import {Session} from 'node:inspector/promises'
import {Elysia} from 'elysia'
import {Container} from '@inferdi/inferdi/production'
import {inferdiElysia} from '@inferdi/elysia2'

const mode = process.argv[2]
const runs = Number(process.argv[3] ?? 60_000)
if (!['bare', 'native', 'native-slot', 'adapter', 'custom-sync', 'root-only'].includes(mode)) throw new Error('Unknown workload')

let disposed = 0
const root = new Container().registerValue('value', 'ok').registerFactory('owned', () => ({
  dispose() { disposed++ }
}), 'scoped')
const app = new Elysia()
const request = new Request('http://localhost/')
const retained = []
let retain = false

function useScope(scope, set) {
  if (retain) retained.push(set)
  scope.get('owned')
  return scope.get('value')
}

if (mode === 'bare') {
  app.get('/', ({set}) => {
    if (retain) retained.push(set)
    return 'ok'
  })
} else if (mode === 'root-only') {
  app.use(inferdiElysia({container: root, scopePerRequest: false}))
  app.get('/', ({di, set}) => {
    if (retain) retained.push(set)
    return di.scope.get('value')
  })
} else if (mode === 'native') {
  // Fixed-key manual exposure and native scheduling provide the same core work.
  app.derive(context => {
    const scope = root.createScope()
    context.di = scope
    context.defer(() => scope.dispose())
    return {}
  }).get('/', ({di, set}) => useScope(di, set))
} else if (mode === 'native-slot') {
  class Slot {
    constructor(scope) { this.scope = scope }
  }
  app.derive(context => {
    const scope = root.createScope()
    context.di = new Slot(scope)
    context.defer(() => scope.dispose())
    return {}
  }).get('/', ({di, set}) => useScope(di.scope, set))
} else {
  const options = mode === 'custom-sync'
    ? {container: root, setupScope() {}, disposeScope: scope => scope.dispose()}
    : {container: root}
  app.use(inferdiElysia(options)).get('/', ({di, set}) => useScope(di.scope, set))
}
app.compile()

async function execute(count) {
  for (let i = 0; i < count; i++) await app.handle(request)
  await new Promise(setImmediate)
}

await execute(20_000)
const start = performance.now()
await execute(runs)
const microseconds = (performance.now() - start) * 1000 / runs
const managed = mode !== 'bare' && mode !== 'root-only'
assert.equal(disposed, managed ? 20_000 + runs : 0)

const session = new Session()
session.connect()
await session.post('HeapProfiler.startSampling', {
  samplingInterval: 1024,
  includeObjectsCollectedByMajorGC: true,
  includeObjectsCollectedByMinorGC: true
})
await execute(runs)
const {profile} = await session.post('HeapProfiler.stopSampling')
const sampledBytes = profile.samples.reduce((sum, sample) => sum + sample.size, 0)
session.disconnect()

const count = 10_000
global.gc()
retain = true
const baseline = process.memoryUsage().heapUsed
await execute(count)
global.gc()
const retainedBytes = (process.memoryUsage().heapUsed - baseline) / count
assert.equal(retained.length, count)
assert.equal(disposed, managed ? 20_000 + 2 * runs + count : 0)

console.log(JSON.stringify({mode, microseconds, sampledBytesPerRequest: sampledBytes / runs, retainedBytes}))
