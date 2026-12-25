---
description: "Look up the InferDI core API for TypeScript. Find methods to register and resolve services, create scopes, compose modules, and dispose resources."
---

# API Summary

This page summarizes the public core API. See the package README and TypeScript declarations for exact generic definitions.

## Container

```ts
import {
  Container,
  type DependenciesMap,
  type Lazy,
  type AsyncLazy,
  type LazySpec,
  type AsyncLazySpec,
  type AsyncSpec,
  type Module,
  type Lifetime,
  type ScopeInputMap,
  type Spec,
  type SpecMap,
  type WithRequirements,
  type WithScope,
  type ModuleContainer
} from '@inferdi/inferdi'
```

```ts
class Container<T extends DependenciesMap = Record<never, never>> {
  constructor()

  declareScopeInputs<Inputs>()
  registerClass(key, Ctor, deps, lifetime?, lazyKey?)
  registerFactory(key, factory, lifetime?)
  registerFactory(key, factory, lifetime, lazyKey)
  registerFactory(key, factory, deps, lifetime?)
  registerFactory(key, factory, deps, lifetime, lazyKey)
  registerAsyncFactory(key, factory, deps, lifetime?, lazyKey?)
  registerValue(key, value)
  use(fn)

  createScope(inputs?)
  get(syncReadyKey)
  getAsync(readyKey): Promise
  has(key: string | symbol): boolean

  get disposed(): boolean
  dispose(): Promise<void>
  [Symbol.dispose](): void
  [Symbol.asyncDispose](): Promise<void>
}
```

`new Container()` starts with an empty graph. Use registration methods to build the graph and `Container<Graph>` to describe a container that has already been built.

## Runtime selection {#container-options}

On npm, `@inferdi/inferdi` selects development when the loader enables the `development` condition and production otherwise. The root declarations expose the application API in either case. JSR uses production at the root.

Use `@inferdi/inferdi/production` or `@inferdi/inferdi/development` to select a runtime explicitly. `@inferdi/inferdi/testing` exposes the same constructor as `/development` within ESM or CJS, including `.override()`.

## Registration Methods

| Method | Callback input | Stored graph type | Resolve with |
| --- | --- | --- | --- |
| `registerClass` | Constructor arguments from `deps` | `Spec` or propagated `AsyncSpec` | `get` or `getAsync` |
| `registerFactory(key, factory, ...)` | Lifetime-filtered read-only resolver | `Spec` of the factory result | `get` |
| `registerFactory(key, factory, deps, ...)` | Resolver limited to `deps` | Requirement-aware `Spec` | `get` |
| `registerAsyncFactory` | Positional values; declarative async deps are awaited | `AsyncSpec<Awaited<ReturnType>>` | `getAsync` |
| `registerValue` | None | Externally owned singleton `Spec` | `get` |

[Factories](../core/factories) explains which overloads contribute to the inferred result and how explicit service types affect checking.

`registerClass`, `registerFactory`, and `registerAsyncFactory` accept `singleton`, `scoped`, and `transient` lifetimes. A `registerFactory` companion requires an explicit lifetime, including `'singleton'`. `registerValue` is always singleton and externally owned.

A `lazyKey` on `registerClass` or `registerFactory` adds a managed `LazySpec`. An async-propagated class instead adds an `AsyncLazySpec`. A Promise-valued `registerFactory` remains a synchronous `Spec<Promise<T>>`, and its companion remains `Lazy<Promise<T>>`; use `registerAsyncFactory` when the graph should store the final service type.

`registerClass`, `registerFactory`, and `registerAsyncFactory` accept `Lifetime | undefined`. An undefined lifetime selects the singleton default. The type checker considers up to the last eight public constructor overloads. For an earlier signature, pass the constructor through a variable typed with that signature.

`registerAsyncFactory` accepts the same lifetimes and an optional fifth `lazyKey`. It records the final service type as `AsyncSpec`; the companion is `AsyncLazySpec<Awaited<ReturnType>, L>`. Dependent classes inherit async status from the target key, while a consumer of the wrapper remains synchronous. Use `getAsync()` for the target and `get()` for the wrapper.

`registerAsyncFactory` and any `registerClass` call whose tuple may select an async key require readonly dependencies. InferDI records the order of the dependency keys at registration time. Inline literals infer readonly tuples; sync-only `registerClass` calls keep mutable-tuple compatibility.

The deps-aware `registerFactory` and `registerAsyncFactory` use the same argument order but different callback contracts. The former receives a resolver limited to `deps`; the latter receives the dependency values positionally:

```ts
registerFactory(key, resolverFactory, deps, lifetime, lazyKey)
registerAsyncFactory(key, valueFactory, deps, lifetime, lazyKey)
```

Development rejects replacements of active or cached services. It can also reject a replacement when a cached consumer has read the dependency, even if the dependency itself was transient. Some completed reads leave no trace that can block an override. Build a fresh graph or scope when a test needs a different dependency.

The replacement must be assignable to every possible registration for the selected keys. A single `Spec<number | string>` accepts either type. If branches register `Spec<number>` and `Spec<string>` separately, choose the replacement in the branch that builds the concrete graph.

Each call with a union key, broad `string` or `symbol`, or a pattern such as `` `plugin:${string}` `` registers one actual key. The graph reserves all candidates for collision checks. Typed reads, dependency lists, overrides, and service map helpers use known keys. The primary key and its lazy companion are tracked separately. Named modules can declare possible outputs with `Module<Requirements, Provides, PossibleKeys>`.

## Scope Inputs and Resolution

`declareScopeInputs<Inputs>()` adds type-only scoped entries. `createScope(inputs)` supplies any subset of missing values and returns a container whose ready-key set reflects the provided required properties. Input values remain application-owned.

| Surface | Accepted keys |
| --- | --- |
| `get()` | Ready keys without `AsyncSpec` |
| `getAsync()` | All ready sync and declarative async keys |
| `has()` | Any string or symbol; proves registration only |

A child can observe a late ancestor registration through `.has()` even when its static graph does not include that key.

Registration captures dependency keys in order. Later changes to the original constructor or async factory dependency array have no effect.

`has()` does not prove that a key is ready or synchronous. Declared scope inputs are type-only rather than registrations, so `has()` returns `false` for them even after `createScope(inputs)` supplies their values. Read [Scope Inputs](../core/scope-inputs) for type-state refinement and [Async Dependencies](../core/async-dependencies) for Promise behavior.

## Namespace Types

```ts
namespace Container {
  type Scope<Graph>
  type KeyReservation<K>
  type ReadyKeys<C>
  type SyncReadyKeys<C>
  type Resolve<C>
  type ResolveUnwrapped<C>
  type UnwrappedValue<C, K>
  type Providers<C>
}
```

| Type | Use |
| --- | --- |
| `Container.ReadyKeys<C>` | Extract keys whose scope-input requirements have been provided; generic resolvers can pass them to `getAsync`. |
| `Container.SyncReadyKeys<C>` | Extract ready non-async keys that generic resolvers can pass to `get`. |
| `Container.Resolve<C>` | Extract a flat `{ key: Value }` map from a built container. |
| `Container.ResolveUnwrapped<C>` | Like `Resolve`, but distributively unwraps managed `LazySpec` and `AsyncLazySpec` entries to `T`; unmanaged wrapper services stay unchanged. |
| `Container.UnwrappedValue<C, K>` | Look up one unwrapped service type. |
| `Container.Providers<C>` | Create a map of provider thunks for tests; declared scope inputs are excluded. |

Generic v6 resolvers must preserve the accepted key set. Use `Container.SyncReadyKeys<C>` with `get()` and `Container.ReadyKeys<C>` with `getAsync()` instead of unconstrained `keyof T`.

## Public Types

```ts
type Lazy<T> = { readonly get: () => T }
type AsyncLazy<T> = { readonly get: () => Promise<T> }
type Lifetime = 'singleton' | 'scoped' | 'transient'
type DependenciesMap = Record<
  string | symbol,
  Spec<unknown, Lifetime> | AsyncSpec<unknown, Lifetime>
>

interface Spec<V, L extends Lifetime = 'singleton'> {
  readonly type: V
  readonly lifetime: L
  readonly async: false
}

interface AsyncSpec<V, L extends Lifetime = 'singleton'> {
  readonly type: V
  readonly lifetime: L
  readonly async: true
}

interface LazySpec<V, TargetLifetime extends Lifetime>
  extends Spec<Lazy<V>, 'transient'> {
  readonly lazyOf: TargetLifetime
}

interface AsyncLazySpec<V, TargetLifetime extends Lifetime>
  extends Spec<AsyncLazy<V>, 'transient'> {
  readonly lazyOf: TargetLifetime
}

type SpecMap<M, L extends Lifetime = 'singleton'> = {
  [P in keyof M]: Spec<M[P], L>
}
```

For named module contracts and test overrides, see [Modules](../core/modules).

The callback receives a `ModuleContainer`. Use it to read services and add registrations. A closure-style factory registered through the module view receives a read-only resolver. Apply test overrides, create scopes, and dispose through the concrete container outside the callback. Development rejects collisions with visible registrations and supplied scope inputs, including collisions from late ancestor writes.

`LazySpec` and `AsyncLazySpec` carry a private type-only mode discriminant in
the published declarations. Use the named interfaces for managed companions in
explicit `Container` and `Module` shapes. The discriminant has no runtime field
and is not exported.

`Spec`, `AsyncSpec`, `LazySpec`, and `AsyncLazySpec` describe entries in the type-level graph; their fields are not properties added to resolved service values.

`ScopeInputMap<M>` maps required finite string and symbol properties to scoped input entries. It rejects optional or numeric keys, broad index signatures, and unions with different key sets. `WithRequirements<S, K>` attaches required input keys to a graph entry and is useful in named module outputs. Exact conditional definitions remain in the published TypeScript declarations.

## Adapter API Shapes

### HTTP Adapters

Fastify, Hono, Koa, Express, and both Elysia adapters export the following.

- the integration function, such as `inferdiFastify`
- `skipInferdiDispose`
- `MaybePromise`
- structural `InferdiScope`, `InferdiRoot`, and `InferdiScopeOf` helpers
- framework-specific option and context helper types

Both Elysia adapters export `inferdiElysia`. The [Elysia 1 adapter (`@inferdi/elysia`)](../adapters/elysia) for Elysia `^1.4.20` exposes the container at `context.di`. The [Elysia 2 adapter (`@inferdi/elysia2`)](../adapters/elysia2) for `^2.0.0-rc.7` exposes it at `context.di.scope` and exports the `InferdiElysiaBinding` type for that slot.

### React Adapter

- `@inferdi/react` exports `inferdiReact`, `InferdiReactBinding`, `InferdiStableSyncKey`, `InferdiStableAsyncKey`. Call `inferdiReact` for a binding with `Provider`, `useContainer`, `useService`, `useAsyncService`, and `useAsyncServices`.
- `@inferdi/react/scopes` exports `inferdiReactScope`, `InferdiReactScopeBinding<Scope, Input>`, `InferdiReactScopeOptions<Parent, Scope, Input>`. Call `inferdiReactScope` for a child binding with `ScopeProvider`.

Use the adapter pages for exact names and lifecycle details.
