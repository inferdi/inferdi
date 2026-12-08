# 惰性注入

`Lazy<T>` 和 `AsyncLazy<T>` 会把解析推迟到 `.get()`。同步目标返回 `T`，声明式异步目标返回 `Promise<T>`。依赖键可能选择两种模式的类会得到 `Lazy<T> | AsyncLazy<T>`。

```ts
import { Container, type Lazy } from '@inferdi/inferdi'

class Clock {
  now() {
    return Date.now()
  }
}

class Audit {
  constructor(private readonly clock: Lazy<Clock>) {}

  record(event: string) {
    console.log(event, this.clock.get().now())
  }
}

const c = new Container()
  .registerClass('clock', Clock, [], 'singleton', 'clockLazy')
  .registerClass('audit', Audit, ['clockLazy'], 'singleton')
```

向 `registerClass`、`registerFactory` 或 `registerAsyncFactory` 传入 `lazyKey` 会创建一个伴随注册，其值为 `{ get: () => target }`。

```ts
const c = new Container()
  .registerFactory('clock', () => new Clock(), 'singleton', 'clockLazy')
```

`registerAsyncFactory` 使用第五个参数作为伴随键：

```ts
import { type AsyncLazy } from '@inferdi/inferdi'

const c = new Container()
  .registerAsyncFactory('db', connectDatabase, [], undefined, 'dbLazy')

const dbLazy: AsyncLazy<Database> = c.get('dbLazy')
const db = await dbLazy.get()
```

获取或注入包装器不会启动工厂。Singleton 和 scoped 目标的 `.get()`
返回缓存的原生 Promise，包括缓存的 rejection。Transient 目标每次调用都
重新启动，并由调用方管理。Promise-valued `registerFactory` 仍生成
`Lazy<Promise<T>>`。

## 生命周期得以保留

Lazy 伴随项保留目标生命周期。单例只能注入指向 singleton 目标的 `Lazy` 或 `AsyncLazy`。TypeScript 也会拒绝可能包含短生命周期的 target-lifetime union，以及 managed/unmanaged wrapper union。

```ts
new Container()
  .registerClass('request', RequestContext, [], 'scoped', 'requestLazy')
  // Rejected: Lazy<scoped> is not safe for singleton consumers.
  .registerClass('app', AppService, ['requestLazy'], 'singleton')
```

作用域级和瞬态消费方可以为任意生命周期使用惰性伴随项，因为它们不会被全局缓存。

## 捕获的作用域与资源释放

惰性包装器始终使用解析它的作用域，即使后来打开了另一个作用域。请在该作用域及其祖先仍打开时调用它。开发运行时会诊断对已关闭分支的访问，`AsyncLazy.get()` 通过被拒绝的 Promise 报告。

## 循环依赖

开发运行时会在预解析期间检测同步循环。惰性依赖会推迟读取。如果服务最终等待自身初始化，仍会形成循环。开发运行时可以报告可观察的 Promise 等待循环，间接等待则可能一直未完成。参见[错误](../reference/errors)。
