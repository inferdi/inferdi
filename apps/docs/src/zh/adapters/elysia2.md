# Elysia 2 适配器

`@inferdi/elysia2` 将 InferDI 接入 Elysia `^2.0.0-rc.7`。插件在输入验证通过后创建请求作用域，通过 `di.scope` 提供该作用域，并使用 Elysia 的 `defer` 钩子清理。Elysia `^1.4.20` 请使用 [Elysia 1 适配器（`@inferdi/elysia`）](./elysia)。

## 安装

需要 InferDI `^7.0.0`、peer 依赖 `elysia@^2.0.0-rc.7` 和 TypeScript 5.7 或更高版本。Node.js 最低版本为 22.18。运行 Node HTTP 服务器时，使用经过测试的 `@elysia/node@2.0.0-rc.2`。插件也在 Bun 1.4.5 上通过了测试。 已验证 RC.7、RC.9–RC.13。

```bash
pnpm add @inferdi/inferdi@^7.0.2 @inferdi/elysia2@^7.0.2 elysia@^2.0.0-rc.7
# Node HTTP 服务器
pnpm add @elysia/node@2.0.0-rc.2
```

## 请求作用域

在 `.use(inferdiElysia(...))` 之后注册路由。这个路由先验证 `x-user-id` 请求头和 JSON 请求体，插件随后创建请求作用域并运行 `setupScope`。输入验证失败时，两个回调都不会运行。

<<< ../../../snippets/elysia2.ts#request-scope

`createScope(parent, context)` 从请求头读取已声明的作用域输入。回调接收 Elysia 的通用请求上下文。Elysia 在路由处理器中根据该路由的 schema 推断类型，包括 `body.quantity`。处理器的 `di.scope` 就是 `createScope` 返回的实例，作用域服务已由 `setupScope` 初始化。独立的 `setupValidatedScope` 钩子属于 Elysia 1 适配器。

插件在验证后运行。模式可以替换整个字段，因此请在作用域钩子中将 `body`、`query`、`params` 和 `headers` 从 `unknown` 收窄。路由处理函数保留模式推断的类型。

## 仅根容器模式与自定义键

设置 `scopePerRequest: false` 后，`di.scope` 就是传给插件的根容器实例。根容器由应用持有，并由应用在关闭时释放。此模式不会安装请求生命周期钩子，也不接受请求作用域专用选项。

<<< ../../../snippets/elysia2.ts#root-only

在任一模式中，设置 `key: 'appDI'` 即可通过 `appDI.scope` 访问容器。下面的示例复用上面的根容器。

<<< ../../../snippets/elysia2.ts#custom-key

单个字符串字面量对应必有的字段。有限个字符串字面量组成的联合类型会为每个可能的键提供一个可选字段。读取 `.scope` 前请确认该字段存在。类型化 API 拒绝宽泛的 `string`、开放的模板字面量类型、symbol 和保留名称。保留名称包括 `body`、`defer`、`contentType` 等框架字段，`phase` 和 `error` 等清理字段，`_arf` 等内部名称，以及原型键和以 `~` 开头的名称。

## 选项

| 选项 | 默认值 | 用途 |
| --- | --- | --- |
| `container` | 必填 | 由应用持有的根容器。 |
| `key` | `'di'` | 包含 `.scope` 的上下文字段。 |
| `scopePerRequest` | `true` | 设为 `false` 时仅使用根容器。 |
| `createScope` | `root.createScope()` | 在验证后创建请求作用域。 |
| `setupScope` | 无 | 在运行路由处理器前初始化新的作用域。 |
| `disposeScope` | `scope.dispose()` | 释放请求作用域。 |
| `autoDispose` | `true` | 布尔值或清理判定函数。值或返回结果为 `false` 时，交接后由应用负责释放。 |
| `onDisposeError` | `console.error` | 处理清理失败。 |

`createScope(parent, context)`、`setupScope(scope, context)`、`disposeScope(scope, context)`、`autoDispose(context)` 判定函数和 `onDisposeError(error, context)` 可以同步执行，也可以返回 Promise。后三者接收清理上下文，其中包含 `request`、`phase`（`'setup'`、`'error'` 或 `'afterResponse'`）、可取得的原始错误或中止原因，以及此插件实例配置的字段。

若判定函数失败，适配器报告错误并尝试释放作用域。清理失败会交给 `onDisposeError`，未配置时由 `console.error` 记录。若错误处理器也失败，`console.error` 会记录两次失败。原始请求错误和响应保持原样。

## 生命周期与归属

适配器使用 Elysia 的 `defer` 释放请求作用域。如果初始化失败，或适配器在交接前观察到请求中止，即使使用手动清理模式，适配器也会释放已创建的作用域。交接后由 `autoDispose` 和 `skipInferdiDispose(context)` 决定清理方式。跳过标记适用于同一次 Elysia 调用中的所有此适配器实例。

如果适配器的 `onError` 观察到了错误，跳过标记失效，而 `autoDispose` 仍然适用。如果更早的 `onError` 已经返回响应，适配器可能观察不到该错误，此时跳过标记仍然有效。

## 流与手动释放 {#streaming}

在 rc.7 中，`defer` 会等待生成器、服务器发送事件（SSE）和直接返回的 `ReadableStream` 正常结束。对于 `Response(stream)`、`bytes()` 和由 `mapResponse` 引入的流，清理可能更早执行。客户端断开时，清理也可能先于暂停在 `await` 的生成器恢复。如果使用作用域的工作会持续到 Elysia 的清理时点之后，请接管释放责任。流被包装在响应中的情况见 [Elysia issue #2065](https://github.com/elysiajs/elysia/issues/2065)。

示例先构造响应，再调用 `skipInferdiDispose(context)`。流结束、读取失败、读者取消和请求中止信号共用同一个释放操作。这里的数据源是同步的。对于异步数据源，每条结束路径都应先停止数据源，等待已经开始的操作结束，然后再释放作用域。

<<< ../../../snippets/elysia2-stream.ts#manual-stream
