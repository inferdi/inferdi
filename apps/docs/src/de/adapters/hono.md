# Hono-Adapter

[`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono) ist Middleware für Hono v4 und v5. Sie erstellt je Middleware-Aufruf einen Request-Scope, stellt ihn über Hono-Kontextvariablen bereit und gibt ihn nach Abschluss der begrenzten Routenpipeline frei.

## Installation

```bash
pnpm add @inferdi/inferdi@7 @inferdi/hono@7 hono
```

Für Hono 4 installieren Sie `hono@^4`. Für JSR verwende `jsr:@inferdi/hono` mit Hono 4 und `jsr:@inferdi/hono/v5` mit Hono 5. Unter Node.js benötigt Hono 5 mindestens Version 22.12. Hono 4 benötigt mindestens Version 16.9 mit von der Laufzeitumgebung bereitgestellten Fetch-APIs.

TypeScript 5.2+ funktioniert mit `skipLibCheck`. Die vollständige Prüfung aktueller Hono-Deklarationen benötigt TypeScript 5.7+. Verwende für ESM `moduleResolution: Bundler`, `Node16` oder `NodeNext`. Für CommonJS mit Hono 5 verwende TypeScript 5.8+ und `module: NodeNext`.

```ts
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { Container } from '@inferdi/inferdi'
import { inferdiHono, type InferdiHonoScopeEnv } from '@inferdi/hono'
```

## Request-Scope

```ts
type RequestContext = {
  requestId: string
  userId?: string | undefined
}

class Users {
  constructor(readonly request: RequestContext) {}

  profile(id: string) {
    return { id, userId: this.request.userId }
  }
}

const root = new Container()
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('users', Users, ['request'], 'scoped')
const openRequestScope = (requestId: string, userId?: string) =>
  root.createScope({ request: { requestId, userId } })
type RequestScope = ReturnType<typeof openRequestScope>
type AppEnv = InferdiHonoScopeEnv<RequestScope>

const app = new Hono<AppEnv>()

app.use('*', inferdiHono({
  container: root,
  createScope: (_root, c) => openRequestScope(
    randomUUID(),
    c.req.header('x-user-id')
  )
}))

app.get('/users/:id', async (c) => {
  return c.json(await c.var.di.get('users').profile(c.req.param('id')))
})
```

`c.get('di')` entspricht `c.var.di`.

## Eigener Schlüssel

Verwende `requestScope`, wenn eine vorgelagerte Middleware bereits `di` nutzt. Beide Werte behalten im Handler ihren jeweiligen Typ.

```ts
type AppEnv =
  & {Variables: {di: string}}
  & InferdiHonoScopeEnv<RequestScope, 'requestScope'>

const app = new Hono<AppEnv>()
  .use(async (c, next) => {
    c.set('di', 'upstream')
    await next()
  })
  .use(inferdiHono({
    container: root,
    key: 'requestScope',
    createScope: (_root, c) => openRequestScope(
      randomUUID(),
      c.req.header('x-user-id')
    )
  }))
  .get('/users/:id', async (c) => c.json({
    source: c.var.di.toUpperCase(),
    user: await c.var.requestScope.get('users').profile(c.req.param('id'))
  }))
```

Der Adapter prüft den gewählten Schlüssel vor dem Erstellen und vor dem Bereitstellen des Scopes. Er akzeptiert `undefined` und Werte mit einer aufrufbaren Methode `dispose()`. Andere Werte bleiben erhalten und führen zu einem Fehler, der den Schlüssel nennt. Hat die Factory bereits einen Scope erstellt, gibt der Adapter ihn wie bei einer fehlgeschlagenen Bereitstellung frei und meldet dann die Kollision. Verwende für diese Freigabe das Argument `scope` von `disposeScope`. Im Kontext steht weiterhin der ursprüngliche Wert.

Der Adapter erweitert Honos `ContextVariableMap` nicht global. Fehlende Middleware bleibt dadurch für TypeScript erkennbar.

## Optionen

| Option | Standard | Beschreibung |
|---|---|---|
| `container` | erforderlich | Root-Container. Diese Middleware gibt ihn nie frei. |
| `key` | `'di'` | Schlüssel im Framework-Kontext. |
| `createScope` | `root.createScope()` | Eigene Erstellung des Request-Scopes. |
| `setupScope` | keiner | Nach Erstellung, vor den nachfolgenden Handlern. |
| `disposeScope` | `scope.dispose()` | Eigene Freigabe. |
| `autoDispose` | `true` | `false` oder ein Prädikat mit Ergebnis `false` überträgt die Verantwortung an die Anwendung. |
| `onDisposeError` | `console.error` | Empfänger für Freigabefehler. |

`InferdiHonoOptions<typeof root>` verwendet standardmäßig Honos `Env` und den Schlüssel `di`. In `createScope` enthält der Kontext noch die bisherigen Variablen. In `setupScope` enthält `c.var[key]` bereits den neuen Scope. Wähle einen anderen Schlüssel, wenn der bisherige Hono-Variablentyp inkompatibel ist.

## Streaming

Honos Streaming-Helfer können eine `Response` zurückgeben, bevor der Stream-Callback fertig ist. Rufe `skipInferdiDispose(c)` auf und gib den Scope innerhalb des Stream-Lebenszyklus frei.

Das Beispiel setzt einen im Graphen registrierten Dienst `events` mit `subscribe()` voraus.

```ts
import { stream } from 'hono/streaming'
import { skipInferdiDispose } from '@inferdi/hono'

app.get('/events', (c) => {
  skipInferdiDispose(c)

  const scope = c.var.di
  const events = scope.get('events')

  return stream(c, async (s) => {
    try {
      for await (const event of events.subscribe()) {
        await s.write(`data: ${JSON.stringify(event)}\n\n`)
      }
    } finally {
      await scope.dispose()
    }
  })
})
```

Ein vom Adapter beobachteter Routenfehler übergeht den Skip. `autoDispose` bleibt wirksam. Der Skip gilt für alle InferDI-Middleware-Instanzen im selben Hono-Kontext. Gib jeden behaltenen Scope an deiner Abschlussgrenze frei.

Hono 4 lässt geworfene Werte, die keine `Error`-Instanzen sind, aus dem Request propagieren. Hono 5 übergibt einen `Error` an `onError` und erhält den ursprünglichen Wert in `error.cause`. Für beide Versionen gelten dieselben Regeln zur Scope-Verantwortung.

Ein einzelner Literalschlüssel garantiert den Scope. Prüfe bei dynamischen Schlüsseln, ob der Scope vorhanden ist. Bei Verwendung von `@hono/node-server` gelten zusätzlich dessen Node.js-Anforderungen.
