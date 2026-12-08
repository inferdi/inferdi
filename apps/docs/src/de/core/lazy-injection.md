# Verzögerte Auflösung mit Lazy Injection

`Lazy<T>` und `AsyncLazy<T>` verschieben die Auflösung bis zum Aufruf von `.get()`. Der Registrierungsmodus des Ziels bestimmt den Rückgabetyp.

| Ziel | Begleiter |
|---|---|
| Synchrone Registrierung | `Lazy<T>` mit `get(): T` |
| Deklarative asynchrone Registrierung | `AsyncLazy<T>` mit `get(): Promise<T>` |
| Klasse mit Sync-/Async-Union als Abhängigkeit | `Lazy<T> \| AsyncLazy<T>` |

```ts
import { Container, type Lazy } from '@inferdi/inferdi'

class Clock {
  now() {
    return Date.now()
  }
}

class Audit {
  constructor(private readonly clock: Lazy<Clock>) {}

  record(event: string) {
    console.log(event, this.clock.get().now())
  }
}

const c = new Container()
  .registerClass('clock', Clock, [], 'singleton', 'clockLazy')
  .registerClass('audit', Audit, ['clockLazy'], 'singleton')
```

Ein `lazyKey` bei `registerClass` oder `registerFactory` erzeugt eine Begleitregistrierung, deren Wert einen verzögerten Zugriff der Form `{ get: () => target }` bereitstellt.

```ts
const c = new Container()
  .registerFactory('clock', () => new Clock(), 'singleton', 'clockLazy')
```

`registerAsyncFactory` nimmt den Begleitschlüssel als fünftes Argument entgegen:

```ts
import { type AsyncLazy } from '@inferdi/inferdi'

const c = new Container()
  .registerAsyncFactory('db', connectDatabase, [], undefined, 'dbLazy')

const dbLazy: AsyncLazy<Database> = c.get('dbLazy')
const db = await dbLazy.get()
```

Die Auflösung oder Injektion von `dbLazy` ruft `connectDatabase` noch nicht auf. Erst `.get()` startet das Ziel. Singleton- und scoped Ziele liefern ihr gecachtes natives Promise, einschließlich einer gespeicherten Ablehnung. Transiente Ziele starten bei jedem Aufruf neu und bleiben beim Aufrufer.

Ein Promise als Wert von `registerFactory` gehört weiterhin zum synchronen Graphen und ergibt `Lazy<Promise<T>>`. Nur deklarative asynchrone Ziele ergeben `AsyncLazy<T>`.

## Die Lebensdauer bleibt erhalten

Lazy-Begleiter behalten die Lebensdauer des Ziels. Ein Singleton darf nur `Lazy`- oder `AsyncLazy`-Begleiter für Singleton-Ziele injizieren. TypeScript weist auch Unions mit möglicherweise kürzerer Ziellebensdauer sowie Mischungen aus verwalteten und unverwalteten Begleitern zurück.

```ts
new Container()
  .registerClass('request', RequestContext, [], 'scoped', 'requestLazy')
  // Rejected: Lazy<scoped> is not safe for singleton consumers.
  .registerClass('app', AppService, ['requestLazy'], 'singleton')
```

Scoped und transiente Verbraucher dürfen Lazy-Begleiter beliebiger Lebensdauer verwenden, da sie nicht global gecacht werden.

## Erfasster Scope und Freigabe

Der Lazy-Wrapper verwendet weiterhin den Scope, der ihn aufgelöst hat, auch wenn ein weiterer Scope geöffnet wird. Rufe ihn auf, solange sein Scope und dessen Vorfahren offen sind. Die Entwicklungslaufzeit meldet geschlossene Zweige. `AsyncLazy.get()` gibt die Diagnose als abgelehnte Promise zurück.

Der besitzende Container gibt bereits aufgelöste Singleton- und scoped Ziele frei. Vor dem ersten `.get()` existiert kein Ziel zur Freigabe. Die Freigabe wartet auf bereits gestartete Singleton- oder scoped Initialisierungen. Transiente Ergebnisse bleiben beim Aufrufer.

## Zirkuläre Abhängigkeiten

Die Entwicklungslaufzeit erkennt synchrone Zyklen in der Vorabauflösung. Eine Lazy-Abhängigkeit verschiebt einen Zugriff. Ein Zyklus ist weiterhin möglich, wenn ein Dienst am Ende auf seine eigene Initialisierung wartet. Beobachtbare Promise-Wartezyklen können gemeldet werden. Indirekte Wartebeziehungen können hängen bleiben. Siehe [Fehler](../reference/errors).
