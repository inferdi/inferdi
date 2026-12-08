# Pruebas y overrides

## Prueba el servicio directamente

Los servicios de negocio reciben valores normales, así que sus pruebas unitarias no necesitan un contenedor:

```ts
type Logger = { info(message: string): void }
type Database = { findUser(id: string): { id: string } | undefined }

class UserRepo {
  constructor(readonly logger: Logger, readonly db: Database) {}

  find(id: string) {
    this.logger.info(`find ${id}`)
    return this.db.findUser(id)
  }
}

const messages: string[] = []
const repo = new UserRepo(
  { info: (message) => messages.push(message) },
  { findUser: (id) => ({ id }) }
)

expect(repo.find('42')).toEqual({ id: '42' })
expect(messages).toEqual(['find 42'])
```

Usa el contenedor en una prueba de integración cuando quieras comprobar el grafo de la aplicación.

## Prueba el grafo ensamblado

Usa `.override()` cuando las pruebas necesitan reemplazar un registro existente por un mock.

```ts
import { Container } from '@inferdi/inferdi/testing'

function buildContainer() {
  return new Container()
    .registerClass('logger', ConsoleLogger, [])
    .registerClass('db', PgDb, [])
    .registerClass('users', UserRepo, ['logger', 'db'])
}

const c = buildContainer()
  .override('logger', mockLogger)
  .override('db', mockDb)
```

El valor de reemplazo debe ser asignable al tipo de servicio registrado para cada clave posible. Si los servicios necesitan valores distintos, estrecha el tipo de la clave antes de llamar a `.override()`.

```ts
const app = new Container()
  .registerFactory('port', (): number => 80)
  .registerFactory('host', (): string => 'localhost')

function replace(key: 'port' | 'host') {
  if (key === 'port') return app.override(key, 8080)
  return app.override(key, 'test')
}
```

## Providers tipados

`Container.Providers<C>` convierte el tipo de un contenedor construido en un conjunto de funciones provider. Resulta útil para crear mocks sin resolver el grafo de producción.

```ts
type TestProviders = Container.Providers<ReturnType<typeof buildContainer>>

const providers: TestProviders = {
  logger: () => mockLogger,
  db: () => mockDb,
  users: () => mockUsers
}
```

El tipo conserva cada servicio registrado, incluidos los companions lazy gestionados. Las claves declaradas solo mediante `declareScopeInputs()` se excluyen porque `createScope(inputs)` las proporciona. InferDI no registra ni toma posesión de estos providers; la prueba sigue siendo responsable de ellos.

## Momento del override

Aplica los overrides antes de resolver el grafo de dependencias:

```ts
const logger = c.get('logger')
c.override('logger', mockLogger) // LATE_OVERRIDE
```

Desarrollo rechaza reemplazos de servicios activos o en caché. También puede rechazar un reemplazo si un consumidor en caché ya leyó la dependencia, aunque sea transient. Algunas lecturas finalizadas no dejan rastro que permita bloquear un reemplazo. Crea un grafo o scope nuevo cuando una prueba necesite otra dependencia.

## Propiedad

Los valores de override son de propiedad externa. Al igual que `registerValue`, un override no se añade a la cola de liberación del contenedor. El fixture de prueba es dueño de su limpieza.

## Localidad del scope

Un override muta solo el contenedor sobre el que se invoca:

```ts
const scope = root.createScope().override('db', mockDb)
```

La raíz y los scopes hermanos no se ven afectados. Los overrides a nivel del padre son visibles a través de la búsqueda habitual en el padre.

## Selección del runtime

Consulta [Desarrollo y producción](../guide/runtime-selection) para ver un ejemplo y comprobar la compilación.

Si la aplicación llama internamente a `new Container()`, ejecuta Vitest con `NODE_OPTIONS=--conditions=development`. Comprueba el constructor del objeto antes de estrechar su tipo y aplicar la sustitución.

```ts
import { Container, type ModuleContainer, type Spec } from '@inferdi/inferdi'
import { Container as Testing } from '@inferdi/inferdi/testing'

type Config = { port: Spec<number> }
type Address = { address: Spec<string> }

const services = (c: ModuleContainer<Config>) =>
  c.registerFactory('address', (r) => `:${r.get('port')}`)

const fixture = new Testing()
  .registerFactory('port', () => 80)
  .use(services)
  .override('port', 81)
fixture.get('address') // ':81'

function buildApp() {
  return new Container().registerFactory('port', () => 80).use(services)
}

const app = buildApp()
if (app.constructor !== Testing) throw new Error('Run with --conditions=development')
const appFixture = app as Testing<Config & Address>
appFixture.override('port', 82)
appFixture.get('address') // ':82'
```
