# InferDI for React 19

<div align="center">

<img src="https://raw.githubusercontent.com/inferdi/inferdi/main/assets/logo.png" alt="InferDI" width="150" height="150" />

**Start independent services together before React suspends.**

Get typed hooks from your InferDI container and reuse the same Promises across Suspense retries.

[![npm version](https://img.shields.io/npm/v/@inferdi/react)](https://www.npmjs.com/package/@inferdi/react)
[![JSR](https://jsr.io/badges/@inferdi/react)](https://jsr.io/@inferdi/react)
[![License](https://img.shields.io/npm/l/@inferdi/react.svg)](https://github.com/inferdi/inferdi/blob/main/LICENSE)

**[Get started](https://inferdi.com/adapters/react)** · [Documentation at inferdi.com](https://inferdi.com/) · [@inferdi/inferdi](https://www.npmjs.com/package/@inferdi/inferdi)

[English](https://inferdi.com/adapters/react) · [中文](https://inferdi.com/zh/adapters/react) · [日本語](https://inferdi.com/ja/adapters/react) · [Español](https://inferdi.com/es/adapters/react) · [Русский](https://inferdi.com/ru/adapters/react) · [Deutsch](https://inferdi.com/de/adapters/react) · [Français](https://inferdi.com/fr/adapters/react)

</div>

## Avoid a waterfall on the first render

A header needs both the user profile and the unread message count. With two separate hook calls, the first can suspend the component before the second starts loading.

**`useAsyncServices` starts both reads before the first suspension.** TypeScript infers each result from its service key. The hooks accept services that are ready in the current graph and exclude transients, which could create a fresh instance on every retry.

## Match the scope to the UI

- **Application or server request.** Pass an existing container to `Provider`. Your app owns disposal, so a server can keep the request scope alive until rendering finishes.
- **Page or workspace.** [Managed scopes](https://inferdi.com/adapters/react#managed-child-scopes) let a subtree own its services. When the workspace changes, a new `scopeKey` triggers cleanup before the next scope starts.

Managed scopes start in a committed Effect and show their fallback during server rendering and initial hydration. Use the ordinary provider for full classic SSR.

## Install

```sh
pnpm add @inferdi/inferdi@7 @inferdi/react@7 react@^19.2.0
pnpm add -D @types/react@19
```

React 19.2.0 or later in the 19.x line · TypeScript 5.2+ · Node.js 16+ for classic SSR

The managed scope provider uses `useEffectEvent`, available since React 19.2.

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

**[Connect a container to React](https://inferdi.com/adapters/react#bind-an-exact-container-type)** · [Suspense](https://inferdi.com/adapters/react#service-hooks-and-suspense) · [Server rendering](https://inferdi.com/adapters/react#server-rendering)

---

[GitHub](https://github.com/inferdi/inferdi) · [Report an issue](https://github.com/inferdi/inferdi/issues) · [MIT license](https://github.com/inferdi/inferdi/blob/main/LICENSE)
