# Installation

InferDI is published to npm and JSR with matching package names and matching versions. Use npm-compatible installs for Node and Bun, or JSR for Deno and runtimes that prefer TypeScript sources.

This guide targets InferDI 7. Use matching 7.x versions of the core and its adapters.

## Node.js

```bash
npm install @inferdi/inferdi
pnpm add @inferdi/inferdi
yarn add @inferdi/inferdi
```

```ts
import { Container } from '@inferdi/inferdi'
```

## Bun

```bash
bun add @inferdi/inferdi
bunx jsr add @inferdi/inferdi
```

```ts
import { Container } from '@inferdi/inferdi'
```

With the npm package, use `bun --conditions=development main.ts` to enable development diagnostics. The JSR install uses production at the root.

## Deno

```bash
deno add jsr:@inferdi/inferdi
```

```ts
import { Container } from '@inferdi/inferdi'
```

You can also import directly:

```ts
import { Container } from 'jsr:@inferdi/inferdi'
```

For direct JSR imports in Deno, use `jsr:@inferdi/inferdi/development` for diagnostics, `jsr:@inferdi/inferdi/production` for production, and `jsr:@inferdi/inferdi/testing` for test overrides.

## Requirements

| Runtime    | Requirement                      |
|------------|----------------------------------|
| Node.js    | 16 or newer for the core package |
| Bun        | 1.0 or newer                     |
| Deno | 1.42+ for `deno add` with JSR |
| TypeScript | 5.2 or newer                     |

Minimum Node.js versions for InferDI and the installed framework peers

| InferDI | Node.js |
| --- | --- |
| Core, [React](../adapters/react) | 16+ |
| [Hono 4](../adapters/hono) (host supplies Fetch APIs) | 16.9+ |
| [Hono 5](../adapters/hono) | 22.12+ |
| [Koa](../adapters/koa), [Express](../adapters/express) | 18+ |
| [Fastify](../adapters/fastify), [Elysia 1](../adapters/elysia) (`^1.4.20`) | 20+ |
| [Elysia 2](../adapters/elysia2) (`^2.0.0-rc.7`) | 22.18+ |

On Node versions before native `Symbol.dispose` and `Symbol.asyncDispose`, InferDI installs a symbol polyfill on import so Explicit Resource Management interop still works.

The published declarations reference the explicit-resource-management library themselves. Consumers targeting ES2022 do not need to add `ESNext.Disposable` to their TypeScript `lib` configuration.

See [Development and Production](./runtime-selection) for the application, development and testing entrypoints.

## Adapter Installs

Each adapter has a dedicated page with its lifecycle rules and type setup.

Install the core package, the adapter package, and the framework peer:

### React

```bash
pnpm add @inferdi/inferdi @inferdi/react react@^19.2.0
```

### Fastify

```bash
pnpm add @inferdi/inferdi @inferdi/fastify fastify@^5
```

### Hono

```bash
pnpm add @inferdi/inferdi@7 @inferdi/hono@7 hono
```

For Hono 4, use `hono@^4` with the same InferDI packages. See the [Hono adapter guide](../adapters/hono) for TypeScript and JSR compatibility.

### Koa

```bash
pnpm add @inferdi/inferdi @inferdi/koa koa@^3
pnpm add -D @types/koa@^3
```

### Express

```bash
pnpm add @inferdi/inferdi @inferdi/express express@^5
pnpm add -D @types/express@^5
```

### Elysia 1

```bash
pnpm add @inferdi/inferdi @inferdi/elysia 'elysia@^1.4.20'
```

### Elysia 2

```bash
pnpm add @inferdi/inferdi@^7.0.2 @inferdi/elysia2@^7.0.2 elysia@^2.0.0-rc.7
```

For Elysia, run the command for your framework version. The [Elysia 2 guide](../adapters/elysia2) lists the Node HTTP adapter and Bun versions tested with rc.7.
