import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const scenario = `
  const check = (await import('node:assert/strict')).default
  for (const entry of ['production', 'development']) {
    const {Container} = await load('@inferdi/inferdi/' + entry)
    let disposeCount = 0
    const root = new Container().registerFactory('service', () => ({dispose() { disposeCount++ }}), 'scoped')
    const app = new Elysia().use(inferdiElysia({container: root})).get('/', ({di}) => {
      di.scope.get('service')
      check.equal(typeof di.scope.override, entry === 'development' ? 'function' : 'undefined')
      return 'ok'
    })
    check.equal(await (await app.handle(new Request('http://localhost/'))).text(), 'ok')
    await new Promise(setImmediate)
    check.equal(disposeCount, 1)
    check.equal(root.disposed, false)
  }
`

for (const format of ['module', 'commonjs']) {
  const initialization = format === 'module'
    ? `const load = name => import(name)
       const {Elysia} = await load('elysia')
       const {registerHooks} = await load('node:module')
       const hooks = registerHooks({
         resolve(name, context, next) {
           if (name.startsWith('@inferdi/inferdi')) throw new Error('The adapter loaded core')
           return next(name, context)
         }
       })
       const {inferdiElysia} = await load('@inferdi/elysia2')
       hooks.deregister()`
    : `const load = require
       const {Elysia} = require('elysia')
       const {inferdiElysia} = require('@inferdi/elysia2')
       require('node:assert/strict').ok(!Object.keys(require.cache).some(path => path.includes('/inferdi/dist/')))`
  const outcome = spawnSync(process.execPath, [
    `--input-type=${format}`, '--eval',
    `(async () => { ${initialization}\n${scenario} })().catch(error => {
      console.error(error)
      process.exitCode = 1
    })`
  ], {cwd, stdio: 'inherit'})
  if (outcome.error) throw outcome.error
  if (outcome.status !== 0) throw new Error(`Elysia 2 request failed in ${format}`)
}
