# Fastify-Adapter

[`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) ist ein Plugin für Fastify v5. Im Scope-Modus stellt es den Root als `app.di` bereit, erstellt in `onRequest` einen Request-Scope, veröffentlicht ihn als `request.di` und registriert einen `onResponse`-Hook zur Freigabe.

## Installation

```bash
pnpm add @inferdi/inferdi @inferdi/fastify fastify@^5
```

```ts
import Fastify, { type FastifyRequest } from 'fastify'
import { Container } from '@inferdi/inferdi'
import { inferdiFastify } from '@inferdi/fastify'
```

## Request-Scope

Mache deine konkreten Containertypen per Modulerweiterung verfügbar:

```ts
type RequestContext = {
  requestId: string
  ip: string
}

class Users {
  constructor(readonly request: RequestContext) {}

  profile(id: string) {
    return { id, requestId: this.request.requestId }
  }
}

const root = new Container()
  .registerValue('health', { check: () => ({ status: 'ok' }) })
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('users', Users, ['request'], 'scoped')
const app = Fastify()

type RootContainer = typeof root
const openRequestScope = (request: FastifyRequest) => root.createScope({
  request: {
    requestId: request.id,
    ip: request.ip
  }
})
type RequestContainer = ReturnType<typeof openRequestScope>

declare module 'fastify' {
  interface FastifyInstance {
    di: RootContainer
  }

  interface FastifyRequest {
    di: RequestContainer
  }
}

await app.register(inferdiFastify, {
  container: root,
  createScope: (_root: RootContainer, request: FastifyRequest) => openRequestScope(request),
  disposeRootOnClose: true
})

app.get('/users/:id', async (request) => {
  const { id } = request.params as { id: string }
  return request.di.get('users').profile(id)
})
```

Fastifys `app.register` kann die Plugin-Generics für Inline-Hooks nicht tief genug ableiten. Annotiere Hook-Parameter, wenn du konkrete Scope-Typen benötigst.

## Optionen

| Option | Standard | Beschreibung |
|---|---|---|
| `container` | erforderlich | Root-Container, verfügbar als `app.di`. |
| `scopePerRequest` | `true` | Mit `false` nur den Root bereitstellen. |
| `createScope` | `root.createScope()` | Eigene Erstellung des Request-Scopes. Darf asynchron sein. |
| `setupScope` | keiner | Nach Erstellung und vor Veröffentlichung; darf asynchron sein. |
| `disposeScope` | `scope.dispose()` | Eigene Freigabe. Synchron oder asynchron. |
| `autoDispose` | `true` | `false` oder ein Prädikat mit Ergebnis `false` überträgt die Verantwortung an die Anwendung. |
| `disposeRootOnClose` | `false` | Root bei `fastify.close()` freigeben. |
| `onDisposeError` | `request.log.error` | Empfänger für Freigabefehler. |

## Nur den Root verwenden

Wenn Handler nur Singletons benötigen, nutze den Root-Modus:

```ts
await app.register(inferdiFastify, {
  container: root,
  scopePerRequest: false,
})

app.get('/health', async function () {
  return this.di.get('health').check()
})
```

Dieser Modus installiert weder Request-Dekorationen noch Request-Lebenszyklushooks.

## Hinweise zum Lebenszyklus

- `request.di` wird erst nach erfolgreichem Setup bereitgestellt.
- Bei Setup-Fehlern wird der teilweise aufgebaute Scope freigegeben und nur der ursprüngliche Setup-Fehler weitergereicht.
- Freigabehooks können während ihrer Ausführung auf `request.di` zugreifen.
- Bei einem erkannten Anfragefehler ignoriert der Adapter `skipInferdiDispose`. Die Regel `autoDispose` gilt weiterhin.
- Bricht der Client vor Abschluss der Antwort ab, löst das Ereignis `close` der nativen Antwort die Freigabe aus. Läuft das Setup noch, gibt der Adapter den Scope danach frei, ohne ihn an die Route zu übergeben.
- Root-Freigabefehler werden nur bei aktiviertem `disposeRootOnClose` durch `fastify.close()` weitergegeben.

Ist die Verbindung beim Start des Plugins bereits geschlossen, entsteht kein Scope. Mit `disposeRootOnClose: true` wartet der Server auf Erstellung, Einrichtung und automatische Freigabe einschließlich Fehlerbehandlung. Beenden Sie Arbeiten mit manuell verwalteten Scopes vor der Freigabe des Root-Containers.

### So verhindern Sie, dass Fehler in `onResponse` die Freigabe blockieren {#response-hook-errors}

Frühere gemeinsame und geerbte `onResponse`-Hooks müssen die Kette fortsetzen. Eine Ausnahme, ein abgelehntes Promise oder `done(error)` kann die Freigabe verhindern. Mit `disposeRootOnClose: true` kann `app.close()` dann unbegrenzt warten. Weder der Verbindungsschluss nach dem Versand noch `await reply` belegen, dass die Hooks fertig sind.

Behandeln Sie Fehler einschließlich Loggerfehlern im jeweiligen Hook. Lassen Sie asynchrone Hooks erfolgreich enden. Rufen Sie in Callback-Hooks genau einmal `done()` ohne Fehler auf. Kombinieren Sie beide Stile nicht. Überspringt Fastify den Freigabe-Hook, erhält `onDisposeError` den Fehler des vorherigen Hooks nicht.

### Manuelle Freigabe

Rufen Sie für eine einzelne erfolgreiche Anfrage vor dem Versand `skipInferdiDispose(request)` auf. Ein Verbindungsabbruch nach der Übergabe respektiert diese Wahl. Mit `autoDispose: false` übernimmt die Anwendung jeden Scope bei der Bereitstellung. Ein Prädikat überträgt die Verantwortung nur, wenn es ausgeführt wird und `false` liefert.

Sichern Sie die Freigabe auch bei Fehlern und Abbrüchen unabhängig von späteren Antwort-Hooks. Führen Sie nach der letzten Nutzung einmal `await scope.dispose()` in `finally` aus. Kann die Arbeit nach dem Herunterfahren weiterlaufen, behalten Sie `disposeRootOnClose: false` bei und geben Sie den Root erst nach allen untergeordneten Scopes frei.
