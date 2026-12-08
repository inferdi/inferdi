# Адаптер Hono

[`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono) добавляет middleware для Hono v4. При каждом вызове middleware создаётся один скоуп запроса. Он доступен через переменные контекста Hono и освобождается после завершения цепочки обработчиков маршрута.

## Установка

```bash
pnpm add @inferdi/inferdi @inferdi/hono hono@^4
```

```ts
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { Container } from '@inferdi/inferdi'
import { inferdiHono, type InferdiHonoScopeEnv } from '@inferdi/hono'
```

## Скоуп запроса {#scope-запроса}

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

`c.get('di')` эквивалентен `c.var.di`.

## Собственный ключ

Если предыдущий middleware уже использует `di`, выберите для скоупа ключ `requestScope`. В обработчике каждое значение сохраняет свой тип.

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

Адаптер проверяет выбранный ключ перед созданием и перед публикацией скоупа. Допустимы `undefined` и значение с методом `dispose()`. При другом значении адаптер сообщает, какой ключ занят, и оставляет его значение на месте. Если фабрика уже создала скоуп, адаптер освобождает его по правилам ошибки публикации и передаёт ошибку коллизии фреймворку. При такой очистке используйте аргумент `scope` в `disposeScope`. В контексте остаётся значение, которое записал предыдущий middleware.

Адаптер не расширяет глобальный тип `ContextVariableMap` в Hono. Поэтому TypeScript может заметить, что middleware не подключено.

## Опции

| Опция | По умолчанию | Назначение |
| --- | --- | --- |
| `container` | обязательна | Корневой контейнер. Middleware его не очищает. |
| `key` | `'di'` | Ключ переменной контекста. |
| `createScope` | `root.createScope()` | Позволяет задать создание скоупа запроса. |
| `setupScope` | нет | Выполняет дополнительную инициализацию после создания скоупа. |
| `disposeScope` | `scope.dispose()` | Позволяет задать освобождение ресурсов. |
| `autoDispose` | `true` | `false` или предикат, вернувший `false`, передаёт владение приложению. |
| `onDisposeError` | `console.error` | Обработчик ошибок очистки. |

`InferdiHonoOptions<typeof root>` по умолчанию использует Hono `Env` и ключ `di`. В `createScope` контекст ещё содержит исходные переменные. В `setupScope` по `c.var[key]` уже доступен новый скоуп. Выберите другой ключ, если исходное окружение Hono объявляет для этого свойства несовместимый тип.

## Стриминг

Функции потоковой передачи Hono могут вернуть `Response` до завершения обработчика потока. В таких маршрутах вызывайте `skipInferdiDispose(c)` и освобождайте скоуп при завершении потока.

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

Ошибка маршрута, которую видит адаптер, отменяет skip. Настройка `autoDispose` по-прежнему действует. Skip охватывает все экземпляры middleware InferDI в одном контексте Hono. Освобождайте каждый удержанный скоуп на своей границе завершения.

Одиночный литеральный ключ гарантирует наличие скоупа. Для union, широкого `string` или шаблонного ключа проверяйте наличие значения. Для работы на Node.js 16.9 и выше хост должен предоставлять Fetch API. При использовании `@hono/node-server` учитывайте требования этого пакета к Node.js.
