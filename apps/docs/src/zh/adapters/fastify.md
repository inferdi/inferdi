# Fastify 适配器

[`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) 是一个 Fastify v5 插件。在作用域模式下，它将根容器暴露为 `app.di`，在 `onRequest` 中创建一个请求作用域，将其暴露为 `request.di`，并注册用于释放作用域的 `onResponse` 钩子。

## 安装

```bash
pnpm add @inferdi/inferdi @inferdi/fastify fastify@^5
```

```ts
import Fastify, { type FastifyRequest } from 'fastify'
import { Container } from '@inferdi/inferdi'
import { inferdiFastify } from '@inferdi/fastify'
```

## 请求作用域

通过模块增强发布你的具体容器类型：

```ts
type RequestContext = {
  requestId: string
  ip: string
}

class Users {
  constructor(readonly request: RequestContext) {}

  profile(id: string) {
    return { id, requestId: this.request.requestId }
  }
}

const root = new Container()
  .registerValue('health', { check: () => ({ status: 'ok' }) })
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('users', Users, ['request'], 'scoped')
const app = Fastify()

type RootContainer = typeof root
const openRequestScope = (request: FastifyRequest) => root.createScope({
  request: {
    requestId: request.id,
    ip: request.ip
  }
})
type RequestContainer = ReturnType<typeof openRequestScope>

declare module 'fastify' {
  interface FastifyInstance {
    di: RootContainer
  }

  interface FastifyRequest {
    di: RequestContainer
  }
}

await app.register(inferdiFastify, {
  container: root,
  createScope: (_root: RootContainer, request: FastifyRequest) => openRequestScope(request),
  disposeRootOnClose: true
})

app.get('/users/:id', async (request) => {
  const { id } = request.params as { id: string }
  return request.di.get('users').profile(id)
})
```

Fastify 的 `app.register` 无法为内联钩子推导出足够深的插件泛型，因此当你需要具体的作用域类型时，请为钩子参数添加类型标注。

## 选项

| 选项 | 默认值 | 描述 |
| --- | --- | --- |
| `container` | 必填 | 暴露为 `app.di` 的根容器。 |
| `scopePerRequest` | `true` | 设为 `false` 启用仅根模式。 |
| `createScope` | `root.createScope()` | 自定义请求作用域创建。可以是异步的。 |
| `setupScope` | 无 | 在作用域创建后执行额外初始化。 |
| `disposeScope` | `scope.dispose()` | 自定义释放。可以是同步或异步的。 |
| `autoDispose` | `true` | `false` 或返回 `false` 的谓词会将所有权转移给应用代码。 |
| `disposeRootOnClose` | `false` | 在 `fastify.close()` 期间释放根容器。 |
| `onDisposeError` | `request.log.error` | 请求作用域释放失败的接收端。 |

## 仅根模式

当处理器只需要单例服务时，使用仅根模式：

```ts
await app.register(inferdiFastify, {
  container: root,
  scopePerRequest: false,
})

app.get('/health', async function () {
  return this.di.get('health').check()
})
```

仅根模式不会安装任何请求装饰，也不会安装任何请求生命周期钩子。

## 生命周期说明

- `request.di` 只在 setup 成功之后才会暴露。
- setup 失败会释放尚未构建完成的作用域，并只暴露原始的 setup 错误。
- 清理钩子在运行期间能观察到 `request.di`。
- 适配器检测到请求错误时会忽略 `skipInferdiDispose`，但仍遵循 `autoDispose` 策略。
- 如果客户端在响应完成前断开连接，原生响应的 `close` 事件会触发清理。如果设置尚未完成，适配器会等设置结束后释放作用域，不将其交给路由。
- 只有在启用 `disposeRootOnClose` 时，根容器释放错误才会通过 `fastify.close()` 传播。

插件开始执行时若连接已关闭，则跳过创建。启用 `disposeRootOnClose: true` 后，关闭流程会等待创建、初始化和自动清理完成，包括错误处理。请在关闭根容器前结束使用手动管理的作用域的任务。

### 如何避免 `onResponse` 错误阻止清理 {#response-hook-errors}

前面执行的共享或继承的 `onResponse` 钩子必须继续传递控制权。抛出异常、拒绝 Promise 或调用 `done(error)` 都可能导致清理被跳过。启用 `disposeRootOnClose: true` 时，`app.close()` 可能因此一直等待。发送后连接关闭或 `await reply` 完成都不能证明钩子已经执行完毕。

在每个钩子内部处理错误，包括日志记录失败。让异步钩子正常完成。使用回调时，只调用一次不带错误参数的 `done()`，不要混用两种方式。如果 Fastify 跳过清理钩子，`onDisposeError` 就不会收到前一个钩子的错误。

### 手动管理

对于单个成功请求，在发送响应前调用 `skipInferdiDispose(request)`。移交后客户端断开连接仍会保留这一选择。设置 `autoDispose: false` 后，应用在每个作用域暴露时接管它。使用判断函数时，只有该函数实际执行并返回 `false` 才会移交所有权。

请安排独立于后续响应钩子的清理流程，覆盖出错和断连的情况。最后一次使用结束后，在 `finally` 中执行一次 `await scope.dispose()`。如果服务器关闭后仍有任务运行，保留 `disposeRootOnClose: false`，等所有子作用域释放完毕后再释放根容器。
