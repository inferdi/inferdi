# 迁移

InferDI 按主版本记录破坏性变更。权威来源仍然是 [`packages/inferdi/MIGRATION.md`](https://github.com/inferdi/inferdi/blob/main/packages/inferdi/MIGRATION.md)，但当前的迁移路径在此处进行了汇总。

## 迁移到 7.0

删除构造器参数和 `ContainerOptions` 的导入。需要 `.override()` 的测试应从 `@inferdi/inferdi/testing` 导入容器。两种运行时均保留实际的父级链，创建子作用域后仍可添加未使用的键。

关于如何验证依赖图和构建产物，参见[开发版与生产版](../guide/runtime-selection)。

在 npm 中，加载器启用 `development` 条件时，`@inferdi/inferdi` 选择开发运行时。其他情况下选择生产运行时。两种情况下，根入口的类型声明均提供应用 API。JSR 的根入口始终使用生产运行时。

将已安装的 `@inferdi/*` 包从 6.1.1 一并升级到 7.0.0。

- `.override()` 会检查替换值是否符合每个候选键对应的服务类型。选择某个服务专用的值之前，请先缩小键的类型。如果封装函数转发的是键值元组的联合类型，请先根据第一个元素缩小元组类型。 [测试与覆盖](../core/testing)
- 请在 `.use()` 回调之外，对类型完整的依赖图执行测试替换或提供作用域输入。输入键应使用有限的字面量键或唯一的 symbol 键。如果多个分支为同一个键注册了不同类型，请在具体分支中执行替换。
- 联合键、宽泛键和模板模式会保留所有候选键。如果只是选择实现，请使用固定服务键。如果需要保留有限集合中的键名，请在注册前缩窄类型，并在选中的分支返回读取函数。任意运行时名称可放入应用自己的注册表。命名模块通过 `Module` 的第三个类型参数声明可能注册的键。 [API](./api)
- `.has()` 返回布尔值。调用 `.get()` 或 `.getAsync()` 之前，请将动态键与已知图键比较。`.use()` 的每个分支都必须注册相同的新键。
- `new Container()` 从空图开始。用注册方法构建依赖图，用 `Container<Graph>` 描述已经构建好的容器。 每个实际传入的位置依赖都必须是字符串或符号键。关闭 `exactOptionalPropertyTypes` 时，请用不同长度的元组联合表示省略，例如 `readonly [] | readonly ["db"]`。
- 将 `.use<OutputMap>(fn)` 替换为 `.use(fn)` 或 `.use<typeof fn>(fn)`。显式写法 `.use<Requirements, Provides, PossibleKeys>(fn)` 仍可使用。 通过 `ModuleContainer` 视图注册服务，并同步返回同一个视图。如果回调返回其他对象，开发运行时会报告 `MODULE_RESULT`。已完成的注册会保留。回调只能要求 `ModuleContainer` 上存在的属性。 [模块](../core/modules)
- `Spec` 现在表示同步依赖图条目。手写同步条目的类型时，请使用 `Spec`，或添加 `readonly async: false`。声明式异步条目继续使用 `AsyncSpec`，可能是同步或异步的键使用 `getAsync()`。
- 将 `AppDI.createScope()` 改为 `@inferdi/react/scopes` 中的 `inferdiReactScope(AppDI, {createScope: (parent) => parent.createScope()})`。如果原来用 `setupScope` 做异步初始化，请改用 Suspense 下的声明式异步服务。如果必须等初始化完成后才能访问作用域，请在应用代码中创建并准备作用域，再交给 `Provider`，并由应用负责释放。原来的 `disposeScope` 可改用容器的资源释放协议，也可由应用自行管理。可选的 `onDisposeError` 回调必须同步返回 `undefined`。
- Hono 和 Koa 的 setup 回调可以读取已公开的作用域。如果不兼容的键类型在调用适配器时已知，两个适配器都会报告类型错误。仅在应用上声明的键会在处理请求时检查。使用 `requestScope` 等独立键可以保留上游的 `di`。

## 迁移到 6.0

本摘要假定从稳定版 `5.0.7` 升级。请将所有已安装的 `@inferdi/*` 包升级到
`6.0.0`；适配器要求 `@inferdi/inferdi@^6.0.0`。

- 将 `RegistrationKind` 替换为 `Lifetime`，将 `Spec.kind` 替换为 `Spec.lifetime`；不保留弃用别名。
- 稳定版 v5 没有带 deps 的 `registerFactory` overload。V6 新增 `registerFactory(key, factory, deps, ...)`；只有使用过预发布形式 `registerFactory(key, deps, factory, ...)` 的用户才需要调整参数顺序。同步工厂伴随项必须显式传入生命周期，包括 `'singleton'`。
- 将 v5 的 `{strict: false}` 替换为 `{fast: true}`，将 `{strict: true}` 替换为默认值或 `{fast: false}`。boolean 的含义相反。预发布的 `mode` 选项已移除。
- 具名 `Module<TRequirements, TProvides>` 接受带额外注册的实际图，保留这些项，精确检查要求并拒绝输出冲突。`new Container(parent)` 不再公开，请使用 `createScope()`。
- 如果显式标注了回调类型，请将参数改为 `ModuleContainer<Requirements>`，或为整个函数标注 `Module<Requirements, Provides>`。
- 注册现在会拒绝任何可能与已有主键或 lazy 键重叠的键类型。请把宽泛键或联合键收窄到新成员；需要替换时使用 `.override()`。
- V6 通过 `declareScopeInputs<Inputs>()` 和 `createScope(inputs)` 新增仅存在于类型层的作用域输入。现有无参数作用域保持 v5 的行为。
- V6 为声明式异步依赖新增 `registerAsyncFactory`、`AsyncSpec` 和 `getAsync()`。返回 Promise 的 `registerFactory` 仍是同步图服务，并继续通过 `get()` 解析。
- 依赖失败沿多个缓存 Promise 传播时，异步 teardown 只报告一次共享的 rejection 对象。同步 teardown 会在抛出异步误用错误前观察原生 Promise 的拒绝。

### 泛型 resolver 使用就绪键

`.get()` 现在只接受已提供作用域输入的就绪同步键。没有作用域输入的具体容器仍保留原来的同步键集合。使用 `K extends keyof T` 的泛型辅助函数需要保留就绪状态和异步状态。

```ts
// Before
function resolve<T extends DependenciesMap, K extends keyof T>(
  container: Container<T>,
  key: K
) {
  return container.get(key)
}

// After
function resolve<
  T extends DependenciesMap,
  K extends Container.SyncReadyKeys<Container<T>>
>(container: Container<T>, key: K) {
  return container.get(key)
}
```

调用 `getAsync()` 的泛型 helper 应使用 `Container.ReadyKeys<Container<T>>`。泛型 `T extends DependenciesMap` 可能包含声明式异步项，也可能包含因缺少作用域输入而不可用的服务。

### Lazy 伴随项使用具名 spec

`LazySpec` 现在包含私有的 type-only mode brand，v6 同时新增
`AsyncLazySpec`。显式 `Container` 和 `Module` 形状必须使用这些具名导出，
不能再结构化复写 `{type, lifetime, lazyOf}`。该 brand 没有运行时字段。

`registerAsyncFactory` 的第五个 `lazyKey` 生成 `AsyncLazy<T>`。异步类使用同一
wrapper，sync/async mixed 类生成 `Lazy<T> | AsyncLazy<T>`。Promise-valued
`registerFactory` 仍生成 `Lazy<Promise<T>>`。`Container.ResolveUnwrapped`
以 distributive 方式解包所有受管理模式。

新的键集合见 [API 概览](./api)、[作用域输入](../core/scope-inputs)和[异步依赖](../core/async-dependencies)。

## 迁移到 5.0

最初的 v5 版本仅涉及适配器。此次版本号提升用于保持所有已发布软件包的版本一致，并使各框架适配器统一到同一套清理契约上。后续 v5 构建还会强制子作用域所有权，并收紧下述 `{fast: true}` 契约。

适配器契约现在共享以下规则：

- `createScope`、`setupScope`、`disposeScope`、`autoDispose` 和 `onDisposeError` 使用相同的术语。
- `MaybePromise`、`InferdiScope`、`InferdiRoot` 和 `InferdiScopeOf` 在各适配器间统一导出。
- 如果 `setupScope` 失败，适配器只会暴露原始的 setup 错误。
- 在 setup 清理过程中发生的清理失败会被路由到 `onDisposeError` 或适配器接收器。
- 失败的请求即使在调用 `skipInferdiDispose` 之后，仍会释放其作用域，但已记录的 Express 限制除外。
- 清理钩子在运行期间能看到公开的作用域槽位。

### Scoped 解析需要子作用域

在默认的 `{fast: false}` 契约下，从根容器解析 scoped 键现在会抛出 `Scoped "key" cannot be resolved from the root container. Use createScope().`。请通过 `const scope = root.createScope()` 创建子容器，再调用 `scope.get(scopedKey)`，并在对应的生命周期边界释放该子容器。`{fast: true}` 会跳过这项运行时检查，但 scoped 服务仍应从子作用域解析。

### `fast: true` 的固定依赖图契约

`new Container({fast: true})` 会从 scope 直接读取不可变的根
注册表，避免遍历父链，并把委托解析的 singleton 镜像到 scope 缓存中。
strict scope 不再保留父级查找快照，而是在每次本地未命中时遍历精确的
父链，因此无需失效记账或每个 scope 的查找元数据，也能立即看到依赖树
变更。owned 实例的身份去重在两种模式下都于 disposal 阶段执行。请通过
单一线性 fluent 链对每个运行时键只注册一次，在首次解析或创建 scope
前完成注册，激活后保持依赖树不可变，并先释放子 scope，再释放其祖先。
热重载以及任何激活后仍会变更的依赖树都应使用 `{fast: false}`。

### 适配器说明

| 软件包                                                                             | 迁移说明                                                                                                                          |
|---------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| [`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) | 将 `logDisposeError` 重命名为 `onDisposeError`；`InferdiScope.dispose()` 可以返回 `void` 或 `Promise<void>`；新增了 `disposeScope`、`autoDispose`、`skipInferdiDispose` 和 `InferdiScopeOf`。 |
| [`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono)    | `next()` 之后的清理失败会被记录或发送到 `onDisposeError`；它们不再替换一个成功的响应。setup 清理不再抛出 `AggregateError`。                            |
| [`@inferdi/express`](https://github.com/inferdi/inferdi/tree/main/packages/express) | `onDisposeError` 现在是 setup 清理与响应完成的逐错误接收器。对于已被处理的路由错误，Express 无法强制释放被跳过的作用域。                                        |
| [`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa)     | setup 清理只暴露 setup 错误。下游错误即使在调用 `skipInferdiDispose(ctx)` 之后仍会触发释放。                                                                                    |
| [`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia)  | setup 清理只暴露 setup 错误。清理失败会被发送到 `onDisposeError` 或 `console.error`。                                                                                         |

## 迁移到 4.0

v4 收紧了 `Lazy<T>` 的生命周期语义。受管理的惰性伴生项现在会保留目标生命周期。单例只能注入 `Lazy<singleton>`。

主要变化：

- `AllowedDeps<T, 'singleton'>` 不再接受任意的 `Lazy<V>`。
- `LazySpec<V, TargetKind>` 成为公开类型，用于显式的容器和模块形态。
- 运行时的惰性豁免只在目标种类为 `singleton` 时适用。
- 注入了 `Lazy<scoped>` 或 `Lazy<transient>` 的单例，必须改变目标生命周期或消费者生命周期。

常见修复方式：

```ts
// v3
.registerClass('req', RequestContext, [], 'scoped', 'reqLazy')
.registerClass('app', AppService, ['reqLazy'], 'singleton')

// v4: make the consumer scoped
.registerClass('req', RequestContext, [], 'scoped', 'reqLazy')
.registerClass('app', AppService, ['reqLazy'], 'scoped')
```

```ts
// v3
type Deps = SpecMap<{ clock: Clock }> & {
  clockLazy: Spec<Lazy<Clock>, 'transient'>
}

// v4
type Deps = SpecMap<{ clock: Clock }> & {
  clockLazy: LazySpec<Clock, 'singleton'>
}
```

## 迁移到 3.0

v3 将生命周期安全性引入了类型系统。运行时行为保持兼容，默认运行时守卫仍作为纵深防御保留。

主要变化：

- `DependenciesMap` 的条目从裸的服务类型变为 `Spec<V, Kind>`。
- `RegistrationKind`、`Spec<V, K>` 和 `SpecMap<M, K>` 成为公开导出项。
- `registerFactory` 会为单例工厂收窄其 `c` 参数。
- `registerClass` 会为单例注册过滤 `deps`。
- `override(key, value)` 会保留原始的生命周期种类。
- `new Container({fast: true})` 可以在完成依赖图审计后禁用运行时的循环与生命周期守卫。

常见修复方式：

```ts
// v2
const c = new Container() as Container<{ a: A; b: B }>

// v3
const c = new Container() as Container<SpecMap<{ a: A; b: B }>>
```

```ts
// v2
const mod: Module<{ cfg: Config }, { db: Db }> = (c) => ...

// v3
const mod: Module<
  SpecMap<{ cfg: Config }>,
  SpecMap<{ db: Db }>
> = (c) => ...
```

## 迁移到 2.0

v2 包含两项机械性的破坏性变更。

### 移除了 `container.cradle`

请使用 `.get(key)`：

```ts
// 1.x
const { db, logger } = container.cradle

// 2.x
const db = container.get('db')
const logger = container.get('logger')
```

### `registerClass(..., lazy: true)` 变为 `lazyKey`

请传入伴生键：

```ts
// 1.x
.registerClass('clock', Clock, [], 'transient', true)

// 2.x
.registerClass('clock', Clock, [], 'transient', 'clockLazy')
```

v2 还为每个注册方法添加了 string 或 symbol 键，并改进了已释放祖先容器的诊断信息。

## 版本一致（Lockstep）

所有已发布的 InferDI 软件包共享同一版本号：

- [`@inferdi/inferdi`](https://github.com/inferdi/inferdi/tree/main/packages/inferdi)
- [`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify)
- [`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono)
- [`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa)
- [`@inferdi/express`](https://github.com/inferdi/inferdi/tree/main/packages/express)
- [`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) (Elysia `^1.4.20`)
- [`@inferdi/elysia2`](../adapters/elysia2) (Elysia `^2.0.0-rc.7`)
- [`@inferdi/react`](https://github.com/inferdi/inferdi/tree/main/packages/react)

升级适配器时，请让适配器软件包与 [`@inferdi/inferdi`](https://github.com/inferdi/inferdi/tree/main/packages/inferdi) 保持相同的主版本。

## 升级清单

1. 阅读所跨越的每个主版本的迁移说明。
2. 同时升级 [`@inferdi/inferdi`](https://github.com/inferdi/inferdi/tree/main/packages/inferdi) 和所有已安装的适配器。
3. 运行类型测试或 `tsc --noEmit` 以捕获依赖图形态的变化。
4. 用开发运行时测试生命周期，然后切换到生产运行时验证同一个有效图。
5. 如果你使用了 `skipInferdiDispose`、`autoDispose: false` 或自定义的 `disposeScope`，请复查请求作用域的所有权。

## 稳定边界

核心软件包始终保持无装饰器、零依赖。框架生命周期行为存在于适配器软件包中，而非 [`@inferdi/inferdi`](https://github.com/inferdi/inferdi/tree/main/packages/inferdi) 内。
