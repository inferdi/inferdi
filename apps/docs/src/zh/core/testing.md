# 测试与覆盖

## 直接测试服务

业务服务接收普通值，所以单元测试不需要容器：

```ts
type Logger = { info(message: string): void }
type Database = { findUser(id: string): { id: string } | undefined }

class UserRepo {
  constructor(readonly logger: Logger, readonly db: Database) {}

  find(id: string) {
    this.logger.info(`find ${id}`)
    return this.db.findUser(id)
  }
}

const messages: string[] = []
const repo = new UserRepo(
  { info: (message) => messages.push(message) },
  { findUser: (id) => ({ id }) }
)

expect(repo.find('42')).toEqual({ id: '42' })
expect(messages).toEqual(['find 42'])
```

当测试对象是应用依赖图本身时，再在集成测试中使用容器。

## 测试组装后的依赖图

当测试需要用 mock 替换现有注册时，请使用 `.override()`。

```ts
import { Container } from '@inferdi/inferdi/testing'

function buildContainer() {
  return new Container()
    .registerClass('logger', ConsoleLogger, [])
    .registerClass('db', PgDb, [])
    .registerClass('users', UserRepo, ['logger', 'db'])
}

const c = buildContainer()
  .override('logger', mockLogger)
  .override('db', mockDb)
```

替换值必须能赋给每个候选键对应的已注册服务类型。如果各服务需要不同的值，请先缩小键的类型，再调用 `.override()`。

```ts
const app = new Container()
  .registerFactory('port', (): number => 80)
  .registerFactory('host', (): string => 'localhost')

function replace(key: 'port' | 'host') {
  if (key === 'port') return app.override(key, 8080)
  return app.override(key, 'test')
}
```

## 类型化 Provider

`Container.Providers<C>` 将已构建的容器类型转换为 provider 函数集合。测试辅助函数可以借此创建 mock，而无需解析生产依赖图。

```ts
type TestProviders = Container.Providers<ReturnType<typeof buildContainer>>

const providers: TestProviders = {
  logger: () => mockLogger,
  db: () => mockDb,
  users: () => mockUsers
}
```

该类型保留每项已注册服务的具体类型，包括受管理的惰性伴生键。仅通过 `declareScopeInputs()` 声明的键不会出现在映射中，因为它们由 `createScope(inputs)` 提供。InferDI 不会自动注册或接管这些 provider，它们仍由测试代码管理。

## 覆盖时机

请在解析依赖图之前应用覆盖：

```ts
const logger = c.get('logger')
c.override('logger', mockLogger) // LATE_OVERRIDE
```

开发运行时会拒绝替换正在创建或已缓存的服务。如果缓存中的消费者已读取某个依赖，即使依赖是瞬态的，替换也可能被拒绝。部分已完成的读取无法留下阻止替换的记录。测试需要其他依赖时，请创建新的依赖图或作用域。

## 所有权

覆盖值由外部拥有。与 `registerValue` 一样，覆盖不会被加入容器的释放队列。测试夹具拥有它自己的清理职责。

## 作用域局部性

覆盖只会改变它被调用的那个容器：

```ts
const scope = root.createScope().override('db', mockDb)
```

根容器和同级作用域不受影响。父级的覆盖通过常规的父级查找仍然可见。

## 选择运行时

关于如何验证依赖图和构建产物，参见[开发版与生产版](../guide/runtime-selection)。

如果应用内部调用 `new Container()`，请使用 `NODE_OPTIONS=--conditions=development` 启动 Vitest。收窄类型并应用替换之前，先验证对象使用的构造器。

```ts
import { Container, type ModuleContainer, type Spec } from '@inferdi/inferdi'
import { Container as Testing } from '@inferdi/inferdi/testing'

type Config = { port: Spec<number> }
type Address = { address: Spec<string> }

const services = (c: ModuleContainer<Config>) =>
  c.registerFactory('address', (r) => `:${r.get('port')}`)

const fixture = new Testing()
  .registerFactory('port', () => 80)
  .use(services)
  .override('port', 81)
fixture.get('address') // ':81'

function buildApp() {
  return new Container().registerFactory('port', () => 80).use(services)
}

const app = buildApp()
if (app.constructor !== Testing) throw new Error('Run with --conditions=development')
const appFixture = app as Testing<Config & Address>
appFixture.override('port', 82)
appFixture.get('address') // ':82'
```
