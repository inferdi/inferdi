---
description: "Installiere InferDI, löse deinen ersten typisierten Service auf und richte Request-Scopes sowie die Laufzeitwahl für Entwicklung und Produktion ein."
---

# Schnellstart

Baue ein Benutzerverzeichnis, rufe es über seinen Schlüssel ab und gib jeder Anfrage ihren eigenen Kontext.

## Installieren

::: code-group

```bash [pnpm]
pnpm add @inferdi/inferdi
```

```bash [npm]
npm install @inferdi/inferdi
```

```bash [yarn]
yarn add @inferdi/inferdi
```

:::

Verwende TypeScript 5.2 oder neuer. Die Befehle für Bun und Deno findest du unter [Installation](./installation).

## Den Graphen aufbauen

Registriere in `quick-start-sync.ts` die Map mit den Namen und gib ihren Schlüssel im Abhängigkeitstupel an. InferDI übergibt die Map an den Konstruktor von `UserDirectory`.

<<< ../../../snippets/quick-start-sync.ts#graph

## Einen typisierten Service abrufen {#services-auflosen}

Füge diese Zeilen in derselben Datei hinzu. TypeScript leitet `UserDirectory` aus dem Schlüssel `'users'` ab. Beim Ausführen mit deiner TypeScript-Toolchain gibt der Aufruf `Ada` aus.

<<< ../../../snippets/quick-start-sync.ts#resolve

Ändere das Abhängigkeitstupel in der Registrierung zu `['userName']`. TypeScript markiert die Registrierung im Editor oder beim Aufruf von `tsc`, weil im Graphen `'userNames'` steht.

```ts twoslash
// @errors: 2554
import { Container } from '@inferdi/inferdi'

class UserDirectory {
  constructor(private readonly names: ReadonlyMap<string, string>) {}
}

new Container()
  .registerValue('userNames', new Map([['u1', 'Ada']]))
  .registerClass('users', UserDirectory, ['userName']) // [!code error]
```

Setze das Tupel auf `['userNames']` zurück, bevor du weitermachst.

## Das Verzeichnis teilen und jede Anfrage abgrenzen {#lebensdauern-wahlen}

`'users'` bleibt beim Standard `singleton`. Wiederholte Zugriffe verwenden dasselbe Verzeichnis, auch aus Kind-Scopes. Die Request-ID ändert sich pro Anfrage. Deklariere sie als Scope-Eingabe und verwende `scoped` für eine `RequestUsers`-Instanz pro Anfrage.

Speichere diese Datei als `quick-start-scope.ts` neben der ersten.

<<< ../../../snippets/quick-start-scope.ts

`await handle('req-1', 'u1')` liefert `{ requestId: 'req-1', name: 'Ada' }`. Der `finally`-Block schließt den Kind-Scope auch bei einem Fehler. Die zurückgegebenen Daten dürfen den Scope überleben. Das gemeinsame Verzeichnis gehört dem Root-Container, den du beim Beenden der Anwendung schließt. `transient` erzeugt bei jeder Auflösung eine neue Instanz. [Scope-Eingaben](../core/scope-inputs) · [Scopes und Freigabe](../core/scopes)

## Entwicklungsdiagnosen aktivieren

Mit dem npm-Paket und dem Root-Import aus diesem Beispiel kannst du Diagnosen aktivieren, indem du den kompilierten Code mit `node --conditions=development dist/main.js` startest. Ein Beispiel für die Prüfung des Graphen und die Auswahl der Laufzeit beim Deployment findest du unter [Entwicklung und Produktion](./runtime-selection).

## In deiner Anwendung weitermachen {#wie-es-weitergeht}

Trenne Services und Verdrahtung im [Composition Root](./composition-root) oder binde typisierte Scopes über die [Framework-Adapter](../adapters/) ein. Die Architektur hinter diesem Ablauf erläutert [Warum InferDI?](./why-inferdi)
