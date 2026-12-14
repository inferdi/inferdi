# Koa Adapter

[`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa) is Koa v3 middleware. It creates one request scope, exposes it as `ctx.state.di`, and disposes it after the Node response finishes or closes.

## Install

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

## Request Scope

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

## Custom State Key

Use `requestScope` when upstream middleware already uses `di`. Both values keep their own types in the handler.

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

The adapter checks the selected key before creating a scope and again before exposing it. It accepts `undefined` or a value with a callable `dispose()`. Any other value produces a key-specific error and stays in place. If a factory has already created a scope, the adapter disposes it through the exposure-failure path before reporting the collision. For that cleanup, use the `scope` argument to `disposeScope`. The context still holds the upstream value.

## Options

| Option           | Default                 | Description                                           |
|------------------|-------------------------|-------------------------------------------------------|
| `container`      | required                | Root container. Never disposed by this middleware.    |
| `key`            | `'di'`                  | Koa state key.                                        |
| `createScope`    | `root.createScope()`    | Custom request scope creation.                        |
| `setupScope`     | none                    | Runs after creation and before downstream middleware. |
| `disposeScope`   | `scope.dispose()`       | Custom disposal.                                      |
| `autoDispose`    | `true`                  | `false` or predicate `false` transfers ownership.     |
| `onDisposeError` | `ctx.app.emit('error')` | Cleanup failure sink.                                 |

`setupScope` can read the new scope from `ctx.state[key]`. The other state fields and custom context properties keep their types.

## Streaming

Normal Koa stream bodies do not need a skip. The adapter waits for `finish` or `close`.

Use `skipInferdiDispose(ctx)` only when application code intentionally keeps the scope beyond the HTTP response boundary, such as background work:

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

An observed downstream error overrides skip when automatic disposal is enabled. With `autoDispose: false`, the application owns the scope after handoff.

A single `skipInferdiDispose(ctx)` call applies to every InferDI middleware instance on that request, including instances with different state keys. Application code must dispose every retained scope.

Cleanup hooks that share a key run serially with their own scope visible until they settle. The previously visible value is restored after cleanup. For dynamic keys, check the optional slot before resolving services. Declare the application state with the scope helper when using Koa’s permissive default index type.

Synchronous cleanup hooks run in the response event. A borrowed slot is restored immediately unless a hook returns a Promise.
