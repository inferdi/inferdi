# 不良实践

保留每次注册和调用 `.use()` 返回的容器。旧引用仍指向同一个运行时对象，但携带旧的图类型。使用 `@inferdi/inferdi/development` 运行应用的组装和清理流程，以发现容器能观察到的问题。

<h6 id="stale-builder-references" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

## 复用旧引用

每次注册都会更新运行时对象，并以精化后的图类型返回它。这里 `base` 仍携带空图类型，因此重复注册可以通过编译。开发运行时会在修改注册前抛出 `KEY_COLLISION`。

```ts
import { Container } from '@inferdi/inferdi/development'

const base = new Container()
const app = base.registerValue('port', 8080)
base.registerValue('port', 8081) // [!code error]
```

## 编译器为何允许这段代码

TypeScript 根据调用方法的引用所携带的图类型检查键。通过 `app` 重复注册会产生类型错误，因为它的类型已经包含 `port`。可变对象发生变化时，TypeScript 无法更新其他引用的图类型。生产运行时假定图有效，重复注册的结果未定义。

## 使用最新返回的引用

```ts twoslash
import { Container } from '@inferdi/inferdi'

const app = new Container()
  .registerValue('port', 8080)
  .registerFactory('serverUrl', (c) => `http://localhost:${c.get('port')}`, ['port'])

app.get('serverUrl')
```

使用每次注册和调用 `.use()` 的结果。模块通过传入的 `ModuleContainer` 注册，并返回最后一次注册的结果。每条分支都要添加相同的输出键。参见[模块](./modules)。

现有子作用域在运行时能看到祖先后来添加的空闲键，其类型仍描述创建时的图。`.has()` 只返回表示是否注册的布尔值。代码需要以类型安全的方式访问新键时，请从已精化的父容器引用创建新作用域。

## 不要把 `register*` 当作替换 API

在组装时选择实现，每个分支中的键只注册一次。开发运行时会报告主键、惰性伴随键和已提供的作用域输入之间的冲突，包括与仍处于打开状态的后代作用域发生冲突的祖先后续注册。

构建测试夹具时，从 `@inferdi/inferdi/testing` 导入 `Container`，并在解析图之前调用 `.override()`。替代值应符合原服务类型，包括适用的惰性包装。本地 `registerValue()` 的值已缓存，应在构建夹具时直接提供另一个值。参见[测试与替换](./testing)。

## 把 Promise 值当成异步注册

`registerFactory()` 注册的工厂返回 Promise 时，这个 Promise 本身是同步服务的值。依赖它的构造函数收到的也是 Promise。如果 InferDI 应先等待初始化结束，再把结果交给依赖它的服务，请使用带显式依赖的 `registerAsyncFactory()`，并通过 `getAsync()` 解析。参见[异步依赖](./async-dependencies)。

## 在业务逻辑中使用 Service Locator

把容器传给领域服务会隐藏真实依赖，并把缺少键的问题推迟到调用位置。请直接传入服务：

```ts
class UserController {
  constructor(
    private readonly container: AppContainer // [!code --]
    private readonly users: UserRepo // [!code ++]
  ) {}

  show(id: string) {
    return this.container.get('users').find(id) // [!code --]
    return this.users.find(id) // [!code ++]
  }
}
```

在构造函数或工厂的元组中声明依赖。如果组装过程需要能解析服务的工厂，请使用回调收到的解析器。从外层捕获的容器可能从错误的请求作用域解析服务，也会让图类型看不到这条依赖。

## 全局请求作用域

可变的全局作用域可能把一个并发请求的值泄漏给另一个请求。请在请求边界内创建并关闭作用域：

```ts
let currentScope = root.createScope({ request }) // [!code warning]

async function handle(request: Request) {
  const scope = root.createScope({ request }) // [!code focus]
  try {
    const handler = await scope.getAsync('handler')
    return await handler.run()
  } finally {
    await scope.dispose()
  }
}
```

如果流或后台任务在处理器返回后仍使用作用域服务，请让作用域保持打开，直到工作完成。由应用接管清理时，请遵循[适配器的生命周期](../adapters/)。

## 擦除具体容器类型

使用 `Container` 注解会丢失累积的依赖图状态。让 builder 的返回类型自动推断，再从中生成别名：

```ts
const buildContainer = (): Container => new Container() // [!code --]
const buildContainer = () => new Container() // [!code ++]
  .registerClass('users', UserRepo, [])

type AppContainer = ReturnType<typeof buildContainer>
```

对实际构建容器或打开作用域的函数使用 `ReturnType`。对于具名模块，`satisfies Module<Requirements, Provides>` 会检查公开接口，并保留测试替换所需的推断类型。参见[模块](./modules)。

## 丢失所有权

创建作用域却没有对应的清理路径，会泄漏由作用域拥有的实例。请在创建作用域的生命周期边界清理它：

```ts
async function handle(request: Request) {
  const scope = root.createScope({ request }) // [!code --]
  await using scope = root.createScope({ request }) // [!code ++]
  const handler = await scope.getAsync('handler')
  return await handler.run()
}
```

如果作用域拥有的服务可能异步初始化或清理，请使用 `await using`，或在 `try/finally` 中调用 `await scope.dispose()`。由打开作用域的代码在工作结束后启动清理。工厂或清理方法等待其所属容器完成清理时，可能发生死锁。

关闭应用时，先逐个关闭子作用域，再关闭祖先。父级关闭后，子作用域仍负责清理自身资源。通过已经关闭的分支发起新的解析违反契约，即使子作用域中已有缓存也是如此。工厂或类创建的可释放资源只能有一个缓存所有者。值、替换、作用域输入和 transient 结果由调用方持有。参见[作用域与释放](./scopes)。
