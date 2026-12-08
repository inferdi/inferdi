import {build} from 'esbuild'
import {execFileSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const directory = mkdtempSync(join(tmpdir(), 'inferdi-package-'))
const fixture = join(directory, 'probe.mjs')
const assertPackage = (conditions, expected) => {
  execFileSync(process.execPath, [...conditions, fixture, expected], {
    stdio: 'inherit',
    env: {...process.env, NODE_OPTIONS: ''}
  })
}

try {
  const output = execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', directory], {
    encoding: 'utf8',
    env: {...process.env, npm_config_cache: join(tmpdir(), 'inferdi-runtime-npm-cache')}
  })
  const [{filename, files}] = JSON.parse(output)
  if (files.some((entry) => entry.path.startsWith('src/') || entry.path.startsWith('__tests__/'))) {
    throw new Error('The npm artifact includes source or test fixtures')
  }

  const packageDir = join(directory, 'node_modules/@inferdi/inferdi')
  mkdirSync(packageDir, {recursive: true})
  execFileSync('tar', ['-xzf', join(directory, filename), '--strip-components=1', '-C', packageDir])
  writeFileSync(fixture, `
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {Container as Root} from '@inferdi/inferdi'
import {Container as Production} from '@inferdi/inferdi/production'
import {Container as Development} from '@inferdi/inferdi/development'
import {Container as Testing} from '@inferdi/inferdi/testing'
const expectDevelopment = process.argv[2] === 'development'
const require = createRequire(import.meta.url)
for (const [root, production, development, testing] of [
  [Root, Production, Development, Testing],
  ['', '/production', '/development', '/testing'].map((entry) => require('@inferdi/inferdi' + entry).Container)
]) {
  assert.equal(root, expectDevelopment ? development : production)
  assert.equal(development, testing)
  assert.equal('override' in new production(), false)
  assert.equal(typeof Symbol.dispose, 'symbol')
  assert.equal(typeof Symbol.asyncDispose, 'symbol')

  const appModule = (view) => view.registerFactory('address', (r) => ':' + r.get('port'))
  const buildApplication = () => new root().registerFactory('port', () => 80).use(appModule)
  const app = buildApplication()
  if (expectDevelopment) {
    assert.equal(app.constructor, testing)
    app.override('port', 81)
  }
  assert.equal(app.get('address'), expectDevelopment ? ':81' : ':80')

  const testApp = new testing().registerFactory('port', () => 80).use(appModule)
  testApp.override('port', 82)
  assert.equal(testApp.get('address'), ':82')
  await app[Symbol.asyncDispose]()
  await testApp[Symbol.asyncDispose]()
}
`)
  assertPackage([], 'production')
  assertPackage(['--conditions=development'], 'development')

  const result = await build({
    absWorkingDir: directory,
    stdin: {contents: "export {Container} from '@inferdi/inferdi'", resolveDir: directory},
    format: 'esm',
    target: 'node16',
    platform: 'browser',
    bundle: true,
    minify: true,
    metafile: true,
    write: false
  })
  const paths = Object.keys(result.metafile.inputs)
  if (!paths.some((path) => path.endsWith('/dist/production.js')) ||
      paths.some((path) => path.endsWith('/dist/development.js'))) {
    throw new Error('The production bundle selected the wrong runtime')
  }
  const diagnostics = [
    /Circular dependency detected/,
    /cannot depend on/,
    /override\(/,
    /descendant registration or scope input/,
    /must be an own enumerable property/,
    /Invalid dependency key at position/,
    /Module must return the same container/,
    /Cannot register on a disposed container/,
    /Sync \[Symbol.dispose\] called/
  ]
  if (diagnostics.some((pattern) => pattern.test(result.outputFiles[0].text))) {
    throw new Error('Development diagnostics are present in the production artifact')
  }
} finally {
  rmSync(directory, {recursive: true, force: true})
}
