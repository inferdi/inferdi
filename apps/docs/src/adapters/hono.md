# Hono Adapter

[`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono) is middleware for Hono v4 and v5. It creates one request scope per middleware invocation, exposes it through Hono context variables, and disposes it after the bounded route pipeline completes.

## Install

```bash
pnpm add @inferdi/inferdi@7 @inferdi/hono@7 hono
```

For Hono 4, install `hono@^4` instead. For JSR, use `jsr:@inferdi/hono` with Hono 4 and `jsr:@inferdi/hono/v5` with Hono 5. On Node.js, Hono 5 requires version 22.12 or later. Hono 4 requires version 16.9 or later with host-provided Fetch APIs.

TypeScript 5.2+ works with `skipLibCheck`. Full checking of current Hono declarations requires TypeScript 5.7+. Use `moduleResolution: Bundler`, `Node16` or `NodeNext` for ESM. For CommonJS with Hono 5, use TypeScript 5.8+ and `module: NodeNext`.

```ts
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { Container } from '@inferdi/inferdi'
import { inferdiHono, type InferdiHonoScopeEnv } from '@inferdi/hono'
```

## Request Scope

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

`c.get('di')` is equivalent to `c.var.di`.

## Custom Key

Use `requestScope` when upstream middleware already uses `di`. Both values keep their own types in the handler.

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

The adapter checks the selected key before creating a scope and again before exposing it. It accepts `undefined` or a value with a callable `dispose()`. Any other value produces a key-specific error and stays in place. If a factory has already created a scope, the adapter disposes it through the exposure-failure path before reporting the collision. For that cleanup, use the `scope` argument to `disposeScope`. The context still holds the upstream value.

The adapter does not globally augment Hono's `ContextVariableMap`, so missing middleware remains visible to TypeScript.

## Options

| Option           | Default              | Description                                        |
|------------------|----------------------|----------------------------------------------------|
| `container`      | required             | Root container. Never disposed by this middleware. |
| `key`            | `'di'`               | Context variable key.                              |
| `createScope`    | `root.createScope()` | Custom request scope creation.                     |
| `setupScope`     | none                 | Runs after creation and before route handlers.     |
| `disposeScope`   | `scope.dispose()`    | Custom disposal.                                   |
| `autoDispose`    | `true`               | `false` or predicate `false` transfers ownership.  |
| `onDisposeError` | `console.error`      | Cleanup failure sink.                              |

`InferdiHonoOptions<typeof root>` defaults to the Hono `Env` and the `di` key. In `createScope`, the context still has its upstream variables. In `setupScope`, `c.var[key]` is the newly exposed scope. Use a different key if your upstream Hono environment already declares an incompatible type for that slot.

## Streaming

Hono streaming helpers can return a `Response` before the stream callback finishes. Call `skipInferdiDispose(c)` and dispose the scope from the stream lifecycle.

The example assumes an `events` service with `subscribe()` is registered in the graph.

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

A route error the adapter observes overrides a skip, while `autoDispose` still applies. A skip covers every InferDI middleware instance on the same Hono context. Dispose each retained scope at your own completion boundary.

Hono 4 propagates thrown non-Error values out of the request. Hono 5 passes an `Error` to `onError`, with the original value in `error.cause`. The same scope ownership rules apply in both versions.

A single literal key gives a required slot. With a union, broad string or template-pattern key, check the optional slot before use. If you use `@hono/node-server`, follow that package’s Node.js requirements.
