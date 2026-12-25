---
description: "查阅 InferDI 的 TypeScript 核心 API，了解如何注册和解析服务、创建作用域、组合模块以及释放资源。"
---

# API 概览

本页总结了公开的核心 API。准确的泛型定义请参阅软件包 README 和 TypeScript 声明文件。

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

`new Container()` 从空图开始。用注册方法构建依赖图，用 `Container<Graph>` 描述已经构建好的容器。

## 选择运行时 {#container-options}

在 npm 中，加载器启用 `development` 条件时，`@inferdi/inferdi` 选择开发运行时。其他情况下选择生产运行时。两种情况下，根入口的类型声明均提供应用 API。JSR 的根入口始终使用生产运行时。

可通过 `@inferdi/inferdi/production` 或 `@inferdi/inferdi/development` 显式选择运行时。在同一模块格式中，`@inferdi/inferdi/testing` 与 `/development` 提供同一个构造器及 `.override()` 方法。

## 注册方法

| 方法 | 回调输入 | 图中类型 | 解析方法 |
| --- | --- | --- | --- |
| `registerClass` | `deps` 对应的构造函数参数 | `Spec` 或传播后的 `AsyncSpec` | `get` 或 `getAsync` |
| `registerFactory(key, factory, ...)` | 按生命周期过滤的只读解析器 | 工厂结果的 `Spec` | `get` |
| `registerFactory(key, factory, deps, ...)` | 仅含 `deps` 的 resolver | 带输入要求的 `Spec` | `get` |
| `registerAsyncFactory` | 位置参数；声明式 async 依赖会先被等待 | `AsyncSpec<Awaited<ReturnType>>` | `getAsync` |
| `registerValue` | 无 | 外部所有的 singleton `Spec` | `get` |

[工厂](../core/factories)说明哪些重载参与结果推断，以及显式指定服务类型如何影响检查。

`registerClass`、`registerFactory` 和 `registerAsyncFactory` 接受 `singleton`、`scoped` 和 `transient` 三种生命周期。`registerFactory` 创建伴随项时必须显式传入生命周期，包括 `'singleton'`。`registerValue` 始终为单例，且由外部拥有。

在 `registerClass` 或 `registerFactory` 中传入 `lazyKey` 会添加一个受管理的 `LazySpec`。如果类从依赖传播得到 async 状态，则改为添加 `AsyncLazySpec`。返回 Promise 的 `registerFactory` 仍是同步的 `Spec<Promise<T>>`，其伴随项仍是 `Lazy<Promise<T>>`；若依赖图应保存最终服务类型，请使用 `registerAsyncFactory`。

`registerClass`、`registerFactory` 和 `registerAsyncFactory` 都接受 `Lifetime | undefined`。传入 `undefined` 时使用默认的 singleton 生命周期。类型检查最多考虑构造函数的最后八个公开重载。要使用更早的签名，请通过使用该签名声明的变量传入构造函数。

`registerAsyncFactory` 接受相同的生命周期和可选的第五个 `lazyKey`。主注册用 `AsyncSpec` 保存最终服务类型，伴随项类型为 `AsyncLazySpec<Awaited<ReturnType>, L>`。依赖该目标键的类会继承 async 状态，而包装器的使用者仍保持同步。目标使用 `getAsync()`，包装器使用 `get()`。

`registerAsyncFactory` 以及依赖元组可能选中异步键的 `registerClass` 调用都要求只读元组。InferDI 在注册时记录依赖键的顺序。内联字面量会推断为只读；仅同步的 `registerClass` 调用仍支持可变元组。

带依赖的 `registerFactory` 和 `registerAsyncFactory` 使用相同的参数顺序，但回调契约不同。前者接收仅限于 `deps` 的 resolver，后者按位置接收依赖值：

```ts
registerFactory(key, resolverFactory, deps, lifetime, lazyKey)
registerAsyncFactory(key, valueFactory, deps, lifetime, lazyKey)
```

开发运行时会拒绝替换正在创建或已缓存的服务。如果缓存中的消费者已读取某个依赖，即使依赖是瞬态的，替换也可能被拒绝。部分已完成的读取无法留下阻止替换的记录。测试需要其他依赖时，请创建新的依赖图或作用域。

替换值必须与所选键的每一种可能注册兼容。单个 `Spec<number | string>` 接受两种类型。如果不同分支分别注册了 `Spec<number>` 和 `Spec<string>`，请在构建具体依赖图的分支中选择替换值。

使用联合键、宽泛的 `string` 或 `symbol`，或 `` `plugin:${string}` `` 这样的模板字面量模式时，每次调用只注册一个实际键。依赖图会保留所有候选键，用于检查冲突。类型化的解析、依赖声明、覆盖操作和服务映射辅助类型只使用已确定的键。主键和惰性伴生键分别判断。命名模块可以用 `Module<Requirements, Provides, PossibleKeys>` 声明可能注册的键。

## 作用域输入与解析

`declareScopeInputs<Inputs>()` 添加仅存在于类型中的 scoped 项。`createScope(inputs)` 提供缺少值的任意子集，并返回就绪键集合与必填属性对应的容器。输入值仍由应用所有。

| API | 接受的键 |
| --- | --- |
| `get()` | 不含 `AsyncSpec` 的就绪键 |
| `getAsync()` | 所有就绪的同步键和声明式异步键 |
| `has()` | 任意 string 或 symbol；只证明注册存在 |

即使子作用域的静态图中没有该键，`.has()` 也能看到祖先稍后添加的注册。

注册时会按顺序记录依赖键。后来修改交给构造函数或异步工厂的原始依赖数组，不会影响解析。

`has()` 不能证明键已就绪或属于同步键。声明的 scope input 只存在于类型中，并不是注册；即使 `createScope(inputs)` 已提供相应值，`has()` 对这些键仍返回 `false`。类型状态细化见[作用域输入](../core/scope-inputs)，Promise 行为见[异步依赖](../core/async-dependencies)。

## 命名空间类型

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

| 类型 | 用途 |
| --- | --- |
| `Container.ReadyKeys<C>` | 提取已提供作用域输入的键；泛型解析器可将这些键传给 `getAsync`。 |
| `Container.SyncReadyKeys<C>` | 提取可由泛型解析器传给 `get` 的已就绪非异步键。 |
| `Container.Resolve<C>` | 从已构建的容器中提取一个扁平的 `{ key: Value }` 映射。 |
| `Container.ResolveUnwrapped<C>` | 类似 `Resolve`，但以 distributive 方式解包受管理的 `LazySpec` 和 `AsyncLazySpec`；普通包装器服务保持不变。 |
| `Container.UnwrappedValue<C, K>` | 查询单个已解包的服务类型。 |
| `Container.Providers<C>` | 为测试创建一组 provider thunk 的映射；声明的 scope input 会被排除。 |

v6 的泛型 resolver 必须保留可接受的键集合。`get()` 使用 `Container.SyncReadyKeys<C>`，`getAsync()` 使用 `Container.ReadyKeys<C>`，不要使用不受约束的 `keyof T`。

## 公开类型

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

具名模块的契约和测试替换规则见[模块](../core/modules)。

开发运行时会拒绝与可见注册或已提供作用域输入冲突的操作，包括祖先稍后注册造成的冲突。

`LazySpec` 和 `AsyncLazySpec` 带有私有的 type-only 判别字段。显式
`Container` 或 `Module` 形状应使用这些具名类型。该字段没有运行时值，也不导出。

`Spec`、`AsyncSpec`、`LazySpec` 和 `AsyncLazySpec` 描述类型级依赖图中的条目；它们的字段不会添加到解析得到的服务值上。

`ScopeInputMap<M>` 把必填且有限的 string/symbol 属性映射为 scoped input 项。它会拒绝可选键、数字键、宽泛索引签名以及键集合不同的联合类型。`WithRequirements<S, K>` 把所需输入键附加到依赖图条目上，适合用于具名模块输出。准确的条件类型定义以发布的 TypeScript 声明为准。

## 适配器 API 形态

### HTTP 适配器

Fastify、Hono、Koa、Express 和两个 Elysia 适配器均提供以下导出。

- 集成函数，例如 `inferdiFastify`
- `skipInferdiDispose`
- `MaybePromise`
- 结构化的 `InferdiScope`、`InferdiRoot` 和 `InferdiScopeOf` 辅助类型
- 框架专属的选项与上下文辅助类型

两个 Elysia 适配器都导出 `inferdiElysia`。[Elysia 1 适配器（`@inferdi/elysia`）](../adapters/elysia)用于 Elysia `^1.4.20`，通过 `context.di` 提供容器。[Elysia 2 适配器（`@inferdi/elysia2`）](../adapters/elysia2)用于 `^2.0.0-rc.7`，通过 `context.di.scope` 提供容器，并为该字段导出 `InferdiElysiaBinding` 类型。

### React 适配器

- `@inferdi/react` — `inferdiReact`, `InferdiReactBinding`, `InferdiStableSyncKey`, `InferdiStableAsyncKey`。`inferdiReact` 返回的绑定提供 `Provider`、`useContainer`、`useService`、`useAsyncService` 和 `useAsyncServices`。
- `@inferdi/react/scopes` — `inferdiReactScope`, `InferdiReactScopeBinding<Scope, Input>`, `InferdiReactScopeOptions<Parent, Scope, Input>`。子绑定还提供 `ScopeProvider`。

准确名称和生命周期细节请参阅各适配器页面。
