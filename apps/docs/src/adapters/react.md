# React

`@inferdi/react` lets React consume containers. `@inferdi/react/scopes` lets React own containers.

## Install

```bash
pnpm add @inferdi/inferdi @inferdi/react react@^19.2.0
```

React `19.2.0` or newer in the React 19 line is required. The adapter does not import `react-dom`, so applications keep control of their renderer. Node.js 16+ for classic SSR. TypeScript 5.2+. The managed scope provider uses React’s `useEffectEvent`, available since React 19.2.

When installing from JSR, React is a regular dependency because [JSR does not support peer dependencies](https://github.com/jsr-io/jsr/issues/880). Changing React versions can leave a second copy installed, causing `Invalid hook call`. With pnpm 10, set `pnpm.overrides` in the root `package.json` to the React version used by your application (and matching `react-dom`).

```json
{
  "pnpm": {
    "overrides": {
      "react": "19.2.8"
    }
  }
}
```

Run `pnpm install` after updating the override.

## Bind an exact container type

Declare bindings at module scope. Each call owns one React context and one exact InferDI graph type-state.

<<< ../../snippets/react.tsx#binding

A binding for a root with missing scope inputs cannot accept a refined child scope. Create a separate binding from the exact return type of the function that supplies those inputs.

## External providers

`Provider` exposes a caller-owned container and never disposes it. Use it for application roots, server-created request scopes and test fixtures.

<<< ../../snippets/react.tsx#external

Replacing `container` follows ordinary React context semantics. Nested providers select the nearest container. Bootstrap or request code owns disposal after unmount or stream completion.

## Service hooks and Suspense

`useService` accepts ready singleton and scoped synchronous keys. `useAsyncService` and `useAsyncServices` accept ready declarative async or mixed sync/async keys and pass stable cached Promises to React `use`.

<<< ../../snippets/react.tsx#async

The tuple hook starts all services before the first suspension. Rejected services reach the nearest Error Boundary. Transient keys are rejected because render retries could allocate instances that React cannot own; resolve them in an event or Effect instead.

## Server rendering

For full classic SSR, let the HTTP handler own an exact refined request scope:

<<< ../../snippets/react.tsx#ssr

The HTTP integration must abort rendering and dispose the scope after the stream completes or disconnects. Containers are not serialized into HTML. React Server Components and Next.js-specific lifecycle helpers are outside this package.

For transactional preparation, create and initialize the scope in application code. Pass the ready scope to the ordinary `Provider` and dispose it when your application finishes using it.

## Managed child scopes

Import `inferdiReactScope` when a client subtree should own its scope. Supply a synchronous factory. `ScopeProvider` creates the scope in a committed Effect and calls `scope.dispose()` on replacement or unmount.

<<< ../../snippets/react.tsx#managed

There is no disposal opt-out. If work must outlive the component, create and own the scope outside React and pass it to `Provider`.

## Identity and teardown

The parent container object and `scopeKey` define a managed generation. `input` is a payload snapshot read when that generation actually starts. Changing only `input` does not recreate or update the scope.

When `scopeKey` changes, the same provider shows its fallback while the old scope disposes. React’s `key` remounts the provider with a separate queue.

Managed descendants finish disposal before their ancestor. Queued generations that become stale are skipped. The generation that starts reads the latest committed `input`.

## Strict Mode and Activity

The adapter creates no scope during render, lazy state initialization or module evaluation. Strict Mode Effect replay creates distinct generations and waits for disposal of the first before creating the second.

React `Activity` hiding disconnects Effects and ends the managed generation even though React retains component state. Revealing it creates a fresh generation. Put an external `Provider` outside that boundary when the scope must survive hiding.

Managed Effects do not run on the server. `ScopeProvider` renders its fallback on the server and during the first hydration render, then creates the scope after the client commit.

A shallow copy of a binding retains the same `useContainer` function and participates in the same disposal order. Managed children finish cleanup before their parent. An external `Provider` leaves ownership with the caller.

## Errors

A factory error reaches the nearest Error Boundary. Disposal failures go to the synchronous `onDisposeError` sink or to `console.error`. To start asynchronous telemetry, write `void reportCleanupError(error)` in the sink.
