# 框架适配器

InferDI 适配器把精确的容器类型连接到框架 lifecycle。HTTP 适配器创建一个 request scope，并在框架原生位置公开它。React 适配器提供类型化 context，也可以拥有客户端创建的子 scope。

这就是适配器的全部职责。适配器只是轻薄的生命周期胶水代码：让 [`@inferdi/inferdi`](https://github.com/inferdi/inferdi/tree/main/packages/inferdi) 保持零依赖的那套设计，同样把装饰器、控制器扫描、处理器参数注入和路由发现挡在内核之外。你选择接入的是框架的请求生命周期，而不是框架对依赖注入的理解。

## 软件包

| 软件包 | 框架 | 作用域位置 | 仅根模式 |
| --- | --- | --- | --- |
| [`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) | Fastify v5 | `request.di` | 支持 |
| [`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono) | Hono v4/v5 | `c.var.di` | 不支持 |
| [`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa) | Koa v3 | `ctx.state.di` | 不支持 |
| [`@inferdi/express`](https://github.com/inferdi/inferdi/tree/main/packages/express) | Express 5 | `req.di` | 不支持 |
| [`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) | [Elysia 1](./elysia) `^1.4.20` | `context.di` | 支持 |
| `@inferdi/elysia2` | [Elysia 2](./elysia2) `^2.0.0-rc.7` | `context.di.scope` | 支持 |
| [`@inferdi/react`](https://github.com/inferdi/inferdi/tree/main/packages/react) | React 19.2+ | React context | 外部 `Provider` |

React 使用组件 lifecycle，而不是下面的 request lifecycle。外部 `Provider` 永远不会释放容器；managed `ScopeProvider` 在 commit 后创建子 scope，并始终释放它。参见 [React 适配器](./react)。

## 通用生命周期契约

在作用域模式下，请求通常经过四个阶段。

1. 从根容器**创建**作用域（`createScope`，默认为 `root.createScope()`）。Elysia 2 在输入验证通过后才创建作用域。
2. 如需在处理器运行前进行额外初始化，可使用 `setupScope` **设置**作用域。该步骤可以是异步的。 Hono、Koa 和 Express 在 `setupScope` 前将作用域放入上下文。两个 Elysia 适配器都在 `setupScope` 后提供作用域。Elysia 1 在验证前运行此回调，Elysia 2 则在验证后运行。Fastify 在设置成功后写入 `request.di`。如果设置失败，清理钩子仍可临时访问该作用域。
3. **处理**请求。路由处理器使用公开的作用域。框架提供该作用域时，错误处理器也可以使用它。
4. 在框架安全的完成时机**释放**作用域（`disposeScope`，默认为 `scope.dispose()`），除非所有权已被转移。

默认作用域类型对应无输入的 `root.createScope()`。若结构兼容的容器存在重载歧义，请指定 `createScope: root => root.createScope()` 或在该函数中传入所需输入。命名选项的键类型不包含 `di` 时，必须提供 `key`。请在标注选项类型之前用 `createScope: (root, ctx) => open(root, ctx)` 这样的显式调用包装重载工厂。类型注解可能隐藏重载。

如果初始化依赖工厂提供的输入，请将传入选项中的 `createScope` 设为必填项。工厂可选时，适配器可以直接调用 `root.createScope()`，此时没有这些输入。

### 共享选项

| 选项 | 默认值 | 用途 |
| --- | --- | --- |
| `container` | 必填 | 暴露给应用的根容器。适配器从不释放它（Fastify 的可选 `disposeRootOnClose` 除外）。 |
| `createScope` | `root.createScope()` | 构建请求作用域，并在此传入声明的请求输入。可以是异步的。 |
| `setupScope` | 无 | 在处理器运行前执行额外初始化。可以是异步的。 |
| `disposeScope` | `scope.dispose()` | 自定义清理。可以是同步或异步的。 |
| `autoDispose` | `true` | 取 `false`，或返回 `false` 的谓词，将释放交给你的代码处理。 |
| `onDisposeError` | 各适配器各自的接收端 | 接收请求作用域的释放失败：Fastify 用 `request.log.error`，Koa 用 `ctx.app.emit('error')`，其余用 `console.error`。 |
| `skipInferdiDispose(...)` | — | 将某个请求标记为由应用拥有，用于流式或后台工作。 |

### 错误与所有权规则

- **setup 失败只暴露原始错误。** 如果 `setupScope` 抛出，适配器会释放尚未构建完成的作用域并重新抛出该错误。此次清理过程中发生的清理失败会交给 `onDisposeError`（或接收端），绝不会被聚合进所暴露的错误中。
- **观察到的路由错误会使跳过标记失效。** `autoDispose` 仍然适用。Express 无法观察已处理的路由错误。在两个 Elysia 版本中，更早的 `onError` 返回响应也可能使适配器无法观察错误。此时跳过标记仍然有效。
- **应用可以在交接后接管作用域。** 如果 `autoDispose` 为 `false`、判定函数返回 `false`，或 `skipInferdiDispose` 生效，由应用在自己的结束点释放作用域。即使在手动模式下，Elysia 2 在交接前观察到请求中止时也会释放已创建的作用域。
- **响应产生之后发生的清理错误会被路由到接收端并吞掉。** 此时响应已经发送，因此一个迟到的清理失败绝不会破坏它。

## 重要差异

| 适配器 | 差异 |
| --- | --- |
| Fastify | 响应发送完成后，只有执行到 [InferDI 的 `onResponse` 钩子](./fastify#response-hook-errors) 才能自动清理。如果启用了根容器自动释放，中断钩子链还可能阻塞服务器关闭。 |
| Hono | 在 `await next()` 之后释放；流式辅助函数可能在流工作完成之前就返回，因此流式路由通常需要 `skipInferdiDispose`。 |
| Koa | 等待 Node 响应的 `finish` 或 `close`，因此普通的流式响应体不需要跳过。 |
| Express | 无法从回调式中间件检测到一个已被处理的下游路由错误；一个被跳过且失败的请求仍归应用所有。 |
| Elysia 1 | 清理绑定到 `onAfterResponse`；如果该钩子从未触发，适配器就无法释放作用域所持有的资源。 |
| Elysia 2 | 交接后使用 `defer`。部分响应包装中的流可能在清理后继续，客户端断开时也可能先清理再恢复生成器。参见[流与手动释放](./elysia2#streaming)。 |
