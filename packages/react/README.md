# @inferdi/react

<div align="center">
<img src="https://raw.githubusercontent.com/inferdi/inferdi/main/assets/logo.png" alt="InferDI" width="150" height="150" />

**Your service graph, ready for React.**

Exact service types, Suspense integration and scopes that follow your UI.

[![npm version](https://img.shields.io/npm/v/@inferdi/react)](https://www.npmjs.com/package/@inferdi/react)
[![JSR](https://jsr.io/badges/@inferdi/react)](https://jsr.io/@inferdi/react)
[![License](https://img.shields.io/npm/l/@inferdi/react.svg)](https://github.com/inferdi/inferdi/blob/main/LICENSE)

[Get started](https://inferdi.com/adapters/react) · [InferDI](https://inferdi.com) · [All integrations](https://inferdi.com/adapters/)

For Elysia, use [Elysia 1](https://inferdi.com/adapters/elysia) `^1.4.20` with [`@inferdi/elysia`](https://www.npmjs.com/package/@inferdi/elysia) or [Elysia 2](https://inferdi.com/adapters/elysia2) `2.0.0-rc.7` with [`@inferdi/elysia2`](https://www.npmjs.com/package/@inferdi/elysia2).

**Read the docs in your language**

[English](https://inferdi.com/adapters/react) · [中文](https://inferdi.com/zh/adapters/react) · [日本語](https://inferdi.com/ja/adapters/react) · [Español](https://inferdi.com/es/adapters/react) · [Русский](https://inferdi.com/ru/adapters/react) · [Deutsch](https://inferdi.com/de/adapters/react) · [Français](https://inferdi.com/fr/adapters/react)

</div>

InferDI is a TypeScript dependency injection container that checks how your services fit together at compile time. `@inferdi/react` brings that graph to React 19 through typed providers and hooks. Share application services, suspend for async initialization, and give a client subtree its own managed scope.

## The graph is the type. Built for speed.

**Catch broken wiring while you code.** Each registration records service types, dependencies and lifetimes in the container’s type. TypeScript rejects missing keys, duplicate registrations, incompatible constructor arguments and declared singleton dependencies on scoped services. Async dependencies and required scope inputs also determine which services are ready to resolve. Refactor a constructor and your editor points to affected registrations.

**Keep your business logic yours.** Choose implementations explicitly where you assemble the application. Services receive ordinary constructor or function arguments, with no InferDI imports, decorators or metadata. You can test them directly and keep business policy independent of the framework and container. Reusable modules, lazy resolution and typed overrides support composition as the application grows.

**Fast resolution, compact core.** InferDI core has zero runtime dependencies. The production runtime resolves a local cache hit with one `Map.get()`. Development checks the graph and lifecycle. The benchmark measures core operations. [InferDI 7.0 benchmark data](https://github.com/inferdi/inferdi/blob/main/benchmarks/results/public-2026-12-07T12-40-34-447Z.json) · [Performance guide](https://inferdi.com/guide/performance)

Static checks cover the declared graph within TypeScript’s limits; casts can bypass them and structurally identical dependency types remain interchangeable.

## Get started

React `>=19.2.8 <20` · TypeScript 5.2+ · InferDI 7 · Node.js 16+ for classic SSR.

`@inferdi/react` lets React consume containers.

```tsx
import {inferdiReact} from '@inferdi/react'

const AppDI = inferdiReact<typeof root>()

function AppProvider({children}: React.PropsWithChildren) {
  return <AppDI.Provider container={root}>{children}</AppDI.Provider>
}
```

Declare bindings at module scope. Use `useService` for ready sync services and `useAsyncService` or `useAsyncServices` under Suspense for ready declarative async services. The tuple hook starts every service before suspending. The ordinary `Provider` leaves the container with its owner, including bootstrapped roots, router scopes and classic SSR request scopes.

### Client subtree ownership

`@inferdi/react/scopes` lets React own containers.

```tsx
import {inferdiReactScope} from '@inferdi/react/scopes'

const PageDI = inferdiReactScope(AppDI, {
  createScope: (parent) => parent.createScope()
})
```

Mount `PageDI.ScopeProvider` with your subtree. Its committed Effect creates the scope, and it calls `scope.dispose()` on replacement or unmount. Use `scopeKey` to replace a scope after cleanup, with the latest committed input passed to the next factory call. Managed providers render their fallback during SSR and initial hydration. If a scope needs transactional preparation before it can be exposed, prepare and own it in application code and pass it to the ordinary `Provider`.

Available on [npm](https://www.npmjs.com/package/@inferdi/react) and [JSR](https://jsr.io/@inferdi/react), alongside [`@inferdi/inferdi`](https://www.npmjs.com/package/@inferdi/inferdi).

**[Read the React guide →](https://inferdi.com/adapters/react)**

Installation, bindings, providers, Suspense, scope identity and server rendering are covered in the guide.

[GitHub](https://github.com/inferdi/inferdi) · [Report an issue](https://github.com/inferdi/inferdi/issues) · [MIT license](https://github.com/inferdi/inferdi/blob/main/LICENSE)
