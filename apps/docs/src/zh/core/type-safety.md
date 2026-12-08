# 类型安全

InferDI 把已声明的依赖图保存在容器类型中。每次注册都会加入键、服务类型、生命周期、同步或异步状态，以及作用域输入要求。后续调用都按这份不断累积的图类型状态检查。

## 构造函数签名

`registerClass` 按位置和结构兼容性，将依赖键与构造函数参数逐一核对。

```ts twoslash
import { Container } from '@inferdi/inferdi'

class Logger {
  info(message: string) {}
}

class Database {
  findUser(id: string) {
    return { id }
  }
}

class UserRepo {
  constructor(
    private readonly logger: Logger,
    private readonly database: Database
  ) {}
}

const container = new Container()
  .registerClass('logger', Logger, [])
  .registerClass('database', Database, [])
  .registerClass('users', UserRepo, ['logger', 'database'])

const users = container.get('users')
//    ^?
```

这两个依赖有不同的公开结构，因此交换顺序会产生示例所说的错误：

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

class Logger {
  info(message: string) {}
}

class Database {
  findUser(id: string) {
    return { id }
  }
}

class UserRepo {
  constructor(logger: Logger, database: Database) {}
}

new Container()
  .registerClass('logger', Logger, [])
  .registerClass('database', Database, [])
  .registerClass('users', UserRepo, ['database', 'logger']) // [!code error]
```

TypeScript 采用结构类型。两个空类或公开成员相同的类可以互相赋值，编译器无法识别它们的业务含义。请让契约具有不同结构。若两个值结构相同但语义上必须区分，请使用 [Symbol 键](./symbol-keys#same-value-shape)一节介绍的品牌类型。

## 键的唯一性

每次链式注册都会返回图类型更宽的容器。再次注册已有键会报错：

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

new Container()
  .registerValue('dsn', 'postgres://localhost/app')
  .registerValue('dsn', 'sqlite://memory') // [!code error]
```

测试需要有意替换服务时使用 `.override()`。每次注册后都要保留返回的新容器；旧引用没有后续节点的图状态。[不良实践](./bad-practices#stale-builder-references)展示了这种错误。

冲突检查会考虑已确定的键，以及之前可能注册过的键。使用 `'dsn' | 'replica'` 注册后，两个名称都不能再次注册。类型化的解析和依赖声明只接受已确定的键。`string`、`symbol` 和模板字面量模式也遵循同一规则。

即使前缀不同，TypeScript 也可能判定两个模板字面量模式存在交集。因此，注册类型为 `` `plugin:${string}` `` 的键可能会阻止之后注册类型为 `` `other:${string}` `` 的键。

开发运行时会拒绝与现有注册或已提供的作用域输入冲突的操作，包括祖先后续注册时引入的冲突。生产运行时假定图有效。

## 动态键

解析之前，先将运行时取得的键与已声明的图键比较。

```ts twoslash
import { Container } from '@inferdi/inferdi'

const container = new Container()
  .registerValue('answer', 42)
  .registerAsyncFactory('name', async () => 'InferDI', [])

declare const key: string | symbol

if (key === 'answer' || key === 'name') {
  await container.getAsync(key)
}
```

`.has()` 返回布尔值，用于查询运行时注册。受检查的子作用域可以通过 `.has()` 查到父容器后来注册的键，即使该键未出现在子作用域的静态类型中。

## 类型中的生命周期

每个条目都记录生命周期。单例不能捕获作用域级或瞬态依赖：

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

class RequestContext {
  readonly requestId = 'req-1'
}

class UserService {
  constructor(readonly request: RequestContext) {}
}

new Container()
  .registerClass('request', RequestContext, [], 'scoped')
  .registerClass('users', UserService, ['request'], 'singleton') // [!code error]
```

开发运行时检查同一棵树中的同步循环及生命周期违规，包括缓存命中的短生命周期服务。通过 `getAsync()` 解析声明为异步的服务。

## 就绪状态与异步状态

作用域输入和声明式异步依赖还会改变键是否就绪，以及应使用 `.get()` 还是 `.getAsync()`：

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

type RequestContext = { requestId: string }

class Database {
  query() {}
}

class Handler {
  constructor(request: RequestContext, database: Database) {}
}

const root = new Container()
  .declareScopeInputs<{ request: RequestContext }>()
  .registerAsyncFactory('database', async () => new Database(), [])
  .registerClass('handler', Handler, ['request', 'database'], 'scoped')

root.getAsync('handler') // [!code error]

const scope = root.createScope({ request: { requestId: 'req-1' } })
scope.get('handler') // [!code error]

const handler = await scope.getAsync('handler')
//    ^?
```

根容器缺少 `request`；作用域中的 `handler` 虽已就绪，却仍因依赖 `database` 而保持异步。接着阅读[作用域输入](./scope-inputs)和[异步依赖](./async-dependencies)。
