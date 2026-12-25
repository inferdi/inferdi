# InferDI for Hono 4 and 5

<div align="center">

<img src="https://raw.githubusercontent.com/inferdi/inferdi/main/assets/logo.png" alt="InferDI" width="150" height="150" />

**Typed request scopes for Hono on Workers, Bun and Node.js.**

Set up services in middleware. Get autocomplete for service keys and inferred return types directly on `c.var.di`.

[![npm version](https://img.shields.io/npm/v/@inferdi/hono)](https://www.npmjs.com/package/@inferdi/hono)
[![JSR](https://jsr.io/badges/@inferdi/hono)](https://jsr.io/@inferdi/hono)
[![License](https://img.shields.io/npm/l/@inferdi/hono.svg)](https://github.com/inferdi/inferdi/blob/main/LICENSE)

**[Get started](https://inferdi.com/adapters/hono)** · [Documentation at inferdi.com](https://inferdi.com/) · [@inferdi/inferdi](https://www.npmjs.com/package/@inferdi/inferdi)

[English](https://inferdi.com/adapters/hono) · [中文](https://inferdi.com/zh/adapters/hono) · [日本語](https://inferdi.com/ja/adapters/hono) · [Español](https://inferdi.com/es/adapters/hono) · [Русский](https://inferdi.com/ru/adapters/hono) · [Deutsch](https://inferdi.com/de/adapters/hono) · [Français](https://inferdi.com/fr/adapters/hono)

</div>

## From authentication middleware to typed routes

In a multi-tenant API, each request needs the right tenant ID. Pass it to InferDI once after authentication. Your repositories receive the ID through their constructors and stay independent of Hono’s Context.

- **One source for service types.** Derive the Hono environment type from your scope. Changes to a service flow through to its callers without a second list of service types.
- **Local to your app.** Keep existing context variables and choose a [custom key](https://inferdi.com/adapters/hono#custom-key) if another middleware uses `di`. The adapter leaves Hono’s global context types alone.
- **Automatic cleanup.** InferDI releases the scope when downstream middleware finishes. For a stream or background task that still needs a service, [keep the scope until the work ends](https://inferdi.com/adapters/hono#streaming).

## Install

```sh
pnpm add @inferdi/inferdi@7 @inferdi/hono@7 hono
```

The npm package also supports Hono 4 (`hono@4`). For JSR, use `jsr:@inferdi/hono` with Hono 4 and `jsr:@inferdi/hono/v5` with Hono 5.

On Node.js, Hono 5 requires version 22.12+. Hono 4 requires version 16.9+ with host-provided Fetch APIs.
TypeScript 5.2+ is supported with `skipLibCheck`. Full checking of current Hono declarations requires TypeScript 5.7+. For CommonJS with Hono 5, use TypeScript 5.8+ and `module: NodeNext`.

**[Connect a request scope to Hono](https://inferdi.com/adapters/hono#request-scope)** · [Declare scope inputs](https://inferdi.com/core/scope-inputs)

---

[GitHub](https://github.com/inferdi/inferdi) · [Report an issue](https://github.com/inferdi/inferdi/issues) · [MIT license](https://github.com/inferdi/inferdi/blob/main/LICENSE)
