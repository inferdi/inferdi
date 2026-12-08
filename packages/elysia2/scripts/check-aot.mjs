import {mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {aot} from 'elysia/plugin/aot/bun'

const script = fileURLToPath(import.meta.url)

async function run(command, description) {
  const child = Bun.spawn(command, {stdout: 'inherit', stderr: 'inherit'})
  if (await child.exited !== 0) throw new Error(description + ' failed')
}

const [, , runtime, path] = process.argv
if (runtime && path) {
  const fixture = path === 'handoff' ? 'aot-handoff' : 'aot-app'
  const entry = fileURLToPath(new URL(`../__tests__/fixtures/${fixture}.ts`, import.meta.url))
  const define = {'process.env.INFERDI_ELYSIA2_TEST_RUNTIME': JSON.stringify(runtime)}
  const outdir = await mkdtemp(join(tmpdir(), 'inferdi-elysia2-aot-'))
  try {
    const build = await Bun.build({
      entrypoints: [entry],
      outdir,
      target: 'bun',
      define,
      plugins: [aot(entry, {target: 'bun', strip: true, define})]
    })
    if (!build.success) throw new AggregateError(build.logs, 'Elysia AOT build failed')
    await run([process.execPath, join(outdir, fixture + '.js')], 'Elysia AOT request check')
  } finally {
    await rm(outdir, {recursive: true, force: true})
  }
} else {
  for (const runtime of ['production', 'development']) {
    for (const path of ['stream', 'handoff']) {
      // The AOT capture worker caches the imported entry within a build process.
      await run([process.execPath, script, runtime, path], `AOT ${runtime} ${path}`)
    }
  }
  console.log('Elysia AOT checks passed with JIT stripped')
}
