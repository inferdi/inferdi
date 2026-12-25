# Elysia 适配器

[`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) 是一个 Elysia `^1.4.20` 插件。在作用域模式下，它创建一个请求作用域，将其暴露在 Elysia 上下文上，使其对用户的错误处理器保持可用，并从 `onAfterResponse` 中释放它。

Elysia `^2.0.0-rc.7` 请使用 [Elysia 2 适配器（`@inferdi/elysia2`）](./elysia2)。

## 安装

```bash
pnpm add @inferdi/inferdi @inferdi/elysia 'elysia@^1.4.20'
```

```ts
import { Elysia } from 'elysia'
import { Container } from '@inferdi/inferdi'
import { inferdiElysia } from '@inferdi/elysia'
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
  .registerValue('health', { check: () => ({ status: 'ok' }) })
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('users', Users, ['request'], 'scoped')

const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    createScope: (_root, { request }) => root.createScope({
      request: {
        requestId: crypto.randomUUID(),
        userId: request.headers.get('x-user-id') ?? undefined
      }
    })
  }))
  .get('/users/:id', ({ di, params }) =>
    di.get('users').profile(params.id),
  )
```

使用自定义上下文键：

```ts
const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    key: 'container',
    createScope: (_root, { request }) => root.createScope({
      request: {
        requestId: crypto.randomUUID(),
        userId: request.headers.get('x-user-id') ?? undefined
      }
    })
  }))
  .get('/users/:id', ({ container, params }) =>
    container.get('users').profile(params.id),
  )
```

在带类型的 Elysia 链中，路由必须注册在 `.use(inferdiElysia(...))` 之后。

## 选项

| 选项 | 默认值 | 描述 |
| --- | --- | --- |
| `container` | 必填 | 根容器。 |
| `key` | `'di'` | Elysia 上下文键。 |
| `scopePerRequest` | `true` | 设为 `false` 启用仅根模式。 |
| `createScope` | `root.createScope()` | 自定义请求作用域创建。 |
| `setupScope` | 无 | 在作用域创建后执行额外初始化。 |
| `setupValidatedScope` | 无 | 在 Elysia 验证后执行额外初始化。 |
| `disposeScope` | `scope.dispose()` | 自定义释放。 |
| `autoDispose` | `true` | `false` 或返回 `false` 的谓词会转移所有权。 |
| `onDisposeError` | `console.error` | 清理失败的接收端。 |

`InferdiElysiaOptions<typeof root>` 默认使用 `di`。使用自定义字面量键和细化的作用域时，在选项中明确指定两种类型，再将选项传给 `inferdiElysia`。

## 仅根模式

```ts
const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    scopePerRequest: false,
  }))
  .get('/health', ({ di }) => di.get('health').check())
```

仅根模式暴露根容器，且不会安装任何请求作用域生命周期钩子。仅作用域模式可用的选项会被静态拒绝。

## 生命周期说明

清理在生命周期上绑定到 `onAfterResponse`。如果 Elysia 从未触达该钩子，适配器就无法释放请求作用域所持有的资源。每个请求的簿记是弱持有的，但资源的释放需要该生命周期钩子运行。 路由或验证出错时，`onError` 会记录错误，随后由 `onAfterResponse` 执行清理。此时忽略 `skipInferdiDispose`，`autoDispose` 仍然生效。

对于在验证之前就需要的值，使用 `setupScope`。对于派生自已验证的 body、query、params、headers 或 cookies 的值，使用 `setupValidatedScope`。

## 流式

Elysia 可能在流耗尽之前就产生一个流式 `Response`。如果在路由返回之后还会用到作用域级服务，请调用 `skipInferdiDispose(context)` 并自行释放作用域。

```ts
import { skipInferdiDispose } from '@inferdi/elysia'

app.get('/events', (context) => {
  skipInferdiDispose(context)

  const scope = context.di
  const events = scope.get('events')

  return new Response(new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder()

      try {
        for await (const event of events.subscribe()) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
        }
      } finally {
        await scope.dispose()
      }
    },
  }))
})
```

任一设置钩子失败时，即使配置了手动释放，适配器也会在应用处理错误前释放未完成的作用域。在验证后设置中，即使键相同，各插件也能访问自己的作用域。字面量键保证作用域存在，动态键对应可选属性。请避开 Elysia 上下文的保留字段以及 `phase`、`error`、`__proto__`、`constructor` 和 `prototype`。请在会返回响应的 `onError` 之前注册插件，以便适配器观察到会取消跳过清理的路由错误。

要使用 Elysia 的原生路由类型推断，请使用 TypeScript 5.4 或更高版本。

在 `createScope` 和 `setupScope` 中，路由参数可能不存在，模式默认值也可能已经生效。在 `setupValidatedScope` 中，请将 `body`、`query`、`params` 和 `headers` 从 `unknown` 收窄。模式可以替换整个字段。AOT 可能跳过未使用数据的解析，包括 Cookie。原始请求头可从 `context.request.headers` 获取。

使用 `aot: false` 时，Elysia 1.4.20 和 1.4.32 可能在异步 `onError` 等待期间运行 `onAfterResponse`，恢复执行时作用域可能已经关闭。请使用 AOT 或在 `await` 前复制所需数据。
