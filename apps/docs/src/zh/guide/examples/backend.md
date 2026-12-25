# 后端框架

每个后端示例都只构建一次根容器，为每个 HTTP 请求创建一个请求作用域，通过框架原生的请求或上下文对象暴露该作用域，并在适配器支持的生命周期边界释放它。

它们共用 [`examples/_shared/container.ts`](https://github.com/inferdi/inferdi/blob/main/examples/_shared/container.ts)，因此下面的差异主要体现在框架的生命周期钩子和适配器 API 上。

| 示例 | 适配器 |
| --- | --- |
| [`fastify.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/fastify.ts) | [`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) |
| [`hono.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/hono.ts) | [`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono) |
| [`koa.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/koa.ts) | [`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa) |
| [`express.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/express.ts) | [`@inferdi/express`](https://github.com/inferdi/inferdi/tree/main/packages/express) |
| [`elysia.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/elysia.ts) | [`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) (Elysia `^1.4.20`) |
| `elysia2.ts` | [`@inferdi/elysia2`](../../adapters/elysia2) (Elysia `^2.0.0-rc.7`) |

## Fastify

<<< ../../../../../../examples/backend/fastify.ts

仓库文件：[`examples/backend/fastify.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/fastify.ts)

## Hono

此示例使用 npm 上的 `@inferdi/hono` 7.0.2 或更高版本，兼容 Hono 4 和 5。下游中间件结束后会释放各请求作用域。在服务器关闭钩子中调用 `await root.dispose()`。

<<< ../../../../../../examples/backend/hono.ts

仓库文件：[`examples/backend/hono.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/hono.ts)

## Koa

<<< ../../../../../../examples/backend/koa.ts

仓库文件：[`examples/backend/koa.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/koa.ts)

## Express

<<< ../../../../../../examples/backend/express.ts

仓库文件：[`examples/backend/express.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/express.ts)

## Elysia 1 {#elysia}

<<< ../../../../../../examples/backend/elysia.ts

仓库文件：[`examples/backend/elysia.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/elysia.ts)

## Elysia 2

<<< ../../../../../../examples/backend/elysia2.ts
