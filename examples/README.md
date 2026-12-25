# InferDI examples

Follow an HTTP request from middleware to a typed service, give a React page its own scope, or release resources when a queue job finishes. [Find your stack](#find-your-stack) to open the source files.

**[TypeScript quick start](https://inferdi.com/guide/quick-start)** · [Examples on inferdi.com](https://inferdi.com/guide/examples) · [Core package](../packages/inferdi/README.md)

## Run your first example with Node.js

Copy [`node-esm.mjs`](./javascript/node-esm.mjs) into an empty directory outside this workspace. With Node.js and pnpm installed, run these commands there.

```sh
pnpm add @inferdi/inferdi@7
node node-esm.mjs
```

The example registers a logger and a token, injects both into `UserService` and prints `{ id: '42', name: 'Alice' }`. It uses a dummy token. Keep real credentials out of logs.

For CommonJS, copy [`node-commonjs.cjs`](./javascript/node-commonjs.cjs) instead and run `node node-commonjs.cjs`. Both examples use `// @ts-check` and JSDoc. Uncomment the second registration chain to see your editor flag the reversed constructor arguments.

## Find your stack

| Use case | Source files |
| --- | --- |
| JavaScript | [Node ESM](./javascript/node-esm.mjs) · [CommonJS](./javascript/node-commonjs.cjs) · [Browser with Vite](./javascript/browser-vite.js) |
| HTTP request scopes | [Fastify](./backend/fastify.ts) · [Hono](./backend/hono.ts) · [Express](./backend/express.ts) · [Koa](./backend/koa.ts) · [Elysia 1](./backend/elysia.ts) · [Elysia 2](./backend/elysia2.ts) |
| RPC and GraphQL | [tRPC](./api-layers/trpc.ts) · [Apollo Server](./api-layers/apollo-server.ts) · [GraphQL Yoga](./api-layers/graphql-yoga.ts) |
| Server actions and loaders | [Next.js App Router](./fullstack/next-app-router.ts) · [Remix](./fullstack/remix.ts) |
| HTTP runtimes | [Node.js](./runtimes-edge/node-http.ts) · [Bun](./runtimes-edge/bun-serve.ts) · [Deno](./runtimes-edge/deno-http.ts) |
| Edge platforms | [Cloudflare Workers](./runtimes-edge/cloudflare-workers.ts) · [Vercel Edge](./runtimes-edge/vercel-edge.ts) · [Deno Deploy](./runtimes-edge/deno-deploy.ts) · [Supabase Edge Functions](./runtimes-edge/supabase-edge-functions.ts) |
| Pages and screens | [React](./frontend/react.tsx) · [React Native](./frontend/react-native.tsx) · [Vue 3](./frontend/vue.ts) · [Svelte](./frontend/svelte.ts) |
| Bots and queues | [Telegraf](./workers-cli/telegraf.ts) · [grammY](./workers-cli/grammy.ts) · [BullMQ](./workers-cli/bullmq.ts) |
| CLI commands | [Commander](./workers-cli/commander.ts) · [Yargs](./workers-cli/yargs.ts) |

Framework examples are snippets for an existing application. Install their dependencies and check the [adapter guides](https://inferdi.com/adapters/) for compatible versions. If a snippet imports `../_shared/container.js` or `../_shared/container.ts`, copy [the shared builder](./_shared/container.ts) too or point the import at your own graph. Typecheck the result in your project.

## Follow one request through the graph

1. **Build the root once.** In [`_shared/container.ts`](./_shared/container.ts), `buildRootContainer()` composes a module with a shared logger, a clock that loads on first use and an async database connection. The database is a stub, so you can explore the graph without running PostgreSQL.
2. **Supply request data.** The [Hono example](./backend/hono.ts) calls `createRequestScope()` with a request ID and optional user ID. That supplies the [scope input](https://inferdi.com/core/scope-inputs) required by `UserService`.
3. **Resolve the service.** The route awaits `c.var.di.getAsync('users')` because `UserService` depends on the async database. Each request gets its own service instance while the root shares the connection.
4. **Test the same graph.** [`_shared/testing.ts`](./_shared/testing.ts) uses `@inferdi/inferdi/testing` to replace the logger, database and clock before the first lookup. The separate `buildTestContainerFromApplication()` example requires the npm [development condition](https://inferdi.com/guide/runtime-selection).

## When should the scope close?

Close a scope after the last operation that uses its services. The right moment depends on who owns the work.

- **Commands and jobs.** [BullMQ](./workers-cli/bullmq.ts) uses `await using` to release the job scope when the processor exits. This works when all work that uses the scope finishes inside the function.
- **HTTP and streaming.** [Express](https://inferdi.com/adapters/express#streaming-and-background-work) and [Koa](https://inferdi.com/adapters/koa#streaming) wait for the response to finish or close. [Hono](https://inferdi.com/adapters/hono#streaming) cleans up when downstream middleware returns. A stream that still uses scoped services needs a longer lifetime.
- **UI.** The [React example](./frontend/react.tsx) uses [managed scopes](https://inferdi.com/adapters/react#managed-child-scopes) to create a scope after commit and dispose it on replacement or unmount. The [React Native example](./frontend/react-native.tsx) manages its own scope locally.

Closing a child scope leaves root singletons alive. Dispose the root at application shutdown. The [Fastify example](./backend/fastify.ts) delegates that step to the plugin with `disposeRootOnClose`.

## Check the shared examples locally

Run these commands from the repository root.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm run examples:typecheck
```

This checks [`container.ts`](./_shared/container.ts), [`testing.ts`](./_shared/testing.ts), and [`backend/hono.ts`](./backend/hono.ts) against the local core and Hono adapter source. The Hono CI matrix checks the example with both Hono 4 and 5. The other framework snippets need their own application dependencies.
