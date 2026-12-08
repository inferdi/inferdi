import {Container, type AsyncSpec, type ModuleContainer, type Spec} from '@inferdi/inferdi'
import {Container as Testing} from '@inferdi/inferdi/testing'

type Both = { x: Spec<number> | AsyncSpec<number> }
type Output = { y: Spec<number> }

const mixed = new Container().use(c =>
  Date.now() < 0
    ? c.registerFactory('x', () => 1)
    : c.registerAsyncFactory('x', async () => 2, [])
)

const syncModule = (c: ModuleContainer<{ x: Spec<number> }>) =>
  c.registerFactory('y', r => r.get('x') + 1)

// @ts-expect-error — the explicit graph still requires the callback to accept both variants
const n: number = mixed.use<Both, Output>(syncModule).get('y')

const valid: number = mixed.use<Both, Output>(c => {
  const x: Promise<number> = c.getAsync('x')
  void x
  return c.registerFactory('y', () => 1)
}).get('y')

function readNumber(c: Container<{ x: Spec<number> }>): number {
  return c.get('x')
}

// @ts-expect-error — a mixed container cannot satisfy a synchronous parameter
readNumber(mixed)
const sync: number = readNumber(new Container().registerFactory('x', () => 1))

// @ts-expect-error — hand-written entries must also declare their mode
type Ambiguous = Container<{x: {type: number; lifetime: 'singleton'}}>

function resolveWidened(c: Container<{ x: {type: number; lifetime: 'singleton'; async: boolean} }>) {
  // @ts-expect-error — boolean still allows an asynchronous registration
  c.get('x')
  const x: Promise<number> = c.getAsync('x')
  return x
}

void n
void valid
void sync
void resolveWidened

const requestGraph = new Container()
  .registerValue('config', {port: 80})
  .registerFactory('request', r => r.get('config'), 'scoped')
  .registerAsyncFactory('port', config => config.port, ['request'], 'transient')

// @ts-expect-error — the transitive scoped dependency needs a child scope
requestGraph.getAsync('port')
const port: Promise<80> = requestGraph.createScope().getAsync('port')
void port
