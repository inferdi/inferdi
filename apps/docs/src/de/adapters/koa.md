# Koa-Adapter

[`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa) ist Middleware für Koa v3. Sie erstellt einen Request-Scope, stellt ihn als `ctx.state.di` bereit und gibt ihn frei, sobald die Node-Antwort beendet oder geschlossen wird.

## Installation

```bash
pnpm add @inferdi/inferdi @inferdi/koa koa@^3
pnpm add -D @types/koa@^3
```

```ts
import Koa from 'koa'
import { randomUUID } from 'node:crypto'
import { Container } from '@inferdi/inferdi'
import { inferdiKoa } from '@inferdi/koa'
```

## Request-Scope

```ts
type RequestContext = {
  requestId: string
  userId?: string | undefined
  ip: string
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
const openRequestScope = (request: RequestContext) =>
  root.createScope({ request })

const app = new Koa().use(inferdiKoa({
  container: root,
  createScope: (_root, ctx) => openRequestScope({
    requestId: randomUUID(),
    userId: ctx.get('x-user-id') || undefined,
    ip: ctx.ip
  })
}))

app.use(async (ctx) => {
  const id = ctx.path.split('/').pop() ?? ''
  ctx.body = await ctx.state.di.get('users').profile(id)
})
```

## Eigener State-Schlüssel

Verwende `requestScope`, wenn eine vorgelagerte Middleware bereits `di` nutzt. Beide Werte behalten im Handler ihren jeweiligen Typ.

```ts
const app = new Koa<{di: string}>()
  .use(async (ctx, next) => {
    ctx.state.di = 'upstream'
    await next()
  })
  .use(inferdiKoa({
    container: root,
    key: 'requestScope',
    createScope: (_root, ctx) => openRequestScope({
      requestId: randomUUID(),
      userId: ctx.get('x-user-id') || undefined,
      ip: ctx.ip
    })
  }))
  .use(async (ctx) => {
    ctx.body = {
      source: ctx.state.di.toUpperCase(),
      user: await ctx.state.requestScope.get('users').profile('42')
    }
  })
```

Der Adapter prüft den gewählten Schlüssel vor dem Erstellen und vor dem Bereitstellen des Scopes. Er akzeptiert `undefined` und Werte mit einer aufrufbaren Methode `dispose()`. Andere Werte bleiben erhalten und führen zu einem Fehler, der den Schlüssel nennt. Hat die Factory bereits einen Scope erstellt, gibt der Adapter ihn wie bei einer fehlgeschlagenen Bereitstellung frei und meldet dann die Kollision. Verwende für diese Freigabe das Argument `scope` von `disposeScope`. Im Kontext steht weiterhin der ursprüngliche Wert.

## Optionen

| Option | Standard | Beschreibung |
|---|---|---|
| `container` | erforderlich | Root-Container. Diese Middleware gibt ihn nie frei. |
| `key` | `'di'` | Schlüssel im Framework-Kontext. |
| `createScope` | `root.createScope()` | Eigene Erstellung des Request-Scopes. |
| `setupScope` | keiner | Nach Erstellung, vor den nachfolgenden Handlern. |
| `disposeScope` | `scope.dispose()` | Eigene Freigabe. |
| `autoDispose` | `true` | `false` oder ein Prädikat mit Ergebnis `false` überträgt die Verantwortung an die Anwendung. |
| `onDisposeError` | `ctx.app.emit('error')` | Empfänger für Freigabefehler. |

`setupScope` kann den neuen Scope aus `ctx.state[key]` lesen. Andere Zustandsfelder und Kontexterweiterungen behalten ihre Typen.

## Streaming

Normale Koa-Stream-Bodies benötigen keinen Skip. Der Adapter wartet auf `finish` oder `close`.

Nutze `skipInferdiDispose(ctx)` nur, wenn die Anwendung den Scope absichtlich über die HTTP-Antwort hinaus benötigt, etwa für Hintergrundarbeit:

```ts
import { skipInferdiDispose } from '@inferdi/koa'

app.use(async (ctx) => {
  skipInferdiDispose(ctx)
  const scope = ctx.state.di

  queue.add(async () => {
    try {
      await scope.get('jobs').run()
    } finally {
      await scope.dispose()
    }
  })

  ctx.body = { status: 'queued' }
})
```

Ein beobachteter Fehler in nachgelagerter Middleware übergeht den Skip bei automatischer Freigabe. Mit `autoDispose: false` besitzt die Anwendung den Scope nach der Übergabe.

Ein einziger Aufruf von `skipInferdiDispose(ctx)` gilt für alle InferDI-Middleware-Instanzen dieser Anfrage, auch mit unterschiedlichen State-Schlüsseln. Die Anwendung muss jeden behaltenen Scope freigeben.

Freigabe-Hooks mit demselben Schlüssel laufen nacheinander. Jeder sieht bis zu seinem Abschluss seinen eigenen Scope. Danach wird der vorherige Wert wiederhergestellt. Prüfe bei dynamischen Schlüsseln vor der Auflösung, ob der Scope vorhanden ist.

Synchrone Freigabe-Hooks laufen im Antwortereignis. Der vorherige Wert wird sofort wiederhergestellt, sofern kein Hook ein Promise zurückgibt.
