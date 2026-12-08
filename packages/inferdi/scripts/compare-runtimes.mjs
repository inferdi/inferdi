import {build} from 'esbuild'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {gzipSync} from 'node:zlib'

const here = fileURLToPath(new URL('.', import.meta.url))
const reference = process.env.INFERDI_REFERENCE_ENTRY
if (reference === undefined) throw new Error('Set INFERDI_REFERENCE_ENTRY to the reference source entry')
const entries = [
  ['checked', resolve(reference)],
  ['fast', resolve(reference)],
  ['production', resolve(here, '../src/production.ts')],
  ['development', resolve(here, '../src/development.ts')],
  ...process.argv.slice(3).map((file) => [file.split('/').at(-2), resolve(file)])
]
const rounds = Number(process.argv[2] ?? 8)
const directory = mkdtempSync(resolve(tmpdir(), 'inferdi-runtime-bench-'))
const worker = resolve(directory, 'worker.mjs')

writeFileSync(worker, `
import {performance} from 'node:perf_hooks'

const [, , file, mode] = process.argv
const start = performance.now()
const {Container} = await import(file)
const results = {coldImportMs: performance.now() - start}
const make = mode === 'fast' ? () => new Container({fast: true}) : () => new Container()
const distinct = Array.from({length: 32}, (_, i) => 'key' + i)
const transient = () => 1
class Two { constructor(a, b) { this.a = a; this.b = b } }
class Eight { constructor(...args) { this.args = args } }
let sink
function flat() {
  const root = make().registerValue('value', 1)
    .registerFactory('singleton', (c) => c.get('value'))
    .registerFactory('scoped', (c) => c.get('value'), 'scoped')
    .registerFactory('transient', transient, 'transient')
    .registerClass('two', Two, ['value', 'singleton'], 'transient')
    .registerClass('eight', Eight, Array(8).fill('value'), 'transient')
  return root
}

function measure(name, count, action) {
  for (let i = 0; i < Math.min(count, 20_000); i++) sink = action()
  const start = performance.now()
  for (let i = 0; i < count; i++) sink = action()
  results[name] = 1e6 * (performance.now() - start) / count
}

measure('graphBuildNs', 50_000, flat)
measure('register32Ns', 40_000, () => {
  const root = make()
  for (const key of distinct) root.registerFactory(key, transient)
  return root
})
const root = flat()
let deep = root
for (let i = 0; i < 12; i++) deep = deep.createScope()
measure('cacheHitNs', 4_000_000, () => root.get('value'))
measure('delegatedSingletonNs', 4_000_000, () => deep.get('singleton'))
measure('flatMissNs', 2_000_000, () => root.get('transient'))
measure('nestedMissNs', 1_200_000, () => deep.get('transient'))
measure('constructorTwoNs', 1_200_000, () => root.get('two'))
measure('constructorEightNs', 300_000, () => root.get('eight'))
measure('scopeNs', 160_000, () => root.createScope())
const inputRoot = make()
const input = {request: 1, session: 2, tenant: 3}
const request = inputRoot.createScope(input)
measure('scopeWithInputsNs', 100_000, () => inputRoot.createScope(input))
measure('inheritedInputScopeNs', 100_000, () => request.createScope())
if (mode !== 'fast') {
  measure('lateLocalNs', 70_000, () => {
    const middle = root.createScope()
    const leaf = middle.createScope()
    if (leaf.has('late')) throw Error('unexpected key')
    middle.registerValue('late', 7)
    if (leaf.get('late') !== 7) throw Error('stale lookup')
    return leaf
  })
}
const asyncGraph = () => make()
  .registerAsyncFactory('one', () => 1, [])
  .registerAsyncFactory('two', () => 2, [])
  .registerAsyncFactory('all', (a, b) => a + b, ['one', 'two'])
const asyncSample = async () => {
  const c = asyncGraph()
  if (await c.getAsync('all') !== 3) throw Error('incorrect value')
  await c.dispose()
}
for (let i = 0; i < 4000; i++) await asyncSample()
const asyncStart = performance.now()
for (let i = 0; i < 35000; i++) await asyncSample()
results.asyncGraphAndTeardownNs = 1e6 * (performance.now() - asyncStart) / 35000
const owned = {dispose() {}}
measure('syncTeardownNs', 100_000, () => {
  const c = make().registerFactory('owned', () => owned)
  c.get('owned')
  c[Symbol.dispose]()
})
sink = undefined
global.gc()
const before = process.memoryUsage().heapUsed
const retained = Array.from({length: 35_000}, () => root.createScope())
results.scopeAllocatedApproxBytes = (process.memoryUsage().heapUsed - before) / retained.length
global.gc()
results.scopeRetainedBytes = (process.memoryUsage().heapUsed - before) / retained.length
if (retained.length !== 35_000) throw Error('invalid fixture')
const scopeFootprint = process.memoryUsage().heapUsed
const graphs = Array.from({length: 20_000}, flat)
global.gc()
results.flatGraphRetainedBytes = (process.memoryUsage().heapUsed - scopeFootprint) / graphs.length
if (graphs.length !== 20_000 || retained.length !== 35_000) throw Error('invalid fixture')
console.log(JSON.stringify(results))
`)

try {
  const bundles = {}
  for (const [mode, input] of entries) {
    const result = await build({
      entryPoints: [input], bundle: true, minify: true, format: 'esm',
      platform: 'node', target: 'node16', legalComments: 'none', write: false
    })
    const {contents} = result.outputFiles[0]
    bundles[mode] = {minified: contents.length, gzip: gzipSync(contents, {level: 9}).length}
    writeFileSync(resolve(directory, `${mode}.mjs`), contents)
  }
  const samples = Object.fromEntries(entries.map(([mode]) => [mode, []]))
  for (let i = 0; i < rounds; i++) {
    const offset = i % entries.length
    const rotated = [...entries.slice(offset), ...entries.slice(0, offset)]
    if (Math.floor(i / entries.length) % 2 !== 0) rotated.reverse()
    for (const [mode] of rotated) {
      const result = spawnSync(process.execPath, ['--expose-gc', worker, resolve(directory, `${mode}.mjs`), mode], {encoding: 'utf8'})
      if (result.status !== 0 || !result.stdout) {
        throw new Error(JSON.stringify({mode, status: result.status, stderr: result.stderr, signal: result.signal, error: result.error}))
      }
      samples[mode].push(JSON.parse(result.stdout))
    }
  }
  const summary = Object.fromEntries(Object.entries(samples).map(([mode, rows]) => [mode,
    Object.fromEntries(Object.keys(rows[0]).map((key) => {
      const values = rows.map((row) => row[key]).sort((a, b) => a - b)
      const middle = Math.floor(values.length / 2)
      const median = values.length % 2 !== 0 ? values[middle] : (values[middle - 1] + values[middle]) / 2
      return [key, {min: values[0], median, max: values.at(-1)}]
    }))
  ]))
  console.log(JSON.stringify({node: process.version, rounds, bundles, summary, samples}, null, 2))
} finally {
  rmSync(directory, {recursive: true, force: true})
}
