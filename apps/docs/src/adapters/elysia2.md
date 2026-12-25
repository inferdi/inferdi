# Elysia 2 Adapter

`@inferdi/elysia2` connects InferDI to Elysia `^2.0.0-rc.7`. It creates a scope after input validation, exposes it as `di.scope`, and uses Elysia’s `defer` hook for cleanup. For Elysia `^1.4.20`, use the [Elysia 1 adapter (`@inferdi/elysia`)](./elysia).

## Install

Requires InferDI `^7.0.0`, the peer `elysia@^2.0.0-rc.7`, and TypeScript 5.7+. The minimum Node.js version is 22.18. For a Node HTTP server, use the tested `@elysia/node@2.0.0-rc.2` adapter. The plugin was also tested on Bun 1.4.5. Verified with RC.7, RC.9–RC.13.

```bash
pnpm add @inferdi/inferdi@^7.0.2 @inferdi/elysia2@^7.0.2 elysia@^2.0.0-rc.7
# For a Node HTTP server
pnpm add @elysia/node@2.0.0-rc.2
```

## Request scope

Register routes after `.use(inferdiElysia(...))`. In this example the route validates the `x-user-id` header and the JSON body before the plugin creates the request scope or runs `setupScope`. A request rejected by input validation skips both callbacks.

<<< ../../snippets/elysia2.ts#request-scope

`createScope(parent, context)` supplies the declared input from the request header. The callbacks receive the general Elysia request context. Elysia infers the types of the route’s schema in the handler, including `body.quantity`. The handler’s `di.scope` is the exact instance returned by `createScope`, with the scoped service prepared in `setupScope`. The separate `setupValidatedScope` hook belongs to the Elysia 1 adapter.

The plugin runs after validation. A schema can replace an entire field, so narrow `body`, `query`, `params` and `headers` from `unknown` in scope hooks. Route handlers keep the inferred schema types.

## Root-only mode and custom keys

With `scopePerRequest: false`, `di.scope` is the exact root container passed to the plugin. The application owns the root and disposes it at shutdown. The plugin installs no request lifecycle hooks in this mode, and the scoped-only options are unavailable.

<<< ../../snippets/elysia2.ts#root-only

Set `key: 'appDI'` to use `appDI.scope` in either mode. This example reuses the root above.

<<< ../../snippets/elysia2.ts#custom-key

A single string literal gives a required slot. A finite union of string literals exposes one optional slot per possible key. Check that the selected slot exists before reading `.scope`. The typed API rejects broad `string`, open template-literal patterns, symbols, and reserved names. Reserved names include native fields such as `body`, `defer`, and `contentType`, cleanup fields `phase` and `error`, internal names such as `_arf`, prototype keys, and names starting with `~`.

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

`createScope(parent, context)`, `setupScope(scope, context)`, `disposeScope(scope, context)`, the `autoDispose(context)` predicate, and `onDisposeError(error, context)` can run synchronously or return a Promise. The last three receive a cleanup context with `request`, `phase` (`'setup'`, `'error'`, or `'afterResponse'`), the original error or abort reason when available, and this plugin instance’s slot under its configured key.

If the disposal predicate fails, the adapter reports the failure and attempts disposal. Cleanup failures go to `onDisposeError` or to `console.error` if no handler is configured. If the handler fails, the fallback logs both failures. The original request error and the response are preserved.

## Lifecycle and ownership

The adapter uses Elysia’s `defer` to release its request scope. If setup fails or the adapter observes an abort before handoff, it disposes any scope it has already created, even in manual mode. After handoff, `autoDispose` and `skipInferdiDispose(context)` govern disposal. Skip applies to every instance of this adapter in the same Elysia invocation.

An error observed by the adapter’s `onError` overrides skip, while `autoDispose` still applies. An earlier `onError` can return a response before the adapter observes the error, in which case skip still applies.

## Streaming and manual disposal {#streaming}

On rc.7, `defer` waits for normal completion of generators, server-sent events (SSE), and directly returned `ReadableStream` values. It can run earlier for `Response(stream)`, `bytes()`, and streams introduced by `mapResponse`. On client disconnect, cleanup can also run before a generator suspended at `await` resumes. Take ownership if work that uses the scope can continue past Elysia’s cleanup point. See [Elysia issue #2065](https://github.com/elysiajs/elysia/issues/2065) for the response-wrapped stream behavior.

This example constructs the response before calling `skipInferdiDispose(context)`. One release operation handles end of stream, read errors, reader cancellation, and the request’s abort signal. The example source reads synchronously. With an async source, stop it and wait for any in-flight operations to settle before disposing the scope on each terminal path.

<<< ../../snippets/elysia2-stream.ts#manual-stream
