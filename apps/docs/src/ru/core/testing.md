# Тестирование

## Проверяйте сервис напрямую

Бизнес-сервис получает обычные значения, поэтому его модульному тесту контейнер не нужен:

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

Контейнер нужен в интеграционном тесте, когда вы проверяете сам граф приложения.

## Проверяйте собранный граф

Используйте `.override()`, когда тестам нужно заменить существующую регистрацию на мок.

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

Значение подмены должно подходить типу зарегистрированного сервиса для каждого возможного ключа. Если сервисам нужны разные значения, сузьте тип ключа перед вызовом `.override()`.

```ts
const app = new Container()
  .registerFactory('port', (): number => 80)
  .registerFactory('host', (): string => 'localhost')

function replace(key: 'port' | 'host') {
  if (key === 'port') return app.override(key, 8080)
  return app.override(key, 'test')
}
```

## Типизированные провайдеры {#типизированные-providers}

`Container.Providers<C>` преобразует тип собранного контейнера в набор функций-провайдеров. Тестовая утилита может создавать моки без получения сервисов графа приложения.

```ts
type TestProviders = Container.Providers<ReturnType<typeof buildContainer>>

const providers: TestProviders = {
  logger: () => mockLogger,
  db: () => mockDb,
  users: () => mockUsers
}
```

Тип каждого зарегистрированного сервиса сохраняется, включая управляемые ленивые обёртки. Ключи, объявленные только через `declareScopeInputs()`, исключены: их значения передаёт `createScope(inputs)`. Этот тип не регистрирует функции автоматически и не передаёт владение ресурсами. Тест сам решает, как применить моки и освободить их ресурсы.

## Когда подменять сервисы {#когда-делать-override}

Выполняйте подмены до разрешения графа зависимостей:

```ts
const logger = c.get('logger')
c.override('logger', mockLogger) // LATE_OVERRIDE
```

Development отклоняет подмену сервиса, который создаётся или уже закэширован. Подмена также может быть отклонена, если закэшированный потребитель уже прочитал зависимость, даже transient. Некоторые завершённые чтения не оставляют следа, по которому можно заблокировать подмену. Если тесту нужна другая зависимость, соберите новый граф или скоуп.

## Владение

Значения подмены принадлежат внешнему коду. Как и `registerValue`, подмена не добавляется в очередь освобождения ресурсов контейнера. Очистка остаётся за тестовой фикстурой.

## Подмена внутри скоупа {#локальность-scope}

Подмена меняет только контейнер, в котором выполняется:

```ts
const scope = root.createScope().override('db', mockDb)
```

Корневой контейнер и соседние скоупы не меняются. Подмены на уровне родителя видны через обычный поиск в родительском контейнере.

## Выбор реализации

Пример проверки графа и сборки есть в руководстве [Development и production](../guide/runtime-selection).

Если приложение само вызывает `new Container()`, запустите Vitest с `NODE_OPTIONS=--conditions=development`. Проверьте конструктор созданного объекта, затем уточните его тип и выполните подмену.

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
