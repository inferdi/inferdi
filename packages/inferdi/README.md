# InferDI

<div align="center">

<img src="https://raw.githubusercontent.com/inferdi/inferdi/main/assets/logo.png" alt="InferDI" width="150" height="150" />

**The graph is the type.**

Dependency injection for TypeScript. Catch wiring errors in your editor and keep your classes independent of the container.

**Zero runtime dependencies · No decorators**

[![npm version](https://img.shields.io/npm/v/@inferdi/inferdi)](https://www.npmjs.com/package/@inferdi/inferdi)
[![JSR](https://jsr.io/badges/@inferdi/inferdi)](https://jsr.io/@inferdi/inferdi)
![npm package minimized gzipped size](https://img.shields.io/bundlejs/size/%40inferdi%2Finferdi)
![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)
[![Repository coverage](https://codecov.io/gh/inferdi/inferdi/graph/badge.svg?token=IHAXLIFHF3)](https://codecov.io/gh/inferdi/inferdi)
[![License](https://img.shields.io/npm/l/@inferdi/inferdi.svg)](https://github.com/inferdi/inferdi/blob/main/LICENSE)

**[Quick start](https://inferdi.com/guide/quick-start)** · [Documentation at inferdi.com](https://inferdi.com/) · [Benchmarks](https://inferdi.com/guide/performance)

[English](https://inferdi.com/guide/quick-start) · [中文](https://inferdi.com/zh/guide/quick-start) · [日本語](https://inferdi.com/ja/guide/quick-start) · [Español](https://inferdi.com/es/guide/quick-start) · [Русский](https://inferdi.com/ru/guide/quick-start) · [Deutsch](https://inferdi.com/de/guide/quick-start) · [Français](https://inferdi.com/fr/guide/quick-start)

</div>

## What TypeScript catches before you run the app

A singleton that holds a reference to the current user could reuse one person’s identity on the next request. Declare the user as request-scoped and **TypeScript rejects the singleton registration**, even when the constructor argument has exactly the right type.

Each registration adds to the container’s type, so TypeScript can check how services fit together across the application.

- **Constructor changes.** Add a required parameter and TypeScript points to registrations that still supply the old arguments. It also checks argument order and flags missing or duplicate keys.
- **Request data.** Declare a tenant ID as a [scope input](https://inferdi.com/core/scope-inputs). Services that require it become available only in scopes that supply or inherit it.
- **Async initialization.** Declare an async database connection and TypeScript flags synchronous reads of classes that depend on it. Concurrent callers share the same Promise while the singleton connection opens.

These checks follow the types you declare. TypeScript cannot tell whether you swapped two dependencies with the same shape. [See the compiler checks](https://inferdi.com/core/type-safety)

## Keep your classes independent

Choose implementations where you assemble the app. Your classes take ordinary constructor arguments, so a unit test can pass a fake directly. For integration tests, [override a service](https://inferdi.com/core/testing) before resolving the graph.

InferDI manages instance lifetimes. A request can reuse a shared database pool and own a separate transaction. Closing the request scope releases the disposable resources it owns and leaves the pool open.

## One graph for development and production

The [development runtime](https://inferdi.com/guide/runtime-selection) diagnoses problems that depend on execution, including cycles and reads through closed scopes. Production runs the same graph without that diagnostic machinery. A local cache hit takes a single `Map.get()`.

## Install

```sh
pnpm add @inferdi/inferdi@7
```

TypeScript 5.2+ · ES2022 · Node.js 16+ when running on Node

**[Build your first graph](https://inferdi.com/guide/quick-start)** · [Why InferDI](https://inferdi.com/guide/why-inferdi) · [Installation options](https://inferdi.com/guide/installation)

## Performance

InferDI production recorded the lowest median time in all 13 scenarios in this run. Cells show **nanoseconds per operation (ns/op)**. Lower is better.

| Scenario | InferDI<br>7.0.0 | InversifyJS<br>8.2.3 | Awilix PROXY<br>13.0.5 | Awilix CLASSIC<br>13.0.5 | TSyringe<br>4.10.0 | TypeDI<br>0.10.0 | Typed Inject<br>5.0.0 | Lead |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | ---: |
| Hot singleton resolve | ![4.033](https://img.shields.io/badge/4.033-164BE5?style=flat-square) | ![10.725](https://img.shields.io/badge/10.725-7951C5?style=flat-square) | ![42.852](https://img.shields.io/badge/42.852-CF344A?style=flat-square) | ![43.541](https://img.shields.io/badge/43.541-CF344A?style=flat-square) | ![74.109](https://img.shields.io/badge/74.109-CF344A?style=flat-square) | ![75.026](https://img.shields.io/badge/75.026-CF344A?style=flat-square) | ![43.265](https://img.shields.io/badge/43.265-CF344A?style=flat-square) | **2.66×** |
| Transient resolve | ![28.232](https://img.shields.io/badge/28.232-164BE5?style=flat-square) | ![72.964](https://img.shields.io/badge/72.964-7951C5?style=flat-square) | ![233.37](https://img.shields.io/badge/233.37-FBBA74?style=flat-square) | ![227.69](https://img.shields.io/badge/227.69-FBBA74?style=flat-square) | ![307.07](https://img.shields.io/badge/307.07-CF344A?style=flat-square) | ![538.61](https://img.shields.io/badge/538.61-CF344A?style=flat-square) | ![129.25](https://img.shields.io/badge/129.25-FBBA74?style=flat-square) | **2.58×** |
| Deep graph (10 levels) | ![262.15](https://img.shields.io/badge/262.15-164BE5?style=flat-square) | ![364.82](https://img.shields.io/badge/364.82-7DD3FC?style=flat-square) | ![1292.4](https://img.shields.io/badge/1292.4-FBBA74?style=flat-square) | ![1200.8](https://img.shields.io/badge/1200.8-FBBA74?style=flat-square) | ![1505.3](https://img.shields.io/badge/1505.3-FBBA74?style=flat-square) | ![4424.3](https://img.shields.io/badge/4424.3-CF344A?style=flat-square) | ![715.89](https://img.shields.io/badge/715.89-7951C5?style=flat-square) | **1.39×** |
| Wide graph (4 dependencies) | ![51.148](https://img.shields.io/badge/51.148-164BE5?style=flat-square) | ![101.56](https://img.shields.io/badge/101.56-7DD3FC?style=flat-square) | ![340.62](https://img.shields.io/badge/340.62-FBBA74?style=flat-square) | ![312.39](https://img.shields.io/badge/312.39-FBBA74?style=flat-square) | ![461.25](https://img.shields.io/badge/461.25-FBBA74?style=flat-square) | ![873.55](https://img.shields.io/badge/873.55-CF344A?style=flat-square) | ![180.94](https://img.shields.io/badge/180.94-7951C5?style=flat-square) | **1.99×** |
| Wide graph (10 dependencies) | ![166.37](https://img.shields.io/badge/166.37-164BE5?style=flat-square) | ![370.78](https://img.shields.io/badge/370.78-7951C5?style=flat-square) | ![683.81](https://img.shields.io/badge/683.81-FBBA74?style=flat-square) | ![591.23](https://img.shields.io/badge/591.23-7951C5?style=flat-square) | ![950.08](https://img.shields.io/badge/950.08-FBBA74?style=flat-square) | ![2182.5](https://img.shields.io/badge/2182.5-CF344A?style=flat-square) | ![296.99](https://img.shields.io/badge/296.99-7DD3FC?style=flat-square) | **1.79×** |
| Registration | ![1970.7](https://img.shields.io/badge/1970.7-164BE5?style=flat-square) | ![60474.5](https://img.shields.io/badge/60474.5-CF344A?style=flat-square) | ![83702.0](https://img.shields.io/badge/83702.0-CF344A?style=flat-square) | ![112252.5](https://img.shields.io/badge/112252.5-CF344A?style=flat-square) | ![4812.3](https://img.shields.io/badge/4812.3-7951C5?style=flat-square) | ![N/A](https://img.shields.io/badge/N%2FA-64748B?style=flat-square) | ![3561.1](https://img.shields.io/badge/3561.1-7DD3FC?style=flat-square) | **1.81×** |
| First resolve | ![537.60](https://img.shields.io/badge/537.60-164BE5?style=flat-square) | ![5936.1](https://img.shields.io/badge/5936.1-CF344A?style=flat-square) | ![2111.9](https://img.shields.io/badge/2111.9-7951C5?style=flat-square) | ![2789.1](https://img.shields.io/badge/2789.1-FBBA74?style=flat-square) | ![1272.3](https://img.shields.io/badge/1272.3-7951C5?style=flat-square) | ![3265.5](https://img.shields.io/badge/3265.5-FBBA74?style=flat-square) | ![1159.5](https://img.shields.io/badge/1159.5-7951C5?style=flat-square) | **2.16×** |
| Scope creation | ![84.790](https://img.shields.io/badge/84.790-164BE5?style=flat-square) | ![5810.1](https://img.shields.io/badge/5810.1-CF344A?style=flat-square) | ![1156.1](https://img.shields.io/badge/1156.1-CF344A?style=flat-square) | ![1123.3](https://img.shields.io/badge/1123.3-CF344A?style=flat-square) | ![395.99](https://img.shields.io/badge/395.99-FBBA74?style=flat-square) | ![434.94](https://img.shields.io/badge/434.94-FBBA74?style=flat-square) | ![188.83](https://img.shields.io/badge/188.83-7951C5?style=flat-square) | **2.23×** |
| First scoped resolve | ![103.58](https://img.shields.io/badge/103.58-164BE5?style=flat-square) | ![2907.1](https://img.shields.io/badge/2907.1-CF344A?style=flat-square) | ![334.12](https://img.shields.io/badge/334.12-7951C5?style=flat-square) | ![348.32](https://img.shields.io/badge/348.32-7951C5?style=flat-square) | ![386.81](https://img.shields.io/badge/386.81-7951C5?style=flat-square) | ![305.24](https://img.shields.io/badge/305.24-7951C5?style=flat-square) | ![186.54](https://img.shields.io/badge/186.54-7DD3FC?style=flat-square) | **1.80×** |
| Warm scoped resolve | ![6.324](https://img.shields.io/badge/6.324-164BE5?style=flat-square) | ![29.332](https://img.shields.io/badge/29.332-FBBA74?style=flat-square) | ![80.617](https://img.shields.io/badge/80.617-CF344A?style=flat-square) | ![82.084](https://img.shields.io/badge/82.084-CF344A?style=flat-square) | ![79.266](https://img.shields.io/badge/79.266-CF344A?style=flat-square) | ![94.137](https://img.shields.io/badge/94.137-CF344A?style=flat-square) | ![7.883](https://img.shields.io/badge/7.883-7DD3FC?style=flat-square) | **1.25×** |
| Sync teardown | ![101.74](https://img.shields.io/badge/101.74-164BE5?style=flat-square) | ![N/A](https://img.shields.io/badge/N%2FA-64748B?style=flat-square) | ![N/A](https://img.shields.io/badge/N%2FA-64748B?style=flat-square) | ![N/A](https://img.shields.io/badge/N%2FA-64748B?style=flat-square) | ![N/A](https://img.shields.io/badge/N%2FA-64748B?style=flat-square) | ![126.50](https://img.shields.io/badge/126.50-7DD3FC?style=flat-square) | ![N/A](https://img.shields.io/badge/N%2FA-64748B?style=flat-square) | **1.24×** |
| Async teardown | ![266.74](https://img.shields.io/badge/266.74-164BE5?style=flat-square) | ![N/A](https://img.shields.io/badge/N%2FA-64748B?style=flat-square) | ![830.93](https://img.shields.io/badge/830.93-7951C5?style=flat-square) | ![828.63](https://img.shields.io/badge/828.63-7951C5?style=flat-square) | ![1259.4](https://img.shields.io/badge/1259.4-FBBA74?style=flat-square) | ![N/A](https://img.shields.io/badge/N%2FA-64748B?style=flat-square) | ![683.80](https://img.shields.io/badge/683.80-7951C5?style=flat-square) | **2.56×** |
| Lazy resolve | ![14.941](https://img.shields.io/badge/14.941-164BE5?style=flat-square) | ![69.343](https://img.shields.io/badge/69.343-FBBA74?style=flat-square) | ![118.52](https://img.shields.io/badge/118.52-FBBA74?style=flat-square) | ![128.70](https://img.shields.io/badge/128.70-FBBA74?style=flat-square) | ![171.13](https://img.shields.io/badge/171.13-CF344A?style=flat-square) | ![289.20](https://img.shields.io/badge/289.20-CF344A?style=flat-square) | ![60.131](https://img.shields.io/badge/60.131-FBBA74?style=flat-square) | **4.02×** |

**Time relative to the fastest in each row**<br>
![Best](https://img.shields.io/badge/Best-164BE5?style=flat-square) ![<2×](https://img.shields.io/badge/%3C2%C3%97-7DD3FC?style=flat-square) ![2–<4×](https://img.shields.io/badge/2%E2%80%93%3C4%C3%97-7951C5?style=flat-square) ![4–<10×](https://img.shields.io/badge/4%E2%80%93%3C10%C3%97-FBBA74?style=flat-square) ![≥10×](https://img.shields.io/badge/%E2%89%A510%C3%97-CF344A?style=flat-square) ![N/A](https://img.shields.io/badge/N%2FA-64748B?style=flat-square)

**Lead** = fastest external median ÷ InferDI median, calculated before rounding. N/A means no equivalent measurement in this suite.

December 7, 2026 · Node.js 24.22.2 · Intel Core i5-10400F · Linux x64 (WSL2)<br>
Eight rounds, each with a fresh process per implementation. Tinybench 2.9.0 used 50 ms of warmup and 100 ms of measurement per scenario. The checkout included local changes. These timings cover isolated DI operations.

[Run the benchmark suite](https://github.com/inferdi/inferdi/tree/main/benchmarks) · [Raw JSON](https://github.com/inferdi/inferdi/blob/main/benchmarks/results/public-2026-12-07T12-40-34-447Z.json) · [Results and variability](https://inferdi.com/guide/performance)

## Framework integrations

Use the same services in [React](https://inferdi.com/adapters/react) components or give each HTTP request its own scope with [Fastify](https://inferdi.com/adapters/fastify), [Hono 4 and 5](https://inferdi.com/adapters/hono), [Express](https://inferdi.com/adapters/express), [Koa](https://inferdi.com/adapters/koa), [Elysia 1](https://inferdi.com/adapters/elysia) or [Elysia 2](https://inferdi.com/adapters/elysia2).

---

[GitHub](https://github.com/inferdi/inferdi) · [Report an issue](https://github.com/inferdi/inferdi/issues) · [MIT license](https://github.com/inferdi/inferdi/blob/main/LICENSE)
