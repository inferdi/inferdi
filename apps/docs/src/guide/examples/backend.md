# Backend Frameworks

Each backend example builds the root container once, creates one request scope per HTTP request, exposes the scope through the framework-native request or context object, and disposes it at the lifecycle boundary supported by the adapter.

They share [`examples/_shared/container.ts`](https://github.com/inferdi/inferdi/blob/main/examples/_shared/container.ts), so the differences below are the framework lifecycle hooks and adapter APIs.

| Example                                                                                  | Adapter                                                                             |
|------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------|
| [`fastify.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/fastify.ts) | [`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) |
| [`hono.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/hono.ts)       | [`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono)       |
| [`koa.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/koa.ts)         | [`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa)         |
| [`express.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/express.ts) | [`@inferdi/express`](https://github.com/inferdi/inferdi/tree/main/packages/express) |
| [`elysia.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/elysia.ts)   | [`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) (Elysia `^1.4.20`) |
| `elysia2.ts` | [`@inferdi/elysia2`](../../adapters/elysia2) (Elysia `^2.0.0-rc.7`) |

## Fastify

<<< ../../../../../examples/backend/fastify.ts

Repository file: [`examples/backend/fastify.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/fastify.ts)

## Hono

The example works with Hono 4 and 5 using `@inferdi/hono` 7.0.2 or later from npm. It disposes each request scope when downstream middleware completes. Call `await root.dispose()` from the server shutdown hook.

<<< ../../../../../examples/backend/hono.ts

Repository file: [`examples/backend/hono.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/hono.ts)

## Koa

<<< ../../../../../examples/backend/koa.ts

Repository file: [`examples/backend/koa.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/koa.ts)

## Express

<<< ../../../../../examples/backend/express.ts

Repository file: [`examples/backend/express.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/express.ts)

## Elysia 1 {#elysia}

<<< ../../../../../examples/backend/elysia.ts

Repository file: [`examples/backend/elysia.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/elysia.ts)

## Elysia 2

<<< ../../../../../examples/backend/elysia2.ts
