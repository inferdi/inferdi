# Адаптер Koa

[`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa) добавляет middleware для Koa v3. Оно создаёт один скоуп на запрос, сохраняет его в `ctx.state.di` и освобождает после события `finish` или `close` у объекта ответа Node.js.

## Установка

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

## Скоуп запроса {#scope-запроса}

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

## Собственный ключ состояния {#собственныи-ключ-state}

Если предыдущий middleware уже использует `di`, выберите для скоупа ключ `requestScope`. В обработчике каждое значение сохраняет свой тип.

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

Адаптер проверяет выбранный ключ перед созданием и перед публикацией скоупа. Допустимы `undefined` и значение с методом `dispose()`. При другом значении адаптер сообщает, какой ключ занят, и оставляет его значение на месте. Если фабрика уже создала скоуп, адаптер освобождает его по правилам ошибки публикации и передаёт ошибку коллизии фреймворку. При такой очистке используйте аргумент `scope` в `disposeScope`. В контексте остаётся значение, которое записал предыдущий middleware.

## Опции

| Опция | По умолчанию | Назначение |
| --- | --- | --- |
| `container` | обязательна | Корневой контейнер. Middleware его не очищает. |
| `key` | `'di'` | Ключ в объекте состояния Koa. |
| `createScope` | `root.createScope()` | Позволяет задать создание скоупа запроса. |
| `setupScope` | нет | Выполняет дополнительную инициализацию после создания скоупа. |
| `disposeScope` | `scope.dispose()` | Позволяет задать освобождение ресурсов. |
| `autoDispose` | `true` | `false` или предикат, вернувший `false`, передаёт владение приложению. |
| `onDisposeError` | `ctx.app.emit('error')` | Обработчик ошибок очистки. |

В `setupScope` новый скоуп уже доступен по `ctx.state[key]`. Остальные поля состояния и расширения контекста сохраняют типы.

## Стриминг

Обычные тела потоковых ответов в Koa не требуют отключения автоочистки. Адаптер ждёт `finish` или `close`.

Используйте `skipInferdiDispose(ctx)` только когда код приложения продолжает использовать скоуп после завершения HTTP-ответа:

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

Наблюдаемая ошибка следующего обработчика отменяет skip при включённом автоматическом освобождении. С `autoDispose: false` после передачи скоупом владеет приложение.

Один вызов `skipInferdiDispose(ctx)` действует на все экземпляры middleware InferDI в этом запросе, включая экземпляры с разными ключами состояния. Приложение должно самостоятельно освободить каждый сохранённый скоуп.

Хуки очистки с общим ключом выполняются последовательно, и каждый видит свой скоуп до завершения. После очистки восстанавливается ранее видимое значение. Для динамического ключа проверяйте наличие скоупа перед чтением сервисов. Используйте тип состояния из адаптера при объявлении приложения, чтобы индексный тип Koa по умолчанию не скрывал опциональность.

Синхронные хуки очистки выполняются в обработчике события ответа. Временно заменённый слот восстанавливается сразу, если хуки не возвращают Promise.
