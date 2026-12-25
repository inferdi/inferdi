# Framework-Adapter

InferDI-Adapter verbinden exakte Containertypen mit Framework-Lebenszyklen. HTTP-Adapter erstellen einen Request-Scope und stellen ihn am frameworküblichen Ort bereit. Der React-Adapter liefert typisierte Kontexte und kann einen clientseitig erstellten Kind-Scope verwalten.

Die Adapter verwalten den Lebenszyklus von Request-Scopes. Das Kernpaket bleibt ohne Abhängigkeiten und ergänzt weder Dekoratoren noch Controller-Suche, Handler-Parameterinjektion oder automatische Routenerkennung.

## Pakete

| Paket                                                                             | Framework  | Scope-Zugriff | Nur Root |
|-------------------------------------------------------------------------------------|------------|----------------|----------------|
| [`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) | Fastify v5 | `request.di`   | ja            |
| [`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono)       | Hono v4/v5    | `c.var.di`     | nein             |
| [`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa)         | Koa v3     | `ctx.state.di` | nein             |
| [`@inferdi/express`](https://github.com/inferdi/inferdi/tree/main/packages/express) | Express 5  | `req.di`       | nein             |
| [`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) | [Elysia 1](./elysia) `^1.4.20` | `context.di` | ja |
| `@inferdi/elysia2` | [Elysia 2](./elysia2) `^2.0.0-rc.7` | `context.di.scope` | ja |
| [`@inferdi/react`](https://github.com/inferdi/inferdi/tree/main/packages/react)     | React 19.2+   | React-Kontext  | externer `Provider` |

React verwendet den Komponentenlebenszyklus. Ein externer `Provider` gibt seinen Container nie frei; ein verwalteter `ScopeProvider` erstellt den Kind-Scope nach dem Commit und gibt ihn immer frei. Siehe [React-Adapter](./react).

## Gemeinsamer Lebenszyklusvertrag

Im Scope-Modus durchläuft eine Anfrage normalerweise vier Schritte.

1. **Erstelle** einen Scope aus dem Root-Container (`createScope`, standardmäßig `root.createScope()`). Elysia 2 erstellt ihn erst nach erfolgreicher Eingabevalidierung.
2. **Einrichten:** Optionales, auch asynchrones `setupScope` führt zusätzliche Initialisierung vor den Handlern aus. Hono, Koa und Express setzen das Kontextfeld vor `setupScope`. Beide Elysia-Adapter stellen den Scope nach `setupScope` bereit. Elysia 1 führt das Setup vor der Validierung aus, Elysia 2 danach. Fastify setzt `request.di` nach erfolgreichem Setup und stellt den Scope bei einem Setup-Fehler vorübergehend für die Aufräum-Hooks bereit.
3. **Verarbeite** die Anfrage. Routen-Handler verwenden den bereitgestellten Scope. Fehlerhandler können ihn verwenden, wenn das Framework ihn ihnen bereitstellt.
4. **Freigeben:** Am sicheren Abschluss des Framework-Lebenszyklus wird `disposeScope` ausgeführt, standardmäßig `scope.dispose()`, sofern die Verantwortung nicht übertragen wurde.

Der Standardtyp entspricht `root.createScope()` ohne Eingaben. Bei mehrdeutigen Überladungen eines strukturellen Containers hilft `createScope: root => root.createScope()`. Hier lassen sich auch Eingaben übergeben. Bei benannten Optionen ist `key` erforderlich, wenn sein Typ `di` ausschließt. Verwenden Sie für eine überladene Factory einen eindeutigen Aufruf wie `createScope: (root, ctx) => open(root, ctx)`, bevor Sie die Optionen typisieren. Eine Typangabe kann Überladungen verbergen.

Wenn die Einrichtung Eingaben aus einer Factory benötigt, muss `createScope` in den übergebenen Optionen ein Pflichtfeld sein. Eine optionale Factory erlaubt den Aufruf von `root.createScope()` ohne diese Eingaben.

### Gemeinsame Optionen

| Option | Standard | Zweck |
|---|---|---|
| `container` | erforderlich | Root; keine automatische Freigabe außer Fastifys optionalem `disposeRootOnClose`. |
| `createScope` | `root.createScope()` | Scope erstellen und deklarierte Anfrageeingaben übergeben; darf asynchron sein. |
| `setupScope` | keiner | Zusätzliche Initialisierung vor Handlern; darf asynchron sein. |
| `disposeScope` | `scope.dispose()` | Eigene synchrone oder asynchrone Freigabe. |
| `autoDispose` | `true` | `false` oder ein Prädikat mit Ergebnis `false` überträgt die Freigabe an deinen Code. |
| `onDisposeError` | adapterspezifisch | Fastify: `request.log.error`; Koa: `ctx.app.emit('error')`; andere: `console.error`. |
| `skipInferdiDispose(...)` | — | Überträgt die Verantwortung für eine Anfrage, etwa bei Streaming oder Hintergrundarbeit. |

### Fehler und Ressourcenverantwortung

- **Bei Setup-Fehlern bleibt der ursprüngliche Fehler sichtbar.** Der halb aufgebaute Scope wird freigegeben. Ein zusätzlicher Freigabefehler geht an `onDisposeError` oder den Standardempfänger und wird nicht mit dem Setup-Fehler aggregiert.
- **Ein erfasster Routenfehler hebt die Skip-Markierung auf.** `autoDispose` gilt weiterhin. Express kann behandelte Routenfehler nicht erkennen. In beiden Elysia-Versionen kann ein früheres `onError` eine Antwort zurückgeben, bevor der Adapter den Fehler erfasst. In diesen Fällen bleibt die Skip-Markierung wirksam.
- **Die Anwendung kann nach der Übergabe die Verantwortung übernehmen.** Bei `autoDispose: false`, einem Prädikat mit dem Ergebnis `false` oder wirksamem `skipInferdiDispose` gibt die Anwendung den Scope an ihrem eigenen Abschlusspunkt frei. Erkennt Elysia 2 einen Abbruch vor der Übergabe, gibt der Adapter einen bereits erstellten Scope auch im manuellen Modus frei.
- **Freigabefehler nach Erzeugung einer Antwort werden gemeldet und abgefangen.** Die bereits gesendete Antwort kann durch einen späten Freigabefehler nicht beschädigt werden.

## Wesentliche Unterschiede

| Adapter | Unterschied |
|---|---|
| Fastify | Nach dem Versand muss die Kette den [`onResponse`-Hook von InferDI](./fastify#response-hook-errors) erreichen. Ein Abbruch kann bei aktivierter Root-Freigabe auch das Herunterfahren blockieren. |
| Hono | Freigabe nach `await next()`; Streaming-Helfer können früher zurückkehren, daher benötigen Streaming-Routen oft `skipInferdiDispose`. |
| Koa | Wartet auf `finish` oder `close` der Node-Antwort; normale Stream-Bodies brauchen keinen Skip. |
| Express | Erkennt behandelte nachgelagerte Routenfehler nicht; fehlgeschlagene übersprungene Requests bleiben anwendungseigen. |
| Elysia 1 | Freigabe hängt von `onAfterResponse` ab. Ohne diesen Hook kann der Adapter Scope-Ressourcen nicht freigeben. |
| Elysia 2 | Nutzt nach der Übergabe `defer`. Einige verpackte Streams können länger als der Scope laufen. Bei einem Verbindungsabbruch kann der Scope vor der Fortsetzung eines Generators freigegeben werden. Siehe [Streaming und manuelle Freigabe](./elysia2#streaming). |
