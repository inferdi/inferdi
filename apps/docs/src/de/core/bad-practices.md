# Typische Fehler

Verwende den Container, den jede Registrierung und jeder Aufruf von `.use()` zurückgibt. Eine ältere Referenz zeigt auf dasselbe Laufzeitobjekt, trägt aber weiterhin den alten Graphtyp. Führe den Graphaufbau und die Freigabe mit `@inferdi/inferdi/development` aus, um Fehler zu erkennen, die der Container beobachten kann.

## Eine alte Builder-Referenz wiederverwenden {#stale-builder-references}

Jede Registrierung aktualisiert das Objekt und gibt es mit einem genaueren Graphtyp zurück. `base` trägt hier noch den Typ eines leeren Graphen, daher kompiliert die doppelte Registrierung. Die Entwicklungslaufzeit wirft `KEY_COLLISION`, bevor sie den Eintrag ändert.

```ts
import { Container } from '@inferdi/inferdi/development'

const base = new Container()
const app = base.registerValue('port', 8080)
base.registerValue('port', 8081) // [!code error]
```

## Warum der Compiler das erlaubt

TypeScript prüft doppelte Schlüssel anhand des Graphtyps der Referenz, auf der die Methode aufgerufen wird. Derselbe Aufruf auf `app` wäre ein Typfehler, da der Typ `port` bereits enthält. Wenn sich ein veränderliches Objekt ändert, aktualisiert TypeScript die Graphtypen anderer Referenzen nicht. Die Produktionslaufzeit setzt einen gültigen Graphen voraus. Das Ergebnis doppelter Registrierungen ist dort nicht spezifiziert.

## Die zuletzt zurückgegebene Referenz behalten

```ts twoslash
import { Container } from '@inferdi/inferdi'

const app = new Container()
  .registerValue('port', 8080)
  .registerFactory('serverUrl', (c) => `http://localhost:${c.get('port')}`, ['port'])

app.get('serverUrl')
```

Verwende das Ergebnis jeder Registrierung und jedes Aufrufs von `.use()`. Registriere in einem Modul über den übergebenen `ModuleContainer` und gib das Ergebnis der letzten Registrierung zurück. Alle Zweige müssen dieselben Ausgabeschlüssel hinzufügen. Siehe [Module](./modules).

Bestehende Kind-Scopes sehen zur Laufzeit freie Schlüssel, die ein Vorfahre später registriert. Ihre Typen beschreiben weiterhin den Graphen zum Zeitpunkt der Erstellung, und `.has()` gibt lediglich einen booleschen Registrierungsstatus zurück. Wenn Code typisierten Zugriff auf den neuen Schlüssel braucht, erstelle einen Scope aus der präziseren Elternreferenz.

## `register*` nicht zum Ersetzen verwenden

Wähle Implementierungen beim Graphaufbau und registriere jeden Schlüssel pro Zweig einmal. Die Entwicklungslaufzeit meldet Kollisionen bei Primärschlüsseln, Lazy-Schlüsseln und bereitgestellten Scope-Eingaben. Das gilt auch für eine späte Registrierung bei einem Vorfahren, deren Schlüssel in einem offenen Nachfahren bereits belegt ist.

Importiere für Test-Fixtures `Container` aus `@inferdi/inferdi/testing` und verwende `.override()`, bevor du den Graphen auflöst. Der Ersatz muss zum ursprünglichen Servicetyp und gegebenenfalls zum Lazy-Wrapper passen. Ein lokaler Eintrag aus `registerValue()` liegt bereits im Cache. Übergebe daher beim Aufbau der Fixture den gewünschten Wert. Siehe [Tests und Overrides](./testing).

## Einen Promise-Wert als asynchrone Registrierung behandeln

Ein von einer `registerFactory()`-Factory zurückgegebenes Promise ist der Wert eines synchronen Dienstes. Ein abhängiger Konstruktor erhält das Promise selbst. Soll InferDI zuerst auf die Initialisierung warten und dann das Ergebnis weitergeben, verwende `registerAsyncFactory()` mit expliziten Abhängigkeiten und löse den Dienst über `getAsync()` auf. Siehe [Asynchrone Abhängigkeiten](./async-dependencies).

## Service Locator in der Geschäftslogik

Ein Container als Argument eines fachlichen Services verbirgt dessen wirkliche Abhängigkeiten und verschiebt Fehler durch fehlende Schlüssel an die Aufrufstelle. Übergib stattdessen den benötigten Service:

```ts
class UserController {
  constructor(
    private readonly container: AppContainer // [!code --]
    private readonly users: UserRepo // [!code ++]
  ) {}

  show(id: string) {
    return this.container.get('users').find(id) // [!code --]
    return this.users.find(id) // [!code ++]
  }
}
```

Deklariere Abhängigkeiten in den Tupeln des Konstruktors oder der Factory. Benötigt der Aufbau eine Factory mit Resolver, verwende den Resolver, den der Callback erhält. Ein aus der Umgebung eingefangener Container kann aus dem falschen Request-Scope auflösen und verbirgt die Abhängigkeit vor dem Graphtyp.

## Globaler Request-Scope

Ein veränderbarer globaler Scope kann Werte einer Anfrage in eine gleichzeitig laufende andere Anfrage übertragen. Erstelle und schließe Scopes innerhalb der Request-Grenze:

```ts
let currentScope = root.createScope({ request }) // [!code warning]

async function handle(request: Request) {
  const scope = root.createScope({ request }) // [!code focus]
  try {
    const handler = await scope.getAsync('handler')
    return await handler.run()
  } finally {
    await scope.dispose()
  }
}
```

Wenn ein Stream oder eine Hintergrundaufgabe nach der Rückkehr des Handlers noch Scoped-Dienste verwendet, halte den Scope bis zum Ende dieser Arbeit offen. Beachte den [Lebenszyklus des Adapters](../adapters/), wenn die Anwendung das Aufräumen übernimmt.

## Den konkreten Containertyp verlieren

Eine Annotation wie `Container` verwirft den aufgebauten Graphenzustand. Lass den Rückgabetyp des Builders ableiten und bilde daraus Typaliase:

```ts
const buildContainer = (): Container => new Container() // [!code --]
const buildContainer = () => new Container() // [!code ++]
  .registerClass('users', UserRepo, [])

type AppContainer = ReturnType<typeof buildContainer>
```

Verwende `ReturnType` auf einer konkreten Funktion, die den Graphen aufbaut oder einen Scope öffnet. Bei einem benannten Modul prüft `satisfies Module<Requirements, Provides>` die öffentliche Schnittstelle und erhält die abgeleiteten Typen für Test-Overrides. Siehe [Module](./modules).

## Ressourcenverantwortung verlieren

Ein Scope ohne passenden Freigabepfad hinterlässt eigene scoped Instanzen. Platziere die Freigabe an derselben Lebenszyklusgrenze wie die Erstellung:

```ts
async function handle(request: Request) {
  const scope = root.createScope({ request }) // [!code --]
  await using scope = root.createScope({ request }) // [!code ++]
  const handler = await scope.getAsync('handler')
  return await handler.run()
}
```

Wenn eigene Dienste asynchron initialisiert oder freigegeben werden können, verwende `await using` oder `try/finally` mit `await scope.dispose()`. Der Code, der den Scope geöffnet hat, startet die Freigabe nach Abschluss der Arbeit. Wartet eine Factory oder Freigabemethode auf die Freigabe ihres eigenen Containers, kann ein Deadlock entstehen.

Schließe beim Herunterfahren jeden Kind-Scope einzeln vor seinen Vorfahren. Nach dem Schließen des Eltern-Scopes bleibt jedes Kind für seine eigenen Ressourcen verantwortlich. Neue Auflösungen in diesem Zweig verletzen den Vertrag auch bei bereits gecachten Diensten des Kinds. Eine freizugebende Ressource aus einer Factory oder Klasse darf nur einen Cache-Besitzer haben. Werte, Overrides, Scope-Eingaben und transiente Ergebnisse gehören dem Aufrufer. Siehe [Scopes und Freigabe](./scopes).
