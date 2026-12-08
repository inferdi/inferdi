import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'
import {build} from 'esbuild'

const packageDirectory = fileURLToPath(new URL('..', import.meta.url))
for (const entry of ['index', 'scopes']) {
  const esm = await readFile(new URL(`../dist/${entry}.js`, import.meta.url), 'utf8')
  const cjs = await readFile(new URL(`../dist/${entry}.cjs`, import.meta.url), 'utf8')

  for (const output of [esm, cjs]) {
    assert.match(output, /^(?:['"]use strict['"];\n)?['"]use client['"]/)
    assert.doesNotMatch(output, /@inferdi\/inferdi|react-dom/)
  }

  assert.match(esm, /from\s+["']react["']/)
  assert.match(cjs, /require\(["']react["']\)/)
  if (entry === 'scopes') {
    assert.match(esm, /from\s+["']@inferdi\/react["']/)
    assert.match(cjs, /require\(["']@inferdi\/react["']\)/)
  }
}

for (const [entry, names] of Object.entries({
  index: ['InferdiReactBinding', 'InferdiStableAsyncKey', 'InferdiStableSyncKey', 'inferdiReact'],
  scopes: ['InferdiReactScopeBinding', 'InferdiReactScopeOptions', 'inferdiReactScope']
})) {
  for (const extension of ['ts', 'cts']) {
    const declaration = await readFile(
      new URL(`../dist/${entry}.d.${extension}`, import.meta.url), 'utf8'
    )
    const exports = declaration.match(/^export \{ ([^}]+) \};$/m)?.[1]
    assert.deepEqual(exports?.split(', ').map((name) => name.replace(/^type /, '')).sort(), names)
  }
}

const jsr = JSON.parse(await readFile(new URL('../jsr.json', import.meta.url), 'utf8'))
assert.deepEqual(jsr.exports, {'.': './src/index.ts', './scopes': './src/scopes.ts'})

const external = ['react', '@inferdi/inferdi']
const bundle = (contents) => build({
  stdin: {contents, resolveDir: packageDirectory},
  bundle: true,
  write: false,
  minify: true,
  metafile: true,
  format: 'esm',
  logLevel: 'silent',
  external
})

const unused = await bundle("import '@inferdi/react'; import '@inferdi/react/scopes'")
assert.equal(unused.outputFiles[0].text.trim(), '')

const rootImport = "import {inferdiReact} from '@inferdi/react'"
const scopesImport = "import {inferdiReactScope} from '@inferdi/react/scopes'"
const fixtures = {
  root: `${rootImport}; export const Provider = inferdiReact().Provider`,
  scopes: `${scopesImport}; export const makeScope = (binding, createScope) =>
    inferdiReactScope(binding, {createScope}).ScopeProvider`,
  combined: `${rootImport}; ${scopesImport};
    const binding = inferdiReact()
    export const Provider = binding.Provider
    export const ScopeProvider = inferdiReactScope(binding, {
      createScope: (parent) => parent.createScope()
    }).ScopeProvider`
}

for (const [name, source] of Object.entries(fixtures)) {
  const result = await bundle(source)
  const [output] = result.outputFiles
  const [metadata] = Object.values(result.metafile.outputs)
  const inputs = Object.keys(metadata.inputs)
  assert.equal(inputs.filter((input) => input.endsWith('dist/index.js')).length, 1)
  assert.equal([...output.text.matchAll(/no matching Provider/g)].length, 1)
  if (name === 'root') {
    assert.equal(inputs.some((input) => input.endsWith('dist/scopes.js')), false)
    assert.doesNotMatch(output.text, /useEffect|scopeKey|createScope|AggregateError/)
  } else {
    assert.equal(inputs.filter((input) => input.endsWith('dist/scopes.js')).length, 1)
  }
  console.log(`React ${name}: ${output.contents.length} B minified, ${gzipSync(output.contents).length} B gzip`)
}
