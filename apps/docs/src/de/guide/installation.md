# InferDI installieren

InferDI wird auf npm und JSR unter denselben Paketnamen und mit identischen Versionen veröffentlicht. Für Node und Bun eignet sich die npm-Installation; für Deno und Laufzeitumgebungen, die TypeScript-Quellcode bevorzugen, steht JSR bereit.

Diese Anleitung gilt für InferDI 7. Verwende zueinander passende Versionen 7.x für Kern und Adapter.

## Node.js

```bash
npm install @inferdi/inferdi
pnpm add @inferdi/inferdi
yarn add @inferdi/inferdi
```

```ts
import { Container } from '@inferdi/inferdi'
```

## Bun

```bash
bun add @inferdi/inferdi
bunx jsr add @inferdi/inferdi
```

```ts
import { Container } from '@inferdi/inferdi'
```

Mit dem npm-Paket aktiviert `bun --conditions=development main.ts` die Entwicklungsdiagnosen. Nach der JSR-Installation verwendet der Hauptimport die Produktionslaufzeit.

## Deno

```bash
deno add jsr:@inferdi/inferdi
```

```ts
import { Container } from '@inferdi/inferdi'
```

Ein direkter Import ist ebenfalls möglich:

```ts
import { Container } from 'jsr:@inferdi/inferdi'
```

Für direkte JSR-Importe in Deno nutze `jsr:@inferdi/inferdi/development` für Diagnosen, `jsr:@inferdi/inferdi/production` für Produktion und `jsr:@inferdi/inferdi/testing` für Test-Overrides.

## Voraussetzungen

| Umgebung | Mindestversion |
|---|---|
| Node.js | 16 für das Kernpaket |
| Bun | 1.0 |
| Deno | Ab 1.42 für `deno add` mit JSR |
| TypeScript | 5.2 |

Node.js-Mindestversionen für InferDI und die installierten Framework-Versionen

| InferDI | Node.js |
| --- | --- |
| `@inferdi/inferdi`, [React](../adapters/react) | 16+ |
| [Hono 4](../adapters/hono) (Host mit Fetch-APIs) | 16.9+ |
| [Hono 5](../adapters/hono) | 22.12+ |
| [Koa](../adapters/koa), [Express](../adapters/express) | 18+ |
| [Fastify](../adapters/fastify), [Elysia 1](../adapters/elysia) (`^1.4.20`) | 20+ |
| [Elysia 2](../adapters/elysia2) (`^2.0.0-rc.7`) | 22.18+ |

Auf Node-Versionen ohne native Unterstützung für `Symbol.dispose` und `Symbol.asyncDispose` ergänzt InferDI beim Import die Symbole per Polyfill. Damit bleibt die Zusammenarbeit mit Explicit Resource Management möglich.

Die veröffentlichten Typdeklarationen referenzieren die Bibliothek für Explicit Resource Management selbst. Anwendungen mit ES2022 als Ziel müssen `ESNext.Disposable` daher nicht zusätzlich in ihre TypeScript-`lib`-Konfiguration aufnehmen.

Siehe [Entwicklung und Produktion](./runtime-selection) für die Anwendungs-, Entwicklungs- und Testeinstiege.

## Adapter installieren

Jeder Adapter hat eine eigene Seite mit Lebenszyklusregeln und Hinweisen zur Typkonfiguration.

Installiere das Kernpaket, den Adapter und das Framework als Peer-Abhängigkeit:

### React

```bash
pnpm add @inferdi/inferdi @inferdi/react react@^19.2.0
```

### Fastify

```bash
pnpm add @inferdi/inferdi @inferdi/fastify fastify@^5
```

### Hono

```bash
pnpm add @inferdi/inferdi@7 @inferdi/hono@7 hono
```

Für Hono 4 verwende `hono@^4` mit denselben InferDI-Paketen. Der [Hono-Adapter-Leitfaden](../adapters/hono) beschreibt die Kompatibilität mit TypeScript und JSR.

### Koa

```bash
pnpm add @inferdi/inferdi @inferdi/koa koa@^3
pnpm add -D @types/koa@^3
```

### Express

```bash
pnpm add @inferdi/inferdi @inferdi/express express@^5
pnpm add -D @types/express@^5
```

### Elysia 1

```bash
pnpm add @inferdi/inferdi @inferdi/elysia 'elysia@^1.4.20'
```

### Elysia 2

```bash
pnpm add @inferdi/inferdi@^7.0.2 @inferdi/elysia2@^7.0.2 elysia@^2.0.0-rc.7
```

Für Elysia wählst du den Befehl für deine Version. Der [Elysia-2-Leitfaden](../adapters/elysia2) nennt die mit rc.7 getesteten Versionen des Node-HTTP-Adapters und von Bun.
