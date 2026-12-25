# Elysia Adapter

[`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) is an Elysia `^1.4.20` plugin. In scoped mode it creates one request scope, exposes it on Elysia context, keeps it available for user error handlers, and disposes it from `onAfterResponse`.

For Elysia `^2.0.0-rc.7`, use the [Elysia 2 adapter (`@inferdi/elysia2`)](./elysia2).

## Install

```bash
pnpm add @inferdi/inferdi @inferdi/elysia 'elysia@^1.4.20'
```

```ts
import { Elysia } from 'elysia'
import { Container } from '@inferdi/inferdi'
import { inferdiElysia } from '@inferdi/elysia'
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
  .registerValue('health', { check: () => ({ status: 'ok' }) })
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('users', Users, ['request'], 'scoped')

const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    createScope: (_root, { request }) => root.createScope({
      request: {
        requestId: crypto.randomUUID(),
        userId: request.headers.get('x-user-id') ?? undefined
      }
    })
  }))
  .get('/users/:id', ({ di, params }) =>
    di.get('users').profile(params.id),
  )
```

For a custom context key:

```ts
const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    key: 'container',
    createScope: (_root, { request }) => root.createScope({
      request: {
        requestId: crypto.randomUUID(),
        userId: request.headers.get('x-user-id') ?? undefined
      }
    })
  }))
  .get('/users/:id', ({ container, params }) =>
    container.get('users').profile(params.id),
  )
```

Routes must be registered after `.use(inferdiElysia(...))` in the typed Elysia chain.

## Options

| Option                | Default              | Description                                       |
|-----------------------|----------------------|---------------------------------------------------|
| `container`           | required             | Root container.                                   |
| `key`                 | `'di'`               | Elysia context key.                               |
| `scopePerRequest`     | `true`               | Set `false` for root-only mode.                   |
| `createScope`         | `root.createScope()` | Custom request scope creation.                    |
| `setupScope`          | none                 | Runs after creation and before validation.        |
| `setupValidatedScope` | none                 | Runs after Elysia validation.                     |
| `disposeScope`        | `scope.dispose()`    | Custom disposal.                                  |
| `autoDispose`         | `true`               | `false` or predicate `false` transfers ownership. |
| `onDisposeError`      | `console.error`      | Cleanup failure sink.                             |

`InferdiElysiaOptions<typeof root>` defaults to `di`. For a custom literal key with a refined scope, specify both types in the options and pass those options to `inferdiElysia`.

## Root-Only Mode

```ts
const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    scopePerRequest: false,
  }))
  .get('/health', ({ di }) => di.get('health').check())
```

Root-only mode exposes the root container and installs no request-scope lifecycle hooks. Scoped-only options are statically rejected.

## Lifecycle Notes

Cleanup is lifecycle-bound to `onAfterResponse`. If Elysia never reaches that hook, the adapter cannot release resources held by the request scope. The per-request bookkeeping is weakly held, but resource disposal requires the lifecycle hook to run. For a route or validation error, `onError` records the failure and `onAfterResponse` runs cleanup. The error overrides `skipInferdiDispose`, while `autoDispose` still applies.

Use `setupScope` for values needed before validation. Use `setupValidatedScope` for values derived from validated body, query, params, headers, or cookies.

## Streaming

Elysia can produce a streaming `Response` before the stream drains. If scoped services are used after the route returns, call `skipInferdiDispose(context)` and dispose the scope yourself.

```ts
import { skipInferdiDispose } from '@inferdi/elysia'

app.get('/events', (context) => {
  skipInferdiDispose(context)

  const scope = context.di
  const events = scope.get('events')

  return new Response(new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder()

      try {
        for await (const event of events.subscribe()) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
        }
      } finally {
        await scope.dispose()
      }
    },
  }))
})
```

A failure in either setup hook closes the unfinished scope before application error handling, including with manual disposal configured. In validated setup each plugin sees its own scope, even when keys coincide. A single literal key guarantees the slot. Dynamic keys expose optional slots. Choose a key outside Elysia’s context fields and the reserved keys `phase`, `error`, `__proto__`, `constructor` and `prototype`. Register the plugin before a response-producing `onError` so it can observe route errors that override skip.

Use TypeScript 5.4 or later for Elysia’s native route inference.

In `createScope` and `setupScope`, route params may be absent and schema defaults can already be present. In `setupValidatedScope`, narrow `body`, `query`, `params` and `headers` from `unknown`. A schema can replace the whole value. AOT can skip unused parsers, including cookies. Use `context.request.headers` for raw headers.

With `aot: false`, Elysia 1.4.20 and 1.4.32 can run `onAfterResponse` while an async `onError` is still awaiting work. The scope may already be closed when the handler resumes. Use AOT or copy the data you need before awaiting.
