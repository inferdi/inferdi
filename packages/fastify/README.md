# InferDI for Fastify 5

<div align="center">

<img src="https://raw.githubusercontent.com/inferdi/inferdi/main/assets/logo.png" alt="InferDI" width="150" height="150" />

**Separate application services from request services at compile time.**

Give `app.di` and `request.di` distinct types through Fastify’s module augmentation. Your editor knows which services each can resolve.

[![npm version](https://img.shields.io/npm/v/@inferdi/fastify)](https://www.npmjs.com/package/@inferdi/fastify)
[![JSR](https://jsr.io/badges/@inferdi/fastify)](https://jsr.io/@inferdi/fastify)
[![License](https://img.shields.io/npm/l/@inferdi/fastify.svg)](https://github.com/inferdi/inferdi/blob/main/LICENSE)

**[Get started](https://inferdi.com/adapters/fastify)** · [Documentation at inferdi.com](https://inferdi.com/) · [@inferdi/inferdi](https://www.npmjs.com/package/@inferdi/inferdi)

[English](https://inferdi.com/adapters/fastify) · [中文](https://inferdi.com/zh/adapters/fastify) · [日本語](https://inferdi.com/ja/adapters/fastify) · [Español](https://inferdi.com/es/adapters/fastify) · [Русский](https://inferdi.com/ru/adapters/fastify) · [Deutsch](https://inferdi.com/de/adapters/fastify) · [Français](https://inferdi.com/fr/adapters/fastify)

</div>

## Keep request data out of shared services

A database pool can serve the whole application. An audit logger that needs Fastify’s request ID belongs to one request. Declare that ID as a scope input and TypeScript flags attempts to resolve the logger from the application root, before you run the server.

- **Ready before routing.** The plugin creates and prepares the scope in `onRequest`. Handlers see it only after setup succeeds.
- **Response cleanup.** InferDI releases the scope in `onResponse` and also handles an early response close.
- **Coordinated shutdown.** Enable `disposeRootOnClose` to let Fastify wait for tracked request setup and automatic cleanup before releasing shared services.

Earlier `onResponse` hooks must continue the chain. A failed hook after a completed write can prevent cleanup and leave `app.close()` waiting indefinitely when root disposal is enabled. [Lifecycle notes](https://inferdi.com/adapters/fastify#lifecycle-notes)

## Install

```sh
pnpm add @inferdi/inferdi@7 @inferdi/fastify@7 fastify@5
```

Fastify 5 · Node.js 20+ · TypeScript 5.2+

**[Register the Fastify plugin](https://inferdi.com/adapters/fastify#request-scope)** · [Use only the application root](https://inferdi.com/adapters/fastify#root-only-mode)

---

[GitHub](https://github.com/inferdi/inferdi) · [Report an issue](https://github.com/inferdi/inferdi/issues) · [MIT license](https://github.com/inferdi/inferdi/blob/main/LICENSE)
