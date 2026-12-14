# Koa 适配器

[`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa) 是 Koa v3 中间件。它创建一个请求作用域，将其暴露为 `ctx.state.di`，并在 Node 响应 finish 或 close 之后释放它。

## 安装

```bash
pnpm add @inferdi/inferdi @inferdi/koa koa@^3
pnpm add -D @types/koa@^3
```

```ts
import Koa from 'koa'
import { randomUUID } from 'node:crypto'
import { Container } from '@inferdi/inferdi'
import { inferdiKoa } from '@inferdi/koa'
```

## 请求作用域

```ts
type RequestContext = {
  requestId: string
  userId?: string | undefined
  ip: string
}

class Users {
  constructor(readonly request: RequestContext) {}

  profile(id: string) {
    return { id, userId: this.request.userId }
  }
}

const root = new Container()
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('users', Users, ['request'], 'scoped')
const openRequestScope = (request: RequestContext) =>
  root.createScope({ request })

const app = new Koa().use(inferdiKoa({
  container: root,
  createScope: (_root, ctx) => openRequestScope({
    requestId: randomUUID(),
    userId: ctx.get('x-user-id') || undefined,
    ip: ctx.ip
  })
}))

app.use(async (ctx) => {
  const id = ctx.path.split('/').pop() ?? ''
  ctx.body = await ctx.state.di.get('users').profile(id)
})
```

## 自定义状态键

如果上游中间件已经使用 `di`，请为作用域选择 `requestScope`。两个值在处理器中各自保留原有类型。

```ts
const app = new Koa<{di: string}>()
  .use(async (ctx, next) => {
    ctx.state.di = 'upstream'
    await next()
  })
  .use(inferdiKoa({
    container: root,
    key: 'requestScope',
    createScope: (_root, ctx) => openRequestScope({
      requestId: randomUUID(),
      userId: ctx.get('x-user-id') || undefined,
      ip: ctx.ip
    })
  }))
  .use(async (ctx) => {
    ctx.body = {
      source: ctx.state.di.toUpperCase(),
      user: await ctx.state.requestScope.get('users').profile('42')
    }
  })
```

适配器在创建作用域之前和公开它之前分别检查选定的键。该键可以是 `undefined`，也可以是带有可调用 `dispose()` 的值。遇到其他值时，适配器会报告冲突的键并保留原值。如果工厂已经创建了作用域，适配器会按公开失败的流程释放它，然后报告冲突。 此时请用 `disposeScope` 的 `scope` 参数来释放新作用域。上下文中仍是上游写入的值。

## 选项

| 选项 | 默认值 | 描述 |
| --- | --- | --- |
| `container` | 必填 | 根容器。该中间件从不释放它。 |
| `key` | `'di'` | Koa 状态键。 |
| `createScope` | `root.createScope()` | 自定义请求作用域创建。 |
| `setupScope` | 无 | 在作用域创建后执行额外初始化。 |
| `disposeScope` | `scope.dispose()` | 自定义释放。 |
| `autoDispose` | `true` | `false` 或返回 `false` 的谓词会转移所有权。 |
| `onDisposeError` | `ctx.app.emit('error')` | 清理失败的接收端。 |

`setupScope` 可以通过 `ctx.state[key]` 读取新作用域。其他状态字段和自定义上下文属性保留原类型。

## 流式

普通的 Koa 流式响应体不需要跳过。适配器会等待 `finish` 或 `close`。

仅当应用代码有意将作用域保留到 HTTP 响应边界之外时（例如后台工作），才使用 `skipInferdiDispose(ctx)`：

```ts
import { skipInferdiDispose } from '@inferdi/koa'

app.use(async (ctx) => {
  skipInferdiDispose(ctx)
  const scope = ctx.state.di

  queue.add(async () => {
    try {
      await scope.get('jobs').run()
    } finally {
      await scope.dispose()
    }
  })

  ctx.body = { status: 'queued' }
})
```

启用自动清理时，观察到的下游错误会使跳过标记失效。若设置 `autoDispose: false`，作用域在交接后由应用管理。

一次 `skipInferdiDispose(ctx)` 调用适用于该请求中的所有 InferDI 中间件实例，包括使用不同 state 键的实例。应用代码必须自行释放每个保留的作用域。

共用同一键的清理钩子依次运行，每个钩子在结束前都能访问自己的作用域。清理结束后会恢复先前的值。使用动态键时，请先确认作用域存在，再解析服务。

同步清理钩子在响应事件中执行。如果钩子没有返回 Promise，原值会立即恢复。
