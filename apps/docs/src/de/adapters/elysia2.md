---
description: "Integriere InferDI mit Elysia ^2.0.0-rc.7. Erstelle nach der Eingabevalidierung einen Request-Scope und gib ihn über den defer-Hook frei."
---

# Elysia-2-Adapter

`@inferdi/elysia2` bindet InferDI an Elysia `^2.0.0-rc.7` an. Das Plugin erstellt nach der Eingabevalidierung einen Request-Scope, stellt ihn als `di.scope` bereit und gibt ihn über Elysias `defer`-Hook frei. Für Elysia `^1.4.20` gibt es den [Elysia-1-Adapter (`@inferdi/elysia`)](./elysia).

## Installation

Erforderlich sind InferDI `^7.0.0`, die Peer-Abhängigkeit `elysia@^2.0.0-rc.7` und TypeScript ab 5.7. Die Mindestversion von Node.js ist 22.18. Verwende für einen Node-HTTP-Server die getestete Version `@elysia/node@2.0.0-rc.2`. Das Plugin wurde auch mit Bun 1.4.5 getestet. Geprüft mit RC.7, RC.9–RC.13.

```bash
pnpm add @inferdi/inferdi@^7.0.2 @inferdi/elysia2@^7.0.2 elysia@^2.0.0-rc.7
# Für einen Node-HTTP-Server
pnpm add @elysia/node@2.0.0-rc.2
```

## Request-Scope

Registriere die Routen nach `.use(inferdiElysia(...))`. In diesem Beispiel validiert die Route zuerst den Header `x-user-id` und den JSON-Body. Erst dann erstellt das Plugin den Request-Scope und führt `setupScope` aus. Bei fehlgeschlagener Validierung werden beide Callbacks übersprungen.

<<< ../../../snippets/elysia2.ts#request-scope

`createScope(parent, context)` liest den Wert für die deklarierte Eingabe aus dem Request-Header. Die Callbacks erhalten den allgemeinen Elysia-Request-Kontext. Elysia leitet die Typen des Routenschemas im Handler ab, darunter den Typ für `body.quantity`. `di.scope` ist im Handler genau die von `createScope` zurückgegebene Instanz mit dem in `setupScope` vorbereiteten Dienst. Der separate Hook `setupValidatedScope` gehört zum Elysia-1-Adapter.

Das Plugin läuft nach der Validierung. Ein Schema kann ganze Felder ersetzen. Grenzen Sie daher in Scope-Hooks die Typen von `body`, `query`, `params` und `headers` ausgehend von `unknown` ein. Routenhandler behalten die abgeleiteten Schematypen.

## Root-only-Modus und eigene Schlüssel

Mit `scopePerRequest: false` ist `di.scope` genau der Root-Container, den die Anwendung an das Plugin übergibt. Die Anwendung besitzt den Container und gibt ihn beim Herunterfahren frei. Das Plugin registriert in diesem Modus keine Request-Hooks. Optionen für Request-Scopes stehen hier nicht zur Verfügung.

<<< ../../../snippets/elysia2.ts#root-only

Mit `key: 'appDI'` erfolgt der Zugriff in beiden Modi über `appDI.scope`. Das Beispiel verwendet denselben Root-Container wie oben.

<<< ../../../snippets/elysia2.ts#custom-key

Ein einzelnes Stringliteral ergibt ein Pflichtfeld. Eine endliche Union aus Stringliteralen ergibt für jeden möglichen Schlüssel ein optionales Feld. Prüfe vor dem Zugriff auf `.scope`, ob das Feld vorhanden ist. Die typisierte API weist den breiten Typ `string`, offene Template-Literal-Typen, Symbole und reservierte Namen zurück. Zu den reservierten Namen zählen native Felder wie `body`, `defer` und `contentType`, die Aufräumfelder `phase` und `error`, interne Namen wie `_arf`, Prototyp-Schlüssel und Namen mit dem Präfix `~`.

## Optionen

| Option | Standard | Zweck |
| --- | --- | --- |
| `container` | Pflicht | Root-Container der Anwendung. |
| `key` | `'di'` | Kontextfeld, das `.scope` enthält. |
| `scopePerRequest` | `true` | Mit `false` den Root-only-Modus wählen. |
| `createScope` | `root.createScope()` | Erstellt den Request-Scope nach der Validierung. |
| `setupScope` | Keiner | Initialisiert den Scope vor den Routen-Handlern. |
| `disposeScope` | `scope.dispose()` | Gibt den Request-Scope frei. |
| `autoDispose` | `true` | Boolescher Wert oder Prädikat. Bei `false` übernimmt die Anwendung nach der Übergabe die Freigabe. |
| `onDisposeError` | `console.error` | Behandelt Fehler beim Aufräumen. |

`createScope(parent, context)`, `setupScope(scope, context)`, `disposeScope(scope, context)`, das Prädikat `autoDispose(context)` und `onDisposeError(error, context)` können synchron arbeiten oder ein Promise zurückgeben. Die letzten drei erhalten einen Aufräumkontext mit `request`, `phase` (`'setup'`, `'error'` oder `'afterResponse'`), dem ursprünglichen Fehler oder Abbruchgrund, sofern verfügbar, und dem Feld dieser Plugin-Instanz unter dem konfigurierten Schlüssel.

Wenn das Prädikat fehlschlägt, meldet der Adapter den Fehler und versucht, den Scope freizugeben. Fehler beim Aufräumen gehen an `onDisposeError` oder ohne konfigurierten Handler an `console.error`. Schlägt auch der Handler fehl, protokolliert `console.error` beide Fehler. Der ursprüngliche Request-Fehler und die Antwort bleiben erhalten.

## Lebenszyklus und Zuständigkeit für die Freigabe

Der Adapter gibt den Request-Scope über Elysias `defer` frei. Schlägt das Setup fehl oder erkennt der Adapter vor der Übergabe einen Abbruch, gibt er einen bereits erstellten Scope auch im manuellen Modus frei. Nach der Übergabe gelten `autoDispose` und `skipInferdiDispose(context)`. Die Skip-Markierung gilt für alle Instanzen dieses Adapters im selben Elysia-Aufruf.

Erfasst das `onError` des Adapters einen Fehler, wird die Skip-Markierung unwirksam. `autoDispose` gilt weiterhin. Ein früheres `onError` kann eine Antwort zurückgeben, bevor der Adapter den Fehler erfasst. In diesem Fall bleibt die Skip-Markierung wirksam.

## Streaming und manuelle Freigabe {#streaming}

In rc.7 wartet `defer` auf das reguläre Ende von Generatoren, Server-Sent Events (SSE) und direkt zurückgegebenen `ReadableStream`-Werten. Bei `Response(stream)`, `bytes()` oder Streams aus `mapResponse` kann der Hook früher laufen. Trennt der Client die Verbindung, kann die Freigabe zudem erfolgen, bevor ein bei `await` unterbrochener Generator weiterläuft. Übernimm die Freigabe selbst, wenn Arbeit mit dem Scope über Elysias Aufräumzeitpunkt hinaus andauert. Das Verhalten bei in Antworten gekapselten Streams beschreibt [Elysia-Issue #2065](https://github.com/elysiajs/elysia/issues/2065).

Das Beispiel erzeugt die Antwort vor dem Aufruf von `skipInferdiDispose(context)`. Derselbe Freigabevorgang greift bei Stream-Ende, Lesefehler, Abbruch des Lesevorgangs und beim Abbruchsignal der Anfrage. Die Quelle im Beispiel liest synchron. Stoppe eine asynchrone Quelle auf jedem dieser Pfade und warte auf bereits laufende Operationen, bevor du den Scope freigibst.

<<< ../../../snippets/elysia2-stream.ts#manual-stream
