# Fastify Adapter

[`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) is a Fastify v5 plugin. In scoped mode it exposes the root as `app.di`, creates one request scope in `onRequest`, exposes it as `request.di`, and registers cleanup in `onResponse`.

## Install

```bash
pnpm add @inferdi/inferdi @inferdi/fastify fastify@^5
```

```ts
import Fastify, { type FastifyRequest } from 'fastify'
import { Container } from '@inferdi/inferdi'
import { inferdiFastify } from '@inferdi/fastify'
```

## Request Scope

Publish your concrete container types with module augmentation:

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

Fastify's `app.register` cannot infer the plugin generics deeply enough for inline hooks, so annotate hook parameters when you need concrete scope types.

## Options

| Option               | Default              | Description                                                           |
|----------------------|----------------------|-----------------------------------------------------------------------|
| `container`          | required             | Root container exposed as `app.di`.                                   |
| `scopePerRequest`    | `true`               | Set `false` for root-only mode.                                       |
| `createScope`        | `root.createScope()` | Custom request scope creation. May be async.                          |
| `setupScope`         | none                 | Runs after creation and before exposure. May be async.                |
| `disposeScope`       | `scope.dispose()`    | Custom disposal. May be sync or async.                                |
| `autoDispose`        | `true`               | `false` or predicate `false` transfers ownership to application code. |
| `disposeRootOnClose` | `false`              | Dispose root during `fastify.close()`.                                |
| `onDisposeError`     | `request.log.error`  | Sink for request-scope disposal failures.                             |

## Root-Only Mode

Use root-only mode when handlers only need singleton services:

```ts
await app.register(inferdiFastify, {
  container: root,
  scopePerRequest: false,
})

app.get('/health', async function () {
  return this.di.get('health').check()
})
```

Root-only mode installs no request decoration and no request lifecycle hooks.

## Lifecycle Notes

- `request.di` is exposed only after setup succeeds.
- Setup failure disposes the half-built scope and surfaces only the original setup error.
- Cleanup hooks observe `request.di` while they run.
- An error observed by the adapter overrides `skipInferdiDispose`. The `autoDispose` policy still applies.
- If the client disconnects before the native response finishes, its `close` event triggers cleanup. When setup is still pending, the adapter releases the scope once setup settles without handing it to the route.
- Root disposal errors propagate through `fastify.close()` only when `disposeRootOnClose` is enabled.

If the connection has already closed when the plugin runs, it skips creation. With `disposeRootOnClose: true`, shutdown waits for pending creation, setup and automatic cleanup, including error reporting. The application must finish work with manually retained scopes before closing the root.

### How to keep `onResponse` errors from blocking cleanup {#response-hook-errors}

Earlier shared and inherited `onResponse` hooks must continue the chain. A throw, rejection or `done(error)` can prevent cleanup. With `disposeRootOnClose: true`, `app.close()` can then wait indefinitely. Neither socket close after a completed write nor `await reply` proves that hooks have finished.

Handle errors inside each hook, including failures of the logger. Let async hooks resolve normally. In callback hooks call `done()` exactly once without an error. Keep these styles separate. If Fastify skips the cleanup hook, `onDisposeError` never receives the earlier error.

### Manual ownership

For a single successful request, call `skipInferdiDispose(request)` before sending the response. A client abort after handoff respects the skip. For all requests, `autoDispose: false` transfers ownership at exposure. A predicate must actually run and return `false` to transfer ownership.

Arrange cleanup independently of later response hooks, including for errors and disconnects. Once all work using the scope has finished, call `await scope.dispose()` once in a `finally` block. If retained work can outlive the server, keep `disposeRootOnClose: false` and await all child teardown before disposing the root.
