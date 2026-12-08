---
description: "Install InferDI, resolve your first typed service, add request-scoped state, and configure development and production runtime selection."
---

# Quick Start

Build a user directory, resolve it by key, then give each request its own context.

## Install

::: code-group

```bash [pnpm]
pnpm add @inferdi/inferdi
```

```bash [npm]
npm install @inferdi/inferdi
```

```bash [yarn]
yarn add @inferdi/inferdi
```

:::

Use TypeScript 5.2 or newer. For Bun and Deno installation commands, see [Installation](./installation).

## Build the graph

In `quick-start-sync.ts`, register the name map and list its key in the dependency tuple. InferDI passes the map to the `UserDirectory` constructor.

<<< ../../snippets/quick-start-sync.ts#graph

## Resolve a typed service {#resolve-services}

Add these lines to the same file. TypeScript infers `UserDirectory` from the `'users'` key, and the call prints `Ada` when you run the file with your TypeScript toolchain.

<<< ../../snippets/quick-start-sync.ts#resolve

Now try changing the dependency tuple in the registration to `['userName']`. TypeScript flags the registration in your editor or when you run `tsc` because the graph has `'userNames'`.

```ts twoslash
// @errors: 2554
import { Container } from '@inferdi/inferdi'

class UserDirectory {
  constructor(private readonly names: ReadonlyMap<string, string>) {}
}

new Container()
  .registerValue('userNames', new Map([['u1', 'Ada']]))
  .registerClass('users', UserDirectory, ['userName']) // [!code error]
```

Restore `'userNames'` before continuing.

## Share the directory and scope the request {#choose-lifetimes}

Keep `'users'` as a singleton, the default. Repeated reads reuse the same directory, including reads from child scopes. A request ID changes on each request. Declare it as an input and use a `scoped` service to keep one `RequestUsers` instance per request scope.

Save this as `quick-start-scope.ts` beside the first file.

<<< ../../snippets/quick-start-scope.ts

Call `await handle('req-1', 'u1')` to get `{ requestId: 'req-1', name: 'Ada' }`. The `finally` block closes the child scope even if the request work throws. The returned data can outlive that scope. The shared directory belongs to the root, which you close at application shutdown. Use `transient` when a service should be created on every resolution. [Scope Inputs](../core/scope-inputs) · [Scopes and Disposal](../core/scopes)

## Enable development diagnostics

With the npm package and the root import from this example, run your compiled entry with `node --conditions=development dist/main.js` to enable diagnostics. See [Development and Production](./runtime-selection) for a runnable example, what to exercise in development and how to select production for deployment.

## Continue with your application {#choose-the-next-page}

Split service definitions from assembly in the [Composition Root](./composition-root), or wire typed scopes into your stack with the [Framework Adapters](../adapters/). Read [Why InferDI](./why-inferdi) for the architecture behind the workflow.
