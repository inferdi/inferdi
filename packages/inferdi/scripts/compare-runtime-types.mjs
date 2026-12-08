import {execFile} from 'node:child_process'
import {mkdtemp, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'

const exec = promisify(execFile)
const source = fileURLToPath(new URL('../src/', import.meta.url))
const directory = await mkdtemp(resolve(tmpdir(), 'inferdi-runtime-types-'))
const reference = process.env.INFERDI_REFERENCE_ENTRY
if (reference === undefined) throw new Error('Set INFERDI_REFERENCE_ENTRY to the reference source entry')
const candidates = [
  ['reference', resolve(reference)],
  ['production', resolve(source, 'production.ts')],
  ['development', resolve(source, 'development.ts')]
]
const count = Number(process.argv[2] ?? 100)
const ts = import.meta.resolve('typescript')
const compiler = fileURLToPath(new URL('./tsc.js', ts))
const query = resolve(directory, 'query.mjs')

await writeFile(query, `
import ts from ${JSON.stringify(ts)}
import {readFileSync} from 'node:fs'
import {performance} from 'node:perf_hooks'
const file = process.argv[2]
const script = readFileSync(file, 'utf8')
const options = {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true,
  types: [], skipLibCheck: true, allowImportingTsExtensions: true
}
const host = {
  getCompilationSettings: () => options,
  getScriptFileNames: () => [file],
  getScriptVersion: () => '0',
  getScriptSnapshot(path) {
    const value = ts.sys.readFile(path)
    return value === undefined ? undefined : ts.ScriptSnapshot.fromString(value)
  },
  getCurrentDirectory: () => process.cwd(),
  getDefaultLibFileName: ts.getDefaultLibFilePath,
  fileExists: ts.sys.fileExists,
  readFile: ts.sys.readFile,
  readDirectory: ts.sys.readDirectory
}
const language = ts.createLanguageService(host)
const position = script.lastIndexOf("'')")
const start = performance.now()
const cold = language.getCompletionsAtPosition(file, position + 1, {})
const coldMs = performance.now() - start
const started = performance.now()
for (let i = 0; i < 20; i++) language.getCompletionsAtPosition(file, position + 1, {})
const warmMs = (performance.now() - started) / 20
if (!cold?.entries.some((entry) => entry.name === 'value${count}')) throw Error('missing completion')
language.dispose()
console.log(JSON.stringify({coldCompletionMs: coldMs, warmCompletionMs: warmMs}))
`)

try {
  for (const [name, entry] of candidates) {
    const lines = [
      `import {Container, type Module, type Spec} from ${JSON.stringify(entry)}`,
      "const root = new Container().declareScopeInputs<{request: string}>().registerValue('seed', 1 as number)",
      "const module: Module<{seed: Spec<number>}, {reply: Spec<number, 'scoped'>}> = c => c.registerFactory('reply', r => r.get('seed') + 1, 'scoped')",
      'const graph0 = root.use(module)'
    ]
    for (let i = 1; i <= count; i++) {
      const dep = i === 1 ? 'seed' : `value${i - 1}`
      lines.push(`const graph${i} = graph${i - 1}.registerFactory('value${i}', (r) => r.get('${dep}') + 1)`)
    }
    lines.push(
      `const scope = graph${count}.createScope({request: 'request'})`,
      `const value: number = scope.get('value${count}') + scope.get('reply')`,
      "const request: string = scope.get('request')",
      'void [value, request]',
      '// @ts-expect-error completion probe',
      "scope.get('')"
    )
    await writeFile(resolve(directory, `${name}.ts`), lines.join('\n'))
  }
  const samples = {}
  for (let round = 0; round < 6; round++) {
    const offset = round % candidates.length
    const order = [...candidates.slice(offset), ...candidates.slice(0, offset)]
    if (round >= candidates.length) order.reverse()
    for (const [name] of order) {
      const fixture = resolve(directory, `${name}.ts`)
      const {stdout} = await exec(process.execPath, [
        compiler, '--noEmit', '--strict', '--lib', 'ES2022,ESNext.Disposable',
        '--target', 'es2022', '--module', 'esnext', '--moduleResolution', 'bundler',
        '--allowImportingTsExtensions', '--skipLibCheck', '--extendedDiagnostics', fixture
      ], {cwd: directory})
      const types = Number(stdout.match(/^Instantiations:\s+([0-9]+)/m)[1])
      const checkTimeMs = Number(stdout.match(/^Check time:\s+([0-9.]+)/m)[1]) * 1000
      const completion = JSON.parse((await exec(process.execPath, [query, fixture], {cwd: directory})).stdout)
      ;(samples[name] ??= []).push({types, checkTimeMs, ...completion})
    }
  }
  console.log(JSON.stringify({registrations: count, samples}, null, 2))
} finally {
  await rm(directory, {recursive: true, force: true})
}
