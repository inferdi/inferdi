# InferDI for Koa 3

<div align="center">

<img src="https://raw.githubusercontent.com/inferdi/inferdi/main/assets/logo.png" alt="InferDI" width="150" height="150" />

**Request scopes that stay open while Koa streams.**

Access typed services through `ctx.state.di` and let the HTTP response determine when cleanup begins.

[![npm version](https://img.shields.io/npm/v/@inferdi/koa)](https://www.npmjs.com/package/@inferdi/koa)
[![JSR](https://jsr.io/badges/@inferdi/koa)](https://jsr.io/@inferdi/koa)
[![License](https://img.shields.io/npm/l/@inferdi/koa.svg)](https://github.com/inferdi/inferdi/blob/main/LICENSE)

**[Get started](https://inferdi.com/adapters/koa)** · [Documentation at inferdi.com](https://inferdi.com/) · [@inferdi/inferdi](https://www.npmjs.com/package/@inferdi/inferdi)

[English](https://inferdi.com/adapters/koa) · [中文](https://inferdi.com/zh/adapters/koa) · [日本語](https://inferdi.com/ja/adapters/koa) · [Español](https://inferdi.com/es/adapters/koa) · [Русский](https://inferdi.com/ru/adapters/koa) · [Deutsch](https://inferdi.com/de/adapters/koa) · [Français](https://inferdi.com/fr/adapters/koa)

</div>

## Why response timing matters in Koa

A route sets `ctx.body` to a report stream. The middleware stack unwinds, but Koa may still need a database cursor to read the next row. Closing the cursor as soon as `await next()` returns can cut the export short.

InferDI keeps the request scope open until the response **finishes or the connection closes**. The first event triggers cleanup, so the two events cannot dispose the same scope twice.

- **Preserve your existing state.** Koa’s middleware chain carries your scope type alongside fields such as the authenticated user. Choose a [custom state key](https://inferdi.com/adapters/koa#custom-state-key) if `di` is taken.
- **Keep errors in Koa.** By default, cleanup failures go to the app’s error event without replacing the response.

If you write directly to `ctx.res`, end or close the response so cleanup can run.

## Install

```sh
pnpm add @inferdi/inferdi@7 @inferdi/koa@7 koa@3
pnpm add -D @types/koa@3
```

Koa 3 · Node.js 18+ · TypeScript 5.2+

**[Add a scope to Koa middleware](https://inferdi.com/adapters/koa#request-scope)** · [Streaming responses](https://inferdi.com/adapters/koa#streaming)

---

[GitHub](https://github.com/inferdi/inferdi) · [Report an issue](https://github.com/inferdi/inferdi/issues) · [MIT license](https://github.com/inferdi/inferdi/blob/main/LICENSE)
