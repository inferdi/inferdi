# InferDI for Express 5

<div align="center">

<img src="https://raw.githubusercontent.com/inferdi/inferdi/main/assets/logo.png" alt="InferDI" width="150" height="150" />

**One typed request scope across Express middleware and routers.**

Share request-specific services through `req.di`. InferDI handles cleanup even when a stream outlives the route handler.

[![npm version](https://img.shields.io/npm/v/@inferdi/express)](https://www.npmjs.com/package/@inferdi/express)
[![JSR](https://jsr.io/badges/@inferdi/express)](https://jsr.io/@inferdi/express)
[![License](https://img.shields.io/npm/l/@inferdi/express.svg)](https://github.com/inferdi/inferdi/blob/main/LICENSE)

**[Get started](https://inferdi.com/adapters/express)** · [Documentation at inferdi.com](https://inferdi.com/) · [@inferdi/inferdi](https://www.npmjs.com/package/@inferdi/inferdi)

[English](https://inferdi.com/adapters/express) · [中文](https://inferdi.com/zh/adapters/express) · [日本語](https://inferdi.com/ja/adapters/express) · [Español](https://inferdi.com/es/adapters/express) · [Русский](https://inferdi.com/ru/adapters/express) · [Deutsch](https://inferdi.com/de/adapters/express) · [Français](https://inferdi.com/fr/adapters/express)

</div>

## Share the same instance across a request

Authentication middleware, a router and an error handler can all write to the same scoped audit log. Each request gets its own log, while the underlying database pool can serve the entire app.

- **Keep your existing handlers.** Mount the middleware before the routers that need it. Declare the scope type once on `Express.Request` and your editor knows the service keys and return types throughout the app.
- **Finish setup before routing.** InferDI waits for asynchronous setup. If setup fails, it disposes the unfinished scope and forwards the failure to Express.
- **Let the response control cleanup.** The first response `finish` or `close` event triggers disposal. A handler can return while a file is still streaming.

If you retain a scope for [background work](https://inferdi.com/adapters/express#streaming-and-background-work), your app must release it even when Express handles a downstream error.

## Install

```sh
pnpm add @inferdi/inferdi@7 @inferdi/express@7 express@5
pnpm add -D @types/express@5
```

Express 5 · Node.js 18+ · TypeScript 5.2+

**[Connect your first Express router](https://inferdi.com/adapters/express#request-scope)** · [Error handling](https://inferdi.com/adapters/express#failed-request-caveat)

---

[GitHub](https://github.com/inferdi/inferdi) · [Report an issue](https://github.com/inferdi/inferdi/issues) · [MIT license](https://github.com/inferdi/inferdi/blob/main/LICENSE)
