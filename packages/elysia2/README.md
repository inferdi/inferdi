# @inferdi/elysia2

<div align="center">
<img src="https://raw.githubusercontent.com/inferdi/inferdi/main/assets/logo.png" alt="InferDI" width="150" height="150" />

Typed InferDI request scopes for Elysia 2, created after input validation.

[![npm version](https://img.shields.io/npm/v/@inferdi/elysia2)](https://www.npmjs.com/package/@inferdi/elysia2)
[![JSR](https://jsr.io/badges/@inferdi/elysia2)](https://jsr.io/@inferdi/elysia2)
[![License](https://img.shields.io/npm/l/@inferdi/elysia2.svg)](https://github.com/inferdi/inferdi/blob/main/LICENSE)

[Get started](https://inferdi.com/adapters/elysia2) · [InferDI](https://inferdi.com) · [All integrations](https://inferdi.com/adapters/)

**Read the docs in your language**

[English](https://inferdi.com/adapters/elysia2) · [中文](https://inferdi.com/zh/adapters/elysia2) · [日本語](https://inferdi.com/ja/adapters/elysia2) · [Español](https://inferdi.com/es/adapters/elysia2) · [Русский](https://inferdi.com/ru/adapters/elysia2) · [Deutsch](https://inferdi.com/de/adapters/elysia2) · [Français](https://inferdi.com/fr/adapters/elysia2)

</div>

`@inferdi/elysia2` connects InferDI’s compiler-checked graph to Elysia `2.0.0-rc.7`. Routes access the exact request scope or application-owned root container through `di.scope`.

For [Elysia 1](https://inferdi.com/adapters/elysia) `^1.4.20`, use [`@inferdi/elysia`](https://www.npmjs.com/package/@inferdi/elysia).

## Get started

Requires InferDI `^7.0.0`, the exact peer `elysia@2.0.0-rc.7`, and TypeScript 5.7+. The minimum Node.js version is 22.18. For a Node HTTP server, use the tested `@elysia/node@2.0.0-rc.2` adapter. The plugin was also tested on Bun 1.4.5.

```bash
pnpm add @inferdi/inferdi@^7.0.0 @inferdi/elysia2@^7.0.0 elysia@2.0.0-rc.7
# For a Node HTTP server
pnpm add @elysia/node@2.0.0-rc.2
```

### Request scope

Register routes after the plugin. Elysia validates the header and body, then the adapter creates the request scope and invokes `setupScope`. If input validation rejects the request, neither callback runs. The callbacks receive the general request context, and Elysia infers the route schema types in the handler.

```ts
import { Container } from '@inferdi/inferdi'
import { inferdiElysia } from '@inferdi/elysia2'
import { Elysia, t } from 'elysia'

class Orders {
  constructor(private readonly request: { userId: string }) {}

  create(quantity: number) {
    return { userId: this.request.userId, quantity }
  }
}

const root = new Container()
  .declareScopeInputs<{ request: { userId: string } }>()
  .registerClass('orders', Orders, ['request'], 'scoped')

export const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    createScope: (parent, context) => {
      const userId = context.request.headers.get('x-user-id')
      if (userId === null) throw new Error('Missing x-user-id')
      return parent.createScope({ request: { userId } })
    },
    setupScope: (scope) => {
      scope.get('orders')
    }
  }))
  .post('/orders', {
    headers: t.Object({ 'x-user-id': t.String({ minLength: 1 }) }),
    body: t.Object({ quantity: t.Integer({ minimum: 1 }) })
  }, ({ di, body }) => di.scope.get('orders').create(body.quantity))
```

### Root-only mode

Set `scopePerRequest: false` to expose the exact root container as `di.scope`. The app owns the root and disposes it at shutdown. The plugin installs no request lifecycle hooks, and scoped-only options are unavailable. In either mode, `key: 'appDI'` moves the binding to `appDI.scope`.

A single literal key, including `''`, gives a required slot. A finite union gives optional slots. Native context fields, `__proto__`, `constructor`, `prototype` and names starting with `~` are reserved. [Custom key rules](https://inferdi.com/adapters/elysia2#root-only-mode-and-custom-keys)

```ts
// Import Elysia, Container and inferdiElysia as in the request-scope example.
const serviceRoot = new Container().registerValue('health', { status: 'ok' })

export const rootOnlyApp = new Elysia()
  .use(inferdiElysia({ container: serviceRoot, scopePerRequest: false }))
  .get('/health', ({ di }) => di.scope.get('health'))
```

## Options

| Option | Default | Purpose |
| --- | --- | --- |
| `container` | Required | Application-owned root container. |
| `key` | `'di'` | Context slot that holds `.scope`. |
| `scopePerRequest` | `true` | Set to `false` for root-only mode. |
| `createScope` | `root.createScope()` | Creates the request scope after validation. |
| `setupScope` | None | Initializes the new scope before route handlers run. |
| `disposeScope` | `scope.dispose()` | Releases the request scope. |
| `autoDispose` | `true` | Boolean or cleanup predicate. A value or result of `false` leaves disposal to the application after handoff. |
| `onDisposeError` | `console.error` | Handles cleanup failures. |

The create, setup, and cleanup callbacks and the `autoDispose` predicate can run synchronously or return a Promise. The predicate, `disposeScope`, and `onDisposeError` receive a cleanup context with `request`, `phase` (`'setup'`, `'error'`, or `'afterResponse'`), the original error or abort reason when available, and this plugin instance’s binding under its configured key.

Cleanup failures go to `onDisposeError` or `console.error`. If the handler fails, the fallback logs both failures. If the disposal predicate fails, the adapter reports the failure and attempts disposal. The original request error and the response are preserved.

## Resource ownership

The adapter frees an already-created scope if setup fails or it observes an abort before handoff, even in manual mode. After handoff, the adapter uses Elysia’s `defer` hook. `autoDispose: false`, a predicate returning `false`, or an effective `skipInferdiDispose(context)` leaves cleanup to the application. Skip applies to every adapter instance in the same Elysia invocation. A route error observed by the adapter’s `onError` overrides skip, while `autoDispose` still applies. An earlier `onError` can return a response before the adapter sees the error.

Elysia rc.7 waits for normal completion of generators, SSE, and directly returned `ReadableStream` values before cleanup. `Response(stream)`, `bytes()`, and streams introduced by `mapResponse` can outlive cleanup. A disconnect can release the scope before a suspended generator resumes. If an async source uses an application-owned scope, stop the source and wait for in-flight work before disposing the scope. [See the complete manual stream ownership example](https://inferdi.com/adapters/elysia2#streaming).
