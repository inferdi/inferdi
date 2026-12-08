# InferDI

<div align="center">
<img src="https://raw.githubusercontent.com/inferdi/inferdi/main/assets/logo.png" alt="InferDI" width="150" height="150" />

**The graph is the type. Built for speed.**

Catch broken wiring in your editor. Resolve at speed. Keep your business logic yours.

**Zero runtime dependencies · No decorators**

[![npm version](https://img.shields.io/npm/v/@inferdi/inferdi)](https://www.npmjs.com/package/@inferdi/inferdi)
[![JSR](https://jsr.io/badges/@inferdi/inferdi)](https://jsr.io/@inferdi/inferdi)
![npm package minimized gzipped size](https://img.shields.io/bundlejs/size/%40inferdi%2Finferdi)
![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)
[![codecov](https://codecov.io/gh/inferdi/inferdi/graph/badge.svg?token=IHAXLIFHF3)](https://codecov.io/gh/inferdi/inferdi)
[![License](https://img.shields.io/npm/l/@inferdi/inferdi.svg)](https://github.com/inferdi/inferdi/blob/main/LICENSE)

[Get started](https://inferdi.com/guide/quick-start) · [Documentation](https://inferdi.com) · [Benchmarks](#performance)

**Read the docs in your language**

[English](https://inferdi.com/guide/quick-start) · [中文](https://inferdi.com/zh/guide/quick-start) · [日本語](https://inferdi.com/ja/guide/quick-start) · [Español](https://inferdi.com/es/guide/quick-start) · [Русский](https://inferdi.com/ru/guide/quick-start) · [Deutsch](https://inferdi.com/de/guide/quick-start) · [Français](https://inferdi.com/fr/guide/quick-start)

</div>

InferDI is a TypeScript dependency injection container for explicit, compiler-checked application composition. You choose how services fit together. InferDI records those relationships in the container's type, so your editor can catch broken wiring as you build and refactor the application.

Its defining idea is **the graph is the type**. The compiler knows which services exist, what they depend on, their lifetimes, and whether they are ready to resolve. You get graph checks that follow your refactors and business logic that stays ordinary TypeScript.

The [recorded 7.0 cached-singleton benchmark](#performance) measured **4.03 ns/op in production** and **27.91 ns/op in development**.

## What makes InferDI different

**Composition is part of the static contract.** Each registration adds to the compiler's knowledge of the graph. TypeScript checks dependency keys, constructor arguments and lifetime compatibility. Async dependencies and required scope inputs determine how and when a service can be resolved. These relationships remain checked as the graph grows through reusable modules.

**The container belongs at the application boundary.** Wiring lives in the composition root, where you select implementations and assemble services. Business classes receive dependencies through constructors or function arguments, with no InferDI imports, decorators or metadata. Dependencies stay visible, tests can construct services directly, and business logic stays independent of the assembly mechanism. This supports clean architecture while leaving module boundaries and application design to you.

**Built for speed, down to a single map lookup.** Graph types disappear during compilation and generate no runtime validation code. Production resolves a local cache hit with one `Map.get()`. Both runtimes cover construction, scopes and disposal with zero runtime dependencies. Development reports graph and lifecycle violations such as cycles and incompatible lifetimes.

The [architectural manifesto](https://github.com/inferdi/inferdi/blob/main/MANIFESTO.md) keeps graph safety, runtime efficiency and independent business logic part of one design. [Type and runtime tests](https://github.com/inferdi/inferdi/tree/main/packages/inferdi/__tests__) and [100% coverage thresholds](https://github.com/inferdi/inferdi/blob/main/packages/inferdi/vitest.config.ts) protect those commitments.

Checks apply to the declared graph. TypeScript trusts casts, `any` and structural types. It cannot track changes through captured containers, stale fluent references or mutable aliases of readonly tuples. Assemble the graph through its fluent result and pass scope inputs as own enumerable properties. Any finite string or symbol key is eligible when it is free in the graph.

A factory can read services through its typed resolver. The resolver offers `get`, `getAsync` and `has`. The deps-aware overload offers `get` and `has` and permits reads only for keys present in every possible readonly dependency tuple. Development also checks observable lifetime violations through captured containers, including cached reads. [Lifetimes](https://inferdi.com/core/lifetime-guards)

Open a child scope to resolve a scoped service, a service with a declared scoped dependency, or a lazy companion of either. The root still exposes their registration through `has()`. Keep the inferred child type or use `Container.Scope<Graph>` for explicit annotations. Use `WithScope<Spec<V, L>>` in a named module shape to describe a service that transitively requires a child.

A registration under a union, broad, or template-literal pattern key reserves every candidate for collision checks. Typed reads and dependency lists use known keys. An exact lazy companion stays available even when its primary key is dynamic. See the [migration guide](https://inferdi.com/reference/migration#migration-to-7-0) for dynamic key examples.

## What you can build with it

- **Scopes and typed inputs:** model request, tenant or job data; dependent services become resolvable when their required inputs are supplied.
- **Async dependency graphs:** propagate async initialization through consuming classes and share singleton or scoped initialization across concurrent callers.
- **Lazy injection:** defer service resolution until it is needed, with typed sync and async companions.
- **Reusable modules:** declare required and provided services, with checks for incompatible contracts and key collisions.
- **Typed test overrides:** Import `Container` from `@inferdi/inferdi/testing` and apply `.override(key, value)` after module composition and before resolving services. The replacement must satisfy every possible registration for the selected keys.
- **Explicit resource ownership:** use `using` and `await using` to release owned instances in reverse creation order. Supplied values and transient instances remain application-owned.

**[Build your first graph →](https://inferdi.com/guide/quick-start)**

Modules resolve and register services through the restricted `ModuleContainer` view passed to `.use()`. Return that same view from the module. The compiler checks each possible service variant against the module's requirements. Apply test overrides, create scopes, and dispose through the concrete container. Use `satisfies Module<Requirements, Provides>` to check a public module interface while preserving inferred types for test overrides. [Modules](https://inferdi.com/core/modules)

Use `Spec` for synchronous graph entries and `AsyncSpec` for declarative async entries. A mixed entry can be read through `getAsync()`. Classes whose dependency tuple can select either mode have a mixed entry and a `Lazy<T> | AsyncLazy<T>` companion. Pass dependencies inline or as readonly tuples. In `registerAsyncFactory('db', config => connect(config.url), ['config'])`, the tuple supplies the type of `config`. With `exactOptionalPropertyTypes` disabled, express omitted dependencies with unions of tuple lengths such as `readonly [] | readonly ["db"]`. [Migration to 7.0](https://inferdi.com/reference/migration#migration-to-7-0)

Every branch of a module passed to `.use()` must register the same known output keys. The values and implementations can differ. Here, the two values of `fixture` give it type `boolean`. If either branch omits `fixture`, TypeScript reports an error at the `.use()` call.

```ts
const dev = new Container()
  .registerValue('config', {env: 'test' as string})
  .use((c) => c.get('config').env === 'test'
    ? c.registerClass('mailer', MockMailer, []).registerValue('fixture', true)
    : c.registerClass('mailer', RealMailer, []).registerValue('fixture', false))
const fixture: boolean = dev.get('fixture')

const base = new Container().registerValue('config', {env: 'test' as string})
// @ts-expect-error
base.use((c) => c.get('config').env === 'test'
  ? c.registerClass('mailer', MockMailer, []).registerValue('fixture', true)
  : c.registerClass('mailer', RealMailer, []))
```

Request teardown from the container's lifecycle boundary. Async disposal observes all cached initializations before it waits, then closes each resource once in reverse order of first ownership. `dispose()` rejects calls from the synchronous part of cached service creation or an owned disposer. Synchronous disposal observes native Promise rejections on a best-effort basis and leaves custom thenables unstarted. [Scopes and disposal](https://inferdi.com/core/scopes)

## Runtime selection

On npm, the root import uses development when the loader enables its
`development` condition. It uses production otherwise and exposes the same
application types in either case. The JSR root uses production.

Use `@inferdi/inferdi/production` and `@inferdi/inferdi/development` for
explicit selection. The `@inferdi/inferdi/testing` entry shares the development
constructor and adds access to `.override()` for fixtures.

## Performance

The December 7 benchmark measured a median of **4.03 ns/op in production** and **27.91 ns/op in development** for a cached singleton. The suite also measures registration, construction, scopes and teardown.

The run used built ESM packages on Node.js 24.22.2, with eight rounds and fresh processes for each subject. Results include versions, environment and dispersion. The measured checkout had local changes. These timings describe individual DI operations and vary by workload and machine.

[Inspect the results (December 7, 2026)](https://github.com/inferdi/inferdi/blob/main/benchmarks/results/public-2026-12-07T12-40-34-447Z.json) · [Run the benchmarks](https://github.com/inferdi/inferdi/tree/main/benchmarks) · [Read the performance guide](https://inferdi.com/guide/performance)

## Use it with your stack

The core runs in Node.js, Bun, Deno, browsers, Workers and serverless functions. It targets ES2022 and TypeScript 5.2+, with Node.js 16+ support. Install from [npm](https://www.npmjs.com/package/@inferdi/inferdi) or [JSR](https://jsr.io/@inferdi/inferdi).

Framework adapters connect scopes to application lifecycles while preserving your concrete service types:

- [React 19](https://inferdi.com/adapters/react): typed providers and Suspense hooks, with optional client scope ownership via `@inferdi/react/scopes`.
- [Fastify](https://inferdi.com/adapters/fastify), [Hono](https://inferdi.com/adapters/hono), [Koa](https://inferdi.com/adapters/koa), and [Express](https://inferdi.com/adapters/express) provide request scopes and framework-specific cleanup.
- Elysia request scopes support [Elysia 1](https://inferdi.com/adapters/elysia) `^1.4.20` with [`@inferdi/elysia`](https://www.npmjs.com/package/@inferdi/elysia) and [Elysia 2](https://inferdi.com/adapters/elysia2) `2.0.0-rc.7` with [`@inferdi/elysia2`](https://www.npmjs.com/package/@inferdi/elysia2).

Adapters have their own framework and runtime requirements. Find setup and ownership details in their guides, or browse the [integration examples](https://github.com/inferdi/inferdi/tree/main/examples).

## Build your first graph, in your language

Start with [installation and a working example](https://inferdi.com/guide/quick-start). Continue in the [documentation](https://inferdi.com) for async services, request data, scopes and disposal, modules, testing, and the API reference.

Upgrading an existing InferDI application? Read the [migration checklist](https://github.com/inferdi/inferdi/blob/main/packages/inferdi/MIGRATION.md).

[GitHub](https://github.com/inferdi/inferdi) · [Report an issue](https://github.com/inferdi/inferdi/issues) · [MIT license](https://github.com/inferdi/inferdi/blob/main/LICENSE)
