# Scopes und Freigabe

Ein Scope gibt einer Arbeitseinheit einen eigenen Cache für Scoped-Dienste. Er erbt Registrierungen und bereitgestellte Eingaben von Vorfahren. Jeder Scope verwaltet seine gecachten Ressourcen und gibt sie an seiner eigenen Lebenszyklusgrenze frei.

```ts
const root = new Container()
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('db', Db, [])
  .registerClass('handler', RequestHandler, ['request', 'db'], 'scoped')

async function handle(request: Request) {
  await using scope = root.createScope({ request })
  return await scope.get('handler').run()
}
```

`db` ist ein Root-Singleton. Die Anfrage ist eine anwendungseigene Scope-Eingabe; `handler` wird vom Request-Scope erzeugt und gehört ihm.

Löse `scoped`-Dienste im Kind-Scope aus `createScope()` auf. Die Entwicklungslaufzeit meldet Zugriffe am Root mit `SCOPE_REQUIRED`. Eltern- und Zwischen-Scopes können freie Schlüssel registrieren, solange untergeordnete Scopes offen sind.

Die Entwicklungslaufzeit weist Kollisionen mit bestehenden Registrierungen oder bereitgestellten Scope-Eingaben zurück. Das gilt auch für Konflikte durch spätere Registrierungen bei Vorfahren. Die Produktionslaufzeit setzt einen gültigen Graphen voraus.

## Scope-Eingaben

Scope-Eingaben sind externe Werte, die erst beim Öffnen eines Scopes vorliegen, etwa Request, Authentifizierungskontext, Mandant oder Jobdaten. Deklariere sie einmal und übergib die benötigte Teilmenge mit `createScope(inputs)`:

```ts
const root = new Container()
  .declareScopeInputs<{request: RequestContext}>()
  .registerClass('service', RequestService, ['request'], 'scoped')

await using scope = root.createScope({request})
scope.get('service')
```

Der Containertyp verfolgt bereitgestellte Eingaben und erlaubt die Auflösung abhängiger Services erst, wenn sie bereit sind. [Scope-Eingaben](./scope-inputs) behandelt benannte Profile, verschachtelte Verfeinerung, Factories mit `deps`, wiederverwendbare Typen und Validierungsregeln.

## Ressourcenverantwortung

Wem eine Ressource gehört, hängt von der Registrierungsart ab, nicht allein davon, welcher Code ihren Konstruktor aufgerufen hat.

| Wert | Verantwortung und Freigabe |
|---|---|
| Singleton-Ergebnis einer Factory oder Klasse | Container, dem die Registrierung gehört |
| Scoped Ergebnis einer Factory oder Klasse | Scope, der es auflöst und cacht |
| Transientes Factory- oder Klassenergebnis | Aufrufer; InferDI hält es nicht zur Freigabe fest |
| `registerValue`-Wert | Anwendung |
| `.override()`-Wert | Anwendung oder Test-Fixture |
| Scope-Eingabe | Code, der den Scope öffnet |

Löse Dienste auf, solange der Scope und alle Vorfahren offen sind. Die Entwicklungslaufzeit meldet Zugriffe über geschlossene Zweige, auch Cache-Treffer. Das Schließen eines Vorfahren schließt keine Nachfahren und bricht keine laufende Initialisierung ab. Schließe Kinder an ihrer eigenen Lebenszyklusgrenze, möglichst vor ihren Vorfahren.

## Native Ressourcenverwaltung

Der Container implementiert beide Freigabesymbole:

```ts
using syncScope = root.createScope()
await using asyncScope = root.createScope()
```

Nutze `await using` oder `await container.dispose()`, sobald eine eigene Ressource asynchron sein kann.

Die synchrone Freigabe verwendet `Symbol.dispose` und `.dispose()`. Rein asynchrone Methoden erfordern eine asynchrone Freigabe.

## Freigabeprotokoll

Bei der asynchronen Freigabe werden eigene Instanzen in umgekehrter Erzeugungsreihenfolge freigegeben. Der Container prüft die Methoden in dieser Reihenfolge.

1. `Symbol.asyncDispose`
2. `Symbol.dispose`
3. `.dispose()`

Scheitern mehrere Freigaben, sammelt InferDI die Fehler in einem `AggregateError`. Eine fehlerhafte Freigabe verhindert somit nicht, dass weitere Ressourcen geschlossen werden.

Die asynchrone Freigabe beobachtet zuerst alle gecachten Initialisierungen und wartet dann auf ihre Ergebnisse. Ressourcen werden in der umgekehrten Reihenfolge ihrer ersten Aufnahme freigegeben. Aliasse derselben Ressource werden einmal freigegeben.

Starte die Freigabe am Ende des Container-Lebenszyklus. `dispose()` lehnt Aufrufe aus dem synchronen Teil einer gecachten Diensterstellung oder eines Freigabe-Callbacks ab. Die direkte Rückgabe des laufenden Freigabe-Promises führt ebenfalls zu einem Fehler. `[Symbol.dispose]()` wirft während der synchronen Diensterstellung eines offenen Containers. Wartet ein Callback erst nach einer asynchronen Grenze auf die eigene Freigabe, kann ein Deadlock entstehen.

Asynchrone Freigabe ist lokal und idempotent. Gleichzeitige Aufrufe teilen die laufende Promise. Eine freizugebende Ressource darf nur einen Cache-Eigentümer haben. Aliase werden dort genau einmal in umgekehrter Reihenfolge der ersten Erzeugung freigegeben.
