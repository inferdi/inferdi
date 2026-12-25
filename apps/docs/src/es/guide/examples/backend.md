---
description: "Compara los scopes por petición de InferDI en Fastify, Hono, Koa, Express y Elysia. Cada ejemplo muestra cuándo se crean y se liberan los recursos."
---

# Frameworks de backend

Cada ejemplo de backend construye el contenedor raíz una sola vez, crea un scope de petición por cada petición HTTP, expone el scope a través del objeto de petición o contexto nativo del framework y lo libera en el límite del ciclo de vida que admite el adaptador.

Comparten [`examples/_shared/container.ts`](https://github.com/inferdi/inferdi/blob/main/examples/_shared/container.ts), de modo que las diferencias que se muestran a continuación están en los hooks del ciclo de vida del framework y en las API de los adaptadores.

| Ejemplo                                                                                  | Adaptador                                                                           |
|------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------|
| [`fastify.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/fastify.ts) | [`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) |
| [`hono.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/hono.ts)       | [`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono)       |
| [`koa.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/koa.ts)         | [`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa)         |
| [`express.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/express.ts) | [`@inferdi/express`](https://github.com/inferdi/inferdi/tree/main/packages/express) |
| [`elysia.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/elysia.ts)   | [`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) (Elysia `^1.4.20`) |
| `elysia2.ts` | [`@inferdi/elysia2`](../../adapters/elysia2) (Elysia `^2.0.0-rc.7`) |

## Fastify

<<< ../../../../../../examples/backend/fastify.ts

Archivo del repositorio: [`examples/backend/fastify.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/fastify.ts)

## Hono

El ejemplo funciona con Hono 4 y 5 usando `@inferdi/hono` 7.0.2 o posterior desde npm. El scope de cada petición se libera cuando termina el middleware posterior. Llama a `await root.dispose()` en el hook de apagado del servidor.

<<< ../../../../../../examples/backend/hono.ts

Archivo del repositorio: [`examples/backend/hono.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/hono.ts)

## Koa

<<< ../../../../../../examples/backend/koa.ts

Archivo del repositorio: [`examples/backend/koa.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/koa.ts)

## Express

<<< ../../../../../../examples/backend/express.ts

Archivo del repositorio: [`examples/backend/express.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/express.ts)

## Elysia 1 {#elysia}

<<< ../../../../../../examples/backend/elysia.ts

Archivo del repositorio: [`examples/backend/elysia.ts`](https://github.com/inferdi/inferdi/blob/main/examples/backend/elysia.ts)

## Elysia 2

<<< ../../../../../../examples/backend/elysia2.ts
