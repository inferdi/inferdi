# Адаптер Elysia

[`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) интегрирует InferDI с Elysia `^1.4.20`. В режиме с отдельным скоупом на запрос плагин создаёт скоуп, добавляет его в контекст Elysia и освобождает в `onAfterResponse`. Пользовательские обработчики ошибок также могут обращаться к этому скоупу.

Для Elysia `^2.0.0-rc.7` используйте [адаптер Elysia 2 (`@inferdi/elysia2`)](./elysia2).

## Установка

```bash
pnpm add @inferdi/inferdi @inferdi/elysia 'elysia@^1.4.20'
```

```ts
import { Elysia } from 'elysia'
import { Container } from '@inferdi/inferdi'
import { inferdiElysia } from '@inferdi/elysia'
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

Собственный ключ контекста:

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

Маршруты нужно регистрировать после `.use(inferdiElysia(...))` в типизированной цепочке Elysia.

## Опции

| Опция | По умолчанию | Назначение |
| --- | --- | --- |
| `container` | обязательна | Корневой контейнер. |
| `key` | `'di'` | Ключ контекста Elysia. |
| `scopePerRequest` | `true` | `false` для режима без скоупа запроса. |
| `createScope` | `root.createScope()` | Позволяет задать создание скоупа запроса. |
| `setupScope` | нет | Выполняет дополнительную инициализацию после создания скоупа. |
| `setupValidatedScope` | нет | Выполняет дополнительную инициализацию после валидации Elysia. |
| `disposeScope` | `scope.dispose()` | Позволяет задать освобождение ресурсов. |
| `autoDispose` | `true` | `false` или предикат, вернувший `false`, передаёт владение приложению. |
| `onDisposeError` | `console.error` | Обработчик ошибок очистки. |

`InferdiElysiaOptions<typeof root>` по умолчанию использует ключ `di`. Для другого литерального ключа и уточнённого скоупа укажите оба типа в options и передайте объект в `inferdiElysia`.

## Режим без скоупа запроса {#режим-без-scope-запроса}

```ts
const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    scopePerRequest: false,
  }))
  .get('/health', ({ di }) => di.get('health').check())
```

В этом режиме адаптер предоставляет корневой контейнер и не устанавливает хуки жизненного цикла скоупа запроса. TypeScript отклоняет опции, предназначенные только для режима со скоупами.

## Заметки о жизненном цикле

Очистка привязана к `onAfterResponse`. Если Elysia не вызывает этот хук, адаптер не может освободить ресурсы скоупа запроса. Служебное состояние запроса хранится через слабые ссылки, но они не заменяют освобождение ресурсов: для него всё равно нужен хук жизненного цикла. При ошибке маршрута или валидации `onError` запоминает ошибку, а очистка запускается в `onAfterResponse`. Ошибка отменяет действие `skipInferdiDispose`, при этом настройка `autoDispose` продолжает действовать.

Используйте `setupScope` для настройки до валидации. В `setupValidatedScope` доступны уже проверенные тело запроса, параметры запроса и маршрута, заголовки и cookies.

## Стриминг

Elysia может вернуть потоковый `Response` до завершения потока. Если scoped-сервисы нужны и после возврата из обработчика маршрута, вызовите `skipInferdiDispose(context)` и освободите скоуп самостоятельно.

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

Ошибка в любом из двух setup-хуков освобождает незавершённый скоуп до обработки ошибки приложением, даже при ручном освобождении. В `setupValidatedScope` каждый плагин видит собственный скоуп, в том числе при совпадении ключей. Литеральный ключ гарантирует наличие слота, динамический делает его опциональным. Выбирайте ключ вне полей контекста Elysia и зарезервированных ключей `phase`, `error`, `__proto__`, `constructor` и `prototype`. Регистрируйте плагин до `onError`, который может вернуть ответ, чтобы адаптер увидел ошибки маршрута, отменяющие skip.

Для нативного вывода типов маршрутов Elysia используйте TypeScript 5.4 или новее.

В `createScope` и `setupScope` параметры маршрута могут отсутствовать, а схема уже может задать значения по умолчанию. В `setupValidatedScope` сузьте типы `body`, `query`, `params` и `headers` из `unknown`. Схема может заменить поле целиком. AOT может пропустить ненужный разбор, включая cookies. Исходные заголовки доступны через `context.request.headers`.

При `aot: false` Elysia 1.4.20 и 1.4.32 могут вызвать `onAfterResponse` во время ожидания в асинхронном `onError`. К моменту возобновления обработчика scope может быть закрыт. Используйте AOT или скопируйте нужные данные до `await`.
