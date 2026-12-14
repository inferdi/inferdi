# Адаптер Fastify

[`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) интегрирует InferDI с Fastify v5. Плагин предоставляет корневой контейнер через `app.di`. В режиме с отдельным скоупом на запрос он создаёт скоуп в `onRequest`, сохраняет его в `request.di` и регистрирует хук очистки `onResponse`.

## Установка

```bash
pnpm add @inferdi/inferdi @inferdi/fastify fastify@^5
```

```ts
import Fastify, { type FastifyRequest } from 'fastify'
import { Container } from '@inferdi/inferdi'
import { inferdiFastify } from '@inferdi/fastify'
```

## Скоуп запроса {#scope-запроса}

Опубликуйте конкретные типы контейнеров через расширение модуля:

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

В `app.register` Fastify не может полностью вывести параметры типов плагина для хуков, переданных прямо в опциях. Явно указывайте типы параметров таких хуков.

## Опции

| Опция | По умолчанию | Назначение |
| --- | --- | --- |
| `container` | обязательна | Корневой контейнер, выставленный как `app.di`. |
| `scopePerRequest` | `true` | `false` для режима без скоупа запроса. |
| `createScope` | `root.createScope()` | Позволяет задать создание скоупа запроса. |
| `setupScope` | нет | Выполняет дополнительную инициализацию после создания скоупа. |
| `disposeScope` | `scope.dispose()` | Позволяет задать освобождение ресурсов. |
| `autoDispose` | `true` | `false` или предикат, вернувший `false`, передаёт владение приложению. |
| `disposeRootOnClose` | `false` | Освобождает корневой контейнер во время `fastify.close()`. |
| `onDisposeError` | `request.log.error` | Обработчик ошибок очистки скоупа запроса. |

## Режим без скоупа запроса {#режим-без-scope-запроса}

```ts
await app.register(inferdiFastify, {
  container: root,
  scopePerRequest: false,
})

app.get('/health', async function () {
  return this.di.get('health').check()
})
```

В этом режиме адаптер не добавляет `di` в объект запроса и не устанавливает хуки его жизненного цикла.

## Заметки о жизненном цикле

- `request.di` становится доступным после успешной настройки скоупа.
- При ошибке настройки адаптер освобождает частично подготовленный скоуп и передаёт дальше только исходную ошибку.
- Хуки очистки могут обращаться к `request.di` во время выполнения.
- Если адаптер увидел ошибку запроса, он игнорирует `skipInferdiDispose`. Политика `autoDispose` продолжает действовать.
- Если клиент отключился до завершения ответа, очистку запускает событие `close` нативного объекта ответа. Если setup ещё работает, адаптер освободит скоуп после его завершения без передачи в обработчик.
- Ошибки освобождения корневого контейнера передаются через `fastify.close()` только при включённом `disposeRootOnClose`.

Если соединение уже закрыто к моменту запуска плагина, он пропускает создание скоупа. При `disposeRootOnClose: true` сервер ждёт завершения создания, настройки и автоматической очистки, включая обработку ошибок. Прежде чем закрыть корневой контейнер, освободите все скоупы, которыми управляет приложение.

### Как избежать пропуска очистки при ошибке в `onResponse` {#response-hook-errors}

Предшествующие общие и унаследованные хуки `onResponse` должны передавать управление дальше. Исключение, отклонённый Promise или `done(error)` могут прервать цепочку до очистки. При `disposeRootOnClose: true` вызов `app.close()` в этом случае может зависнуть. Закрытие соединения после отправки ответа и завершение `await reply` не означают, что хуки уже отработали.

Обрабатывайте ошибки внутри каждого хука, в том числе сбои логирования. Завершайте асинхронный хук успешно. В хуке с обратным вызовом вызовите `done()` ровно один раз без ошибки. Не смешивайте эти способы. Если Fastify пропустит хук очистки, `onDisposeError` не получит ошибку предыдущего хука.

### Ручное управление

Для одного успешного запроса вызовите `skipInferdiDispose(request)` до отправки ответа. Обрыв соединения после передачи скоупа сохраняет этот выбор. Для всех запросов `autoDispose: false` передаёт скоуп приложению при его публикации в `request.di`. Предикат передаёт владение только в том случае, если он выполнился и вернул `false`.

Организуйте очистку независимо от последующих хуков ответа, включая случаи ошибки и отключения клиента. Когда работа со скоупом завершится, один раз выполните `await scope.dispose()` в `finally`. Если работа может продолжиться после остановки сервера, оставьте `disposeRootOnClose: false` и освободите корневой контейнер после завершения очистки всех дочерних скоупов.
