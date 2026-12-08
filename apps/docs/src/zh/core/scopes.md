# 作用域与资源释放

作用域为一次工作提供独立的作用域服务缓存。它继承祖先的注册和已提供的输入。每个作用域负责在自己的生命周期边界清理缓存中的资源。

```ts
const root = new Container()
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('db', Db, [])
  .registerClass('handler', RequestHandler, ['request', 'db'], 'scoped')

async function handle(request: Request) {
  await using scope = root.createScope({ request })
  return await scope.get('handler').run()
}
```

`db` 是根 singleton。request 作为外部作用域输入，仍由应用管理；`handler` 则由请求作用域创建并释放。

在 `createScope()` 返回的子作用域中解析 `scoped` 服务。从根容器读取时，开发运行时会报告 `SCOPE_REQUIRED`。子作用域存续期间，父作用域或中间作用域仍可注册空闲键。

开发运行时会拒绝与现有注册或已提供的作用域输入冲突的操作，包括祖先后续注册时引入的冲突。生产运行时假定图有效。

## 作用域输入

Scope 输入表示创建作用域时才存在的外部值，例如请求、认证上下文、租户或任务数据。先声明输入，再通过 `createScope(inputs)` 提供所需子集：

```ts
const root = new Container()
  .declareScopeInputs<{request: RequestContext}>()
  .registerClass('service', RequestService, ['request'], 'scoped')

await using scope = root.createScope({request})
scope.get('service')
```

容器类型记录已经提供的输入，并在依赖就绪前隐藏对应服务。具名配置、嵌套细化、声明依赖的 factory、可复用类型和输入校验规则见[作用域输入](./scope-inputs)。

## 所有权

所有权取决于注册方式，而不只是由谁调用了构造函数。

| 值 | 所有者和清理责任 |
| --- | --- |
| 单例 factory 或 class 的结果 | 拥有该注册的容器 |
| scoped factory 或 class 的结果 | 解析并缓存它的作用域 |
| transient factory 或 class 的结果 | 调用方，InferDI 不会保留它用于释放 |
| `registerValue` 的值 | 应用 |
| `.override()` 的值 | 应用或测试 fixture |
| 作用域输入 | 打开作用域的代码 |

只有当前作用域及其所有祖先都处于打开状态时才可解析服务。开发运行时会诊断已关闭分支上的读取，包括缓存命中。关闭祖先不会关闭子作用域或取消已开始的初始化。请在子作用域各自的生命周期边界关闭它们，条件允许时先于祖先关闭。

## 原生资源管理

Container 同时实现了两个释放符号：

```ts
using syncScope = root.createScope()
await using asyncScope = root.createScope()
```

当任何被拥有的资源可能是异步的时候，请使用 `await using` 或 `await container.dispose()`。

同步清理使用 `Symbol.dispose` 和 `.dispose()`。仅提供异步清理方法的资源需要异步清理。

## 释放协议

异步清理按创建顺序的逆序释放所属实例，并按以下顺序查找清理方法。

1. `Symbol.asyncDispose`
2. `Symbol.dispose`
3. `.dispose()`

如果多个释放器失败，InferDI 会把它们收集到一个 `AggregateError` 中，这样一个糟糕的清理不会阻止后续资源被关闭。

异步释放会先监听所有已缓存的初始化，再等待它们结束。随后按资源首次进入所有权队列的逆序释放。同一资源的多个别名只会触发一次释放。

请在容器生命周期结束时发起释放。在缓存服务创建或资源释放回调的同步部分调用 `dispose()` 会收到拒绝，直接返回正在进行的释放 Promise 也会失败。在打开的容器同步创建服务时，`[Symbol.dispose]()` 会抛出错误。如果回调跨过异步边界后等待自己的容器完成释放，仍可能死锁。

异步清理只作用于当前容器，且可以重复调用。并发调用共享同一个进行中的 Promise。一个可释放资源只能有一个缓存所有者。该所有者只释放同一资源一次，并按首次创建的逆序释放各资源。
