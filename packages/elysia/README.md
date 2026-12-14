# InferDI for Elysia 1

<div align="center">

<img src="https://raw.githubusercontent.com/inferdi/inferdi/main/assets/logo.png" alt="InferDI" width="150" height="150" />

**Prepare services before or after Elysia validates input.**

One typed request scope connects early middleware, validated input and route handlers.

[![npm version](https://img.shields.io/npm/v/@inferdi/elysia)](https://www.npmjs.com/package/@inferdi/elysia)
[![JSR](https://jsr.io/badges/@inferdi/elysia)](https://jsr.io/@inferdi/elysia)
[![License](https://img.shields.io/npm/l/@inferdi/elysia.svg)](https://github.com/inferdi/inferdi/blob/main/LICENSE)

**[Get started](https://inferdi.com/adapters/elysia)** · [Documentation at inferdi.com](https://inferdi.com/) · [@inferdi/inferdi](https://www.npmjs.com/package/@inferdi/inferdi)

[English](https://inferdi.com/adapters/elysia) · [中文](https://inferdi.com/zh/adapters/elysia) · [日本語](https://inferdi.com/ja/adapters/elysia) · [Español](https://inferdi.com/es/adapters/elysia) · [Русский](https://inferdi.com/ru/adapters/elysia) · [Deutsch](https://inferdi.com/de/adapters/elysia) · [Français](https://inferdi.com/fr/adapters/elysia)

</div>

## Choose when each service starts

You may want a trace ID for every request, including rejected ones, and a database transaction only for a valid order. The plugin gives you two setup hooks for the same scope.

- **Before validation**, use `setupScope` to start tracing or attach request metadata.
- **After validation**, use `setupValidatedScope` to initialize services that depend on accepted input. If either setup step fails, InferDI releases the unfinished scope.

Routes registered after the plugin inherit the scope type through `di`. Handlers keep Elysia’s schema inference. Shared setup hooks can serve different schemas, so narrow validated fields before using them.

Normal cleanup runs in `onAfterResponse`. [Streams](https://inferdi.com/adapters/elysia#streaming) can outlive that hook. With `aot: false`, an async error handler can also resume after cleanup.

## Install

```sh
pnpm add @inferdi/inferdi@7 @inferdi/elysia@7 elysia@^1.4.20
```

Elysia `^1.4.20` · TypeScript 5.4+ · Node.js 20+ when running on Node · [Using Elysia 2?](https://inferdi.com/adapters/elysia2)

**[Add the Elysia 1 plugin](https://inferdi.com/adapters/elysia#request-scope)** · [Lifecycle notes](https://inferdi.com/adapters/elysia#lifecycle-notes)

---

[GitHub](https://github.com/inferdi/inferdi) · [Report an issue](https://github.com/inferdi/inferdi/issues) · [MIT license](https://github.com/inferdi/inferdi/blob/main/LICENSE)
