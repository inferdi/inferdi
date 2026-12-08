---
description: "Why choose InferDI for TypeScript? Check dependency graphs at compile time, diagnose runtime wiring in development, and ship a compact production container."
---

# Why InferDI

Choose InferDI when you want TypeScript to check how your application fits together and you need a container to manage instances across requests, jobs, or other lifecycles. You write the wiring in ordinary TypeScript, exercise it with detailed diagnostics in development, and deploy the same composition code with a smaller production runtime.

## Check the dependency graph in your editor {#composition-checked-as-one-graph}

A container can return a typed `AuditLog` and still know very little about how it was assembled. InferDI carries each declared key, service type, lifetime, and readiness requirement forward in the type of the container. TypeScript can check the next registration against the graph you have already built.

```ts twoslash
// @errors: 2554
import { Container } from '@inferdi/inferdi'

class RequestContext {
  requestId = ''
}

class AuditLog {
  constructor(readonly context: RequestContext) {}
}

new Container()
  .registerClass('requestContext', RequestContext, [], 'scoped')
  .registerClass('auditLog', AuditLog, ['requestContext']) // [!code error]
```

The constructor argument has the right type. The lifetime is the problem. `auditLog` defaults to singleton and would retain request state across requests. TypeScript flags the registration. Give the audit log the `scoped` lifetime if it needs request context. The compiler can also catch missing or duplicate keys, incompatible constructor arguments, and reads that need async resolution or inputs the scope has yet to receive. A service refactor can surface broken wiring in the editor before you invoke a route. [Type Safety](../core/type-safety)

## One API. One contract. Two optimized runtimes.

TypeScript checks the graph you can describe in types. Some facts depend on execution, such as which branch writes a key or whether a captured scope is still open. Run your application’s composition and lifecycle tests with the development runtime. If a callback reads an already cached service through a scope whose parent has closed, development reports `CONTAINER_DISPOSED`. Its errors can identify the operation, service key, and resolution path when available.

Development and production are separate implementations of the same application contract. For a valid graph, both preserve the same instance reuse, Promise identity, initialization order, and resource ownership. The loader chooses an implementation when it resolves the package entry. Development can track resolution paths and inspect cached reads. Production ships the code needed for resolution and cleanup, free of diagnostic bookkeeping and mode switches.

Exercise the same graph with both runtimes and verify your build. [Development and Production](./runtime-selection)

## Keep production resolution small {#a-small-runtime-with-real-work}

When `get()` finds the key in the current container’s cache, production returns it after one `Map.get()`. It can skip the registry lookup and constructor call. On a miss, the container follows the registrations you wrote, resolves the declared dependencies, and caches instances according to their lifetime. The core has zero runtime dependencies, and resolution uses neither metadata reflection nor proxies.

InferDI 7.0’s production ESM entry bundles to **9,021 bytes minified and 3,210 bytes gzip** (esbuild, Node 16 target).

[Performance](./performance) compares the two runtimes and describes what these measurements cover.

## Keep the container at the composition root {#business-logic-stays-ordinary}

<span id="what-it-adds-to-manual-wiring"></span>

Manual constructor injection is a sound choice for a small graph. It gives you explicit dependencies and checks each `new` call. As the graph grows, you also have to coordinate which instances to reuse, which are ready in a given scope, and who closes them. InferDI gives that assembly code a graph-wide contract while keeping the classes and functions you already write.

Choose implementations and list their dependencies in the composition root. Your services receive ordinary arguments and can stay independent of container imports, decorators, and service lookups. A unit test can construct a service with a fake dependency. Changing a registration or switching frameworks stays a concern of composition and integration code. [Composition Root](./composition-root)

## Give each unit of work a lifetime {#explicit-scopes-and-ownership}

A request scope can inherit a shared client and supply its own request context. The graph types track when that context is available. You can declare an asynchronously initialized client so its class consumers resolve asynchronously too, or declare a lazy dependency to defer lookup until it is used. As the application grows, typed modules let you move registrations into separate files while checking each module’s requirements where you compose it.

Lifetimes also give resources an owner. The cache owner releases its disposable class and factory instances when you close it. Values you supply and transient results stay caller-owned. That gives you a place to share an instance and a clear point to release it. [Scopes and Disposal](../core/scopes) · [Async Dependencies](../core/async-dependencies) · [Lazy Injection](../core/lazy-injection) · [Modules](../core/modules)

## Use the lifecycle your framework already provides

In Fastify, Hono, Koa, Express, and Elysia, the adapters expose a typed container or request scope and can release owned scopes at the framework’s supported lifecycle boundary. In React, a provider exposes an application-owned container to typed hooks, with an optional managed scope provider for client-side ownership. You keep your framework’s routing and rendering, and the same composition code can serve an HTTP entry point or a worker. [Framework Adapters](../adapters/)

## Know where the DI contract ends {#where-the-guarantees-stop}

InferDI checks declared dependencies, their availability, and the lifecycle operations it can observe. TypeScript’s structural types establish compatibility of shape. Your application still chooses what those values mean, validates domain inputs, and decides when work begins and ends. Development diagnostics can trace DI operations, with visibility limited by what the runtime can observe across arbitrary asynchronous code.

Build a graph and see where those checks appear. [Quick Start](./quick-start)
