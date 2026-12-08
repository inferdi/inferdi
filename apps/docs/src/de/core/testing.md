# Tests und Overrides

## Services direkt testen

Fachliche Services erhalten gewöhnliche Werte. Ihre Unit-Tests benötigen daher keinen Container:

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

Verwende einen Container im Integrationstest, wenn der Anwendungsgraph selbst geprüft werden soll.

## Den zusammengesetzten Graphen testen

Mit `.override()` ersetzen Tests eine vorhandene Registrierung durch einen Mock.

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

Der Ersatzwert muss für jeden möglichen Schlüssel dem registrierten Servicetyp zuweisbar sein. Benötigen die Services unterschiedliche Ersatzwerte, grenze den Schlüssel vor dem Aufruf von `.override()` ein.

```ts
const app = new Container()
  .registerFactory('port', (): number => 80)
  .registerFactory('host', (): string => 'localhost')

function replace(key: 'port' | 'host') {
  if (key === 'port') return app.override(key, 8080)
  return app.override(key, 'test')
}
```

## Typisierte Provider

`Container.Providers<C>` bildet den Typ eines fertigen Containers auf parameterlose Provider-Funktionen ab. Das hilft Test-Utilities, Mocks zu erzeugen, ohne den Produktionsgraphen aufzulösen.

```ts
type TestProviders = Container.Providers<ReturnType<typeof buildContainer>>

const providers: TestProviders = {
  logger: () => mockLogger,
  db: () => mockDb,
  users: () => mockUsers
}
```

Der Helfertyp erhält alle registrierten Servicetypen, einschließlich verwalteter Lazy-Begleiter. Reine `declareScopeInputs()`-Schlüssel sind ausgeschlossen, weil `createScope(inputs)` sie bereitstellt. Der Typ registriert keine Provider und überträgt keine Ressourcenverantwortung; der Test entscheidet über Anwendung und Freigabe.

## Zeitpunkt von Overrides

Wende Overrides vor der Auflösung des Graphen an:

```ts
const logger = c.get('logger')
c.override('logger', mockLogger) // LATE_OVERRIDE
```

Die Entwicklungslaufzeit verweigert Overrides für Dienste in Erstellung oder im Cache. Ein Override kann auch scheitern, wenn ein gecachter Consumer die Abhängigkeit gelesen hat, selbst bei transienten Abhängigkeiten. Manche abgeschlossenen Lesevorgänge hinterlassen keine Spur, die ein Override sperren könnte. Baue einen neuen Graphen oder Scope, wenn ein Test eine andere Abhängigkeit braucht.

## Ressourcenverantwortung

Override-Werte gehören dem Aufrufer. Wie `registerValue` kommen sie nicht in die Freigabewarteschlange des Containers. Das Test-Fixture muss sie selbst freigeben.

## Lokale Wirkung im Scope

Ein Override verändert nur den Container, auf dem es aufgerufen wird:

```ts
const scope = root.createScope().override('db', mockDb)
```

Root und Geschwister-Scopes bleiben unverändert. Overrides eines Elterncontainers werden über die normale Elternsuche sichtbar.


## Laufzeit auswählen

Ein Beispiel und die Schritte zur Build-Prüfung findest du unter [Entwicklung und Produktion](../guide/runtime-selection).

Wenn die Anwendung intern `new Container()` aufruft, starte Vitest mit `NODE_OPTIONS=--conditions=development`. Prüfe den Konstruktor des erzeugten Objekts, bevor du seinen Typ eingrenzt und eine Ersetzung vornimmst.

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
