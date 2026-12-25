# Framework Adapters

InferDI adapters connect exact container types to framework lifecycle boundaries. HTTP adapters create one request scope and expose it at the framework-native location. The React adapter provides typed contexts and can own a client-created child scope.

Adapters manage request-scope lifecycle. The core package stays zero-dependency and does not add decorators, controller scanning, handler parameter injection, or route discovery.

## Packages

| Package                                                                             | Framework  | Scope location | Root-only mode |
|-------------------------------------------------------------------------------------|------------|----------------|----------------|
| [`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) | Fastify v5 | `request.di`   | yes            |
| [`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono)       | Hono v4/v5    | `c.var.di`     | no             |
| [`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa)         | Koa v3     | `ctx.state.di` | no             |
| [`@inferdi/express`](https://github.com/inferdi/inferdi/tree/main/packages/express) | Express 5  | `req.di`       | no             |
| [`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) | [Elysia 1](./elysia) `^1.4.20` | `context.di` | yes |
| `@inferdi/elysia2` | [Elysia 2](./elysia2) `^2.0.0-rc.7` | `context.di.scope` | yes |
| [`@inferdi/react`](https://github.com/inferdi/inferdi/tree/main/packages/react)     | React 19.2+   | React context  | external `Provider` |

React uses a component lifecycle rather than the request lifecycle below. Its external `Provider` never disposes its container; its managed `ScopeProvider` creates after commit and always disposes its child scope. See the [React adapter](./react).

## Common Lifecycle Contract

The normal request lifecycle in scoped mode has four steps.

1. **Create** the scope from the root container (`createScope`, default `root.createScope()`). Elysia 2 creates it only after input validation succeeds.
2. **Set up** the scope with `setupScope` when additional initialization is needed before handlers run. It may be async. Hono, Koa, and Express set the context field before `setupScope`. Both Elysia adapters expose the scope after `setupScope`. Elysia 1 runs setup before validation, and Elysia 2 runs it after validation. Fastify sets `request.di` after setup succeeds and makes it available temporarily to cleanup hooks if setup fails.
3. **Handle** the request. Route handlers use the exposed scope. Error handlers can use it when the framework exposes the scope to them.
4. **Dispose** the scope at the framework's safe completion point (`disposeScope`, default `scope.dispose()`), unless ownership was transferred.

The default scope type describes `root.createScope()` without inputs. If a structural root has ambiguous overloads, pass `createScope: root => root.createScope()` or supply the required inputs there. For named options, pass `key` whenever its type excludes `di`. Wrap an overloaded factory in a single call such as `createScope: (root, ctx) => open(root, ctx)` before annotating options. A type annotation can hide its overloads.

If setup depends on inputs supplied by a factory, make `createScope` required in the options you pass. An optional factory allows a call to `root.createScope()` without those inputs.

### Shared options

| Option                    | Default              | Purpose                                                                                                                     |
|---------------------------|----------------------|-----------------------------------------------------------------------------------------------------------------------------|
| `container`               | required             | Root container exposed to the app. Adapters never dispose it (except Fastify's opt-in `disposeRootOnClose`).                |
| `createScope`             | `root.createScope()` | Build the per-request scope. Pass declared request inputs here. May be async.                                               |
| `setupScope`              | none                 | Run additional initialization before handlers. May be async.                                                                |
| `disposeScope`            | `scope.dispose()`    | Custom teardown. May be sync or async.                                                                                      |
| `autoDispose`             | `true`               | `false`, or a predicate returning `false`, hands disposal to your code.                                                     |
| `onDisposeError`          | per-adapter sink     | Receives request-scope disposal failures: Fastify `request.log.error`, Koa `ctx.app.emit('error')`, others `console.error`. |
| `skipInferdiDispose(...)` | —                    | Marks one request as application-owned for streaming or background work.                                                    |

### Error and ownership rules

- **Setup failure surfaces only the original error.** If `setupScope` throws, the adapter disposes the half-built scope and re-raises that error. A teardown failure during this cleanup goes to `onDisposeError` (or the sink) and is never aggregated into the surfaced error.
- **An observed route error overrides skip.** `autoDispose` still applies. Express cannot see handled route errors. In both Elysia versions, an earlier `onError` that returns a response can also prevent the adapter from observing the error. In those cases the skip remains effective.
- **The application can take ownership after handoff.** With `autoDispose: false`, a predicate returning `false`, or an effective `skipInferdiDispose`, application code disposes the scope at its own completion point. Elysia 2 releases an already-created scope if it observes an abort before handoff, even in manual mode.
- **Cleanup errors after a response is produced are routed to the sink and swallowed.** The response is already sent, so a late teardown failure can never corrupt it.

## Important Differences

| Adapter | Difference                                                                                                                                    |
|---------|-----------------------------------------------------------------------------------------------------------------------------------------------|
| Fastify | Automatic cleanup after a completed response requires the chain to reach [InferDI’s `onResponse` hook](./fastify#response-hook-errors). An interruption can also block opt-in root shutdown. |
| Hono    | Disposes after `await next()`; streaming helpers can return before stream work finishes, so streaming routes often need `skipInferdiDispose`. |
| Koa     | Waits for Node response `finish` or `close`, so normal stream bodies do not need a skip.                                                      |
| Express | Cannot detect a handled downstream route error from callback middleware; a skipped failed request remains application-owned.                  |
| Elysia 1  | Cleanup is bound to `onAfterResponse`; if that hook is never reached, resources held by the scope cannot be released by the adapter.          |
| Elysia 2 | Uses `defer` after handoff. Some response wrappers can outlive cleanup, and a disconnect can release the scope before a suspended generator resumes. See [streaming and manual disposal](./elysia2#streaming). |
