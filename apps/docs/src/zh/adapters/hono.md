# Hono 适配器

[`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono) 是 Hono v4 和 v5 的中间件。它在每次中间件调用时创建一个请求作用域，通过 Hono 上下文变量暴露它，并在受限的路由管线完成之后释放它。

## 安装

```bash
pnpm add @inferdi/inferdi@7 @inferdi/hono@7 hono
```

使用 Hono 4 时，请安装 `hono@^4`。使用 JSR 时，Hono 4 对应 `jsr:@inferdi/hono`，Hono 5 对应 `jsr:@inferdi/hono/v5`。在 Node.js 上，Hono 5 要求 22.12 或更高版本。Hono 4 要求 16.9 或更高版本，并由运行环境提供 Fetch API。

TypeScript 5.2 及更高版本可配合 `skipLibCheck` 使用。完整检查当前 Hono 类型声明需要 TypeScript 5.7 或更高版本。ESM 使用 `moduleResolution: Bundler`、`Node16` 或 `NodeNext`。使用 CommonJS 和 Hono 5 时，请使用 TypeScript 5.8 或更高版本以及 `module: NodeNext`。

```ts
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { Container } from '@inferdi/inferdi'
import { inferdiHono, type InferdiHonoScopeEnv } from '@inferdi/hono'
```

## 请求作用域

```ts
type RequestContext = {
  requestId: string
  userId?: string | undefined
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
const openRequestScope = (requestId: string, userId?: string) =>
  root.createScope({ request: { requestId, userId } })
type RequestScope = ReturnType<typeof openRequestScope>
type AppEnv = InferdiHonoScopeEnv<RequestScope>

const app = new Hono<AppEnv>()

app.use('*', inferdiHono({
  container: root,
  createScope: (_root, c) => openRequestScope(
    randomUUID(),
    c.req.header('x-user-id')
  )
}))

app.get('/users/:id', async (c) => {
  return c.json(await c.var.di.get('users').profile(c.req.param('id')))
})
```

`c.get('di')` 等价于 `c.var.di`。

## 自定义键

如果上游中间件已经使用 `di`，请为作用域选择 `requestScope`。两个值在处理器中各自保留原有类型。

```ts
type AppEnv =
  & {Variables: {di: string}}
  & InferdiHonoScopeEnv<RequestScope, 'requestScope'>

const app = new Hono<AppEnv>()
  .use(async (c, next) => {
    c.set('di', 'upstream')
    await next()
  })
  .use(inferdiHono({
    container: root,
    key: 'requestScope',
    createScope: (_root, c) => openRequestScope(
      randomUUID(),
      c.req.header('x-user-id')
    )
  }))
  .get('/users/:id', async (c) => c.json({
    source: c.var.di.toUpperCase(),
    user: await c.var.requestScope.get('users').profile(c.req.param('id'))
  }))
```

适配器在创建作用域之前和公开它之前分别检查选定的键。该键可以是 `undefined`，也可以是带有可调用 `dispose()` 的值。遇到其他值时，适配器会报告冲突的键并保留原值。如果工厂已经创建了作用域，适配器会按公开失败的流程释放它，然后报告冲突。 此时请用 `disposeScope` 的 `scope` 参数来释放新作用域。上下文中仍是上游写入的值。

该适配器不会全局增强 Hono 的 `ContextVariableMap`，因此缺失的中间件对 TypeScript 仍然可见。

## 选项

| 选项 | 默认值 | 描述 |
| --- | --- | --- |
| `container` | 必填 | 根容器。该中间件从不释放它。 |
| `key` | `'di'` | 上下文变量键。 |
| `createScope` | `root.createScope()` | 自定义请求作用域创建。 |
| `setupScope` | 无 | 在作用域创建后执行额外初始化。 |
| `disposeScope` | `scope.dispose()` | 自定义释放。 |
| `autoDispose` | `true` | `false` 或返回 `false` 的谓词会转移所有权。 |
| `onDisposeError` | `console.error` | 清理失败的接收端。 |

`InferdiHonoOptions<typeof root>` 默认使用 Hono 的 `Env` 和 `di` 键。`createScope` 中的上下文保留上游变量。`setupScope` 中的 `c.var[key]` 已指向新作用域。如果上游 Hono 环境为该键声明了不兼容的类型，请换一个键。

## 流式

Hono 的流式辅助函数可能在流回调完成之前就返回一个 `Response`。请调用 `skipInferdiDispose(c)`，并从流的生命周期中释放作用域。

此示例假定图中已注册具有 `subscribe()` 方法的 `events` 服务。

```ts
import { stream } from 'hono/streaming'
import { skipInferdiDispose } from '@inferdi/hono'

app.get('/events', (c) => {
  skipInferdiDispose(c)

  const scope = c.var.di
  const events = scope.get('events')

  return stream(c, async (s) => {
    try {
      for await (const event of events.subscribe()) {
        await s.write(`data: ${JSON.stringify(event)}\n\n`)
      }
    } finally {
      await scope.dispose()
    }
  })
})
```

适配器观察到路由错误时会忽略跳过标记，`autoDispose` 仍然适用。跳过标记会影响同一 Hono 上下文中的所有 InferDI 中间件实例。请在应用自己的完成边界清理保留的每个作用域。

Hono 4 会将抛出的非 `Error` 实例传播到请求之外。Hono 5 会将 `Error` 传给 `onError`，并在 `error.cause` 中保留原始值。两个版本遵循相同的作用域所有权规则。

单个字面量键保证作用域存在。使用动态键时，请先检查作用域是否存在。使用 `@hono/node-server` 时，还需遵守该包的 Node.js 版本要求。
