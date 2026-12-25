---
description: "Справочник API ядра InferDI для TypeScript. Методы регистрации и получения сервисов, создания скоупов, композиции модулей и освобождения ресурсов."
---

# Справочник API

Здесь кратко описан публичный API ядра. Полные определения обобщённых типов приведены в README пакета и опубликованных декларациях TypeScript.

## Container

```ts
import {
  Container,
  type DependenciesMap,
  type Lazy,
  type AsyncLazy,
  type LazySpec,
  type AsyncLazySpec,
  type AsyncSpec,
  type Module,
  type Lifetime,
  type ScopeInputMap,
  type Spec,
  type SpecMap,
  type WithRequirements,
  type WithScope,
  type ModuleContainer
} from '@inferdi/inferdi'
```

```ts
class Container<T extends DependenciesMap = Record<never, never>> {
  constructor()

  declareScopeInputs<Inputs>()
  registerClass(key, Ctor, deps, lifetime?, lazyKey?)
  registerFactory(key, factory, lifetime?)
  registerFactory(key, factory, lifetime, lazyKey)
  registerFactory(key, factory, deps, lifetime?)
  registerFactory(key, factory, deps, lifetime, lazyKey)
  registerAsyncFactory(key, factory, deps, lifetime?, lazyKey?)
  registerValue(key, value)
  use(fn)

  createScope(inputs?)
  get(syncReadyKey)
  getAsync(readyKey): Promise
  has(key: string | symbol): boolean

  get disposed(): boolean
  dispose(): Promise<void>
  [Symbol.dispose](): void
  [Symbol.asyncDispose](): Promise<void>
}
```

`new Container()` создаёт пустой граф. Добавляйте сервисы методами регистрации и используйте `Container<Graph>` для типизации уже собранного контейнера.

## Выбор реализации {#container-options}

В npm импорт `@inferdi/inferdi` выбирает development, когда загрузчик включает условие `development`. В остальных случаях загружается production. Типы корневого импорта описывают прикладной API для обеих реализаций. В JSR корневой импорт всегда загружает production.

Импорты `@inferdi/inferdi/production` и `@inferdi/inferdi/development` выбирают реализацию явно. `@inferdi/inferdi/testing` предоставляет тот же конструктор, что и `/development`, внутри одного формата модулей, включая `.override()`.

## Методы регистрации

| Метод | Аргумент функции | Тип в графе | Разрешение |
| --- | --- | --- | --- |
| `registerClass` | Аргументы конструктора из `deps` | `Spec` или `AsyncSpec`, если есть асинхронные зависимости | `get` или `getAsync` |
| `registerFactory(key, factory, ...)` | Резолвер только для чтения, отфильтрованный по времени жизни | `Spec` результата фабрики | `get` |
| `registerFactory(key, factory, deps, ...)` | Контейнер с доступом только к `deps` | `Spec` с требованиями к входным данным | `get` |
| `registerAsyncFactory` | Значения зависимостей по порядку, после ожидания декларативных асинхронных зависимостей | `AsyncSpec<Awaited<ReturnType>>` | `getAsync` |
| `registerValue` | Нет | Внешний singleton `Spec` | `get` |

В разделе [Фабрики](../core/factories) описано, какие перегрузки учитывает вывод типов и как явный тип сервиса влияет на проверку.

`registerClass`, `registerFactory` и `registerAsyncFactory` поддерживают время жизни `singleton`, `scoped` и `transient`. При добавлении ленивой обёртки через `registerFactory` укажите время жизни явно, даже если это `singleton`. `registerValue` всегда создаёт singleton-регистрацию, значение которой принадлежит внешнему коду.

Параметр `lazyKey` у `registerClass` или `registerFactory` добавляет управляемую ленивую обёртку типа `LazySpec`. Если класс стал асинхронным из-за зависимостей, добавляется `AsyncLazySpec`. Фабрика `registerFactory`, возвращающая Promise, остаётся синхронной записью `Spec<Promise<T>>`, а её обёртка имеет тип `Lazy<Promise<T>>`. Если в графе нужен итоговый тип сервиса, используйте `registerAsyncFactory`.

`registerClass`, `registerFactory` и `registerAsyncFactory` принимают `Lifetime | undefined`. При `undefined` действует singleton по умолчанию. Компилятор проверяет до восьми последних публичных перегрузок конструктора. Чтобы использовать более раннюю сигнатуру, передайте конструктор через переменную с этой сигнатурой.

`registerAsyncFactory` поддерживает те же варианты времени жизни и необязательный пятый аргумент `lazyKey`. Основная запись хранит итоговый тип как `AsyncSpec`, а ленивая обёртка имеет тип `AsyncLazySpec<Awaited<ReturnType>, L>`. Классы, зависящие от самого сервиса, становятся асинхронными. Зависимость от обёртки остаётся синхронной: сервис получают через `getAsync()`, обёртку через `get()`.

`registerAsyncFactory` и вызовы `registerClass`, в которых кортеж допускает асинхронный ключ, требуют неизменяемого кортежа зависимостей (`readonly`). При регистрации InferDI запоминает порядок ключей зависимостей. Для литералов TypeScript автоматически выводит `readonly`. Вызовы `registerClass` только с синхронными зависимостями по-прежнему принимают изменяемые кортежи.

У `registerFactory` с объявленным списком зависимостей и у `registerAsyncFactory` одинаковый порядок аргументов. Но функция синхронной фабрики получает контейнер, ограниченный ключами из `deps`, а функция асинхронной фабрики получает готовые значения зависимостей по порядку:

```ts
registerFactory(key, resolverFactory, deps, lifetime, lazyKey)
registerAsyncFactory(key, valueFactory, deps, lifetime, lazyKey)
```

Development отклоняет подмену сервиса, который создаётся или уже закэширован. Подмена также может быть отклонена, если закэшированный потребитель уже прочитал зависимость, даже transient. Некоторые завершённые чтения не оставляют следа, по которому можно заблокировать подмену. Если тесту нужна другая зависимость, соберите новый граф или скоуп.

Значение подмены должно подходить каждой возможной регистрации выбранных ключей. Одна регистрация `Spec<number | string>` принимает оба типа. Если разные ветки регистрируют `Spec<number>` и `Spec<string>`, подменяйте сервис в ветке, где известен его конкретный тип.

Один вызов с ключом типа union, широким `string` или `symbol` либо шаблоном вроде `` `plugin:${string}` `` регистрирует один фактический ключ. Граф резервирует все варианты для проверки коллизий. Типизированное разрешение, зависимости, подмены и вспомогательные типы карты сервисов используют гарантированные ключи. Основной ключ и lazy-ключ проверяются независимо. Возможные ключи именованного модуля можно указать через `Module<Requirements, Provides, PossibleKeys>`.

## Входные данные скоупа и разрешение {#scope-inputs-и-разрешение}

`declareScopeInputs<Inputs>()` объявляет scoped-записи только на уровне типов. `createScope(inputs)` передаёт любую часть недостающих значений и возвращает контейнер, в котором набор готовых ключей учитывает эти данные. Переданные значения остаются во владении приложения.

| API | Допустимые ключи |
| --- | --- |
| `get()` | Готовые ключи без `AsyncSpec` |
| `getAsync()` | Все готовые синхронные и декларативные асинхронные ключи |
| `has()` | Любой строковый или символьный ключ; доказывает только наличие регистрации |

Дочерний скоуп через `.has()` видит позднюю регистрацию предка, даже если его статический граф не содержит ключ.

Регистрация фиксирует ключи зависимостей и их порядок. Последующие изменения исходного массива конструктора или асинхронной фабрики не влияют на разрешение.

`has()` не доказывает готовность или синхронность ключа. Объявленные входные данные скоупа существуют только на уровне типов и не являются регистрациями, поэтому `has()` возвращает для них `false` даже после передачи значений в `createScope(inputs)`. Уточнение состояния типов описано в разделе [Входные данные скоупа](../core/scope-inputs), а Promise-поведение - в [Асинхронных зависимостях](../core/async-dependencies).

## Типы пространства имён Container {#типы-namespace}

```ts
namespace Container {
  type Scope<Graph>
  type KeyReservation<K>
  type ReadyKeys<C>
  type SyncReadyKeys<C>
  type Resolve<C>
  type ResolveUnwrapped<C>
  type UnwrappedValue<C, K>
  type Providers<C>
}
```

| Тип | Назначение |
| --- | --- |
| `Container.ReadyKeys<C>` | Извлекает ключи, для которых предоставлены входные данные скоупа; обобщённая функция получения сервисов может передать их в `getAsync`. |
| `Container.SyncReadyKeys<C>` | Извлекает готовые синхронные ключи, которые обобщённая функция получения сервисов может передать в `get`. |
| `Container.Resolve<C>` | Извлекает плоскую карту `{ key: Value }` из собранного контейнера. |
| `Container.ResolveUnwrapped<C>` | Как `Resolve`, но разворачивает управляемые `LazySpec` и `AsyncLazySpec`, включая каждый вариант объединения; обычные сервисы-обёртки не меняются. |
| `Container.UnwrappedValue<C, K>` | Находит один развёрнутый тип сервиса. |
| `Container.Providers<C>` | Набор функций без аргументов, возвращающих сервисы, для тестов; объявленные входные данные скоупа исключены. |

Обобщённая функция получения сервисов в v6 должна сохранять допустимый набор ключей. Для `get()` используйте `Container.SyncReadyKeys<C>`, а для `getAsync()` - `Container.ReadyKeys<C>` вместо неограниченного `keyof T`.

## Публичные типы

```ts
type Lazy<T> = { readonly get: () => T }
type AsyncLazy<T> = { readonly get: () => Promise<T> }
type Lifetime = 'singleton' | 'scoped' | 'transient'
type DependenciesMap = Record<
  string | symbol,
  Spec<unknown, Lifetime> | AsyncSpec<unknown, Lifetime>
>

interface Spec<V, L extends Lifetime = 'singleton'> {
  readonly type: V
  readonly lifetime: L
  readonly async: false
}

interface AsyncSpec<V, L extends Lifetime = 'singleton'> {
  readonly type: V
  readonly lifetime: L
  readonly async: true
}

interface LazySpec<V, TargetLifetime extends Lifetime>
  extends Spec<Lazy<V>, 'transient'> {
  readonly lazyOf: TargetLifetime
}

interface AsyncLazySpec<V, TargetLifetime extends Lifetime>
  extends Spec<AsyncLazy<V>, 'transient'> {
  readonly lazyOf: TargetLifetime
}

type SpecMap<M, L extends Lifetime = 'singleton'> = {
  [P in keyof M]: Spec<M[P], L>
}
```

Контракт именованных модулей и подмен в тестах описан в разделе [Модули](../core/modules).

Development отклоняет коллизии с видимыми регистрациями и переданными входами скоупа, в том числе при поздней регистрации у предка.

`LazySpec` и `AsyncLazySpec` содержат закрытый признак режима, существующий только в системе типов. В явных описаниях `Container` и `Module` используйте эти именованные типы для управляемых ленивых обёрток. Признак не создаёт поля во время выполнения и не экспортируется.

`Spec`, `AsyncSpec`, `LazySpec` и `AsyncLazySpec` описывают записи графа на уровне типов; их поля не добавляются в разрешённые значения сервисов.

`ScopeInputMap<M>` преобразует конечный набор обязательных строковых и символьных свойств в описание входных данных скоупа. Он отклоняет необязательные и числовые ключи, широкие индексные сигнатуры и объединения типов с разными наборами ключей. `WithRequirements<S, K>` добавляет к записи графа требования к входным ключам; это удобно для сервисов, возвращаемых именованным модулем. Полные определения условных типов приведены в опубликованных декларациях TypeScript.

## Форма API адаптеров

### HTTP-адаптеры

Адаптеры Fastify, Hono, Koa, Express и обеих версий Elysia предоставляют следующие экспорты.

- функцию интеграции, например `inferdiFastify`
- `skipInferdiDispose`
- `MaybePromise`
- структурные `InferdiScope`, `InferdiRoot`, `InferdiScopeOf`
- типы опций и вспомогательные типы для конкретного фреймворка

Оба адаптера Elysia экспортируют `inferdiElysia`. [Адаптер Elysia 1 (`@inferdi/elysia`)](../adapters/elysia) для Elysia `^1.4.20` помещает контейнер в `context.di`. [Адаптер Elysia 2 (`@inferdi/elysia2`)](../adapters/elysia2) для `^2.0.0-rc.7` предоставляет его через `context.di.scope` и экспортирует тип поля `InferdiElysiaBinding`.

### React-адаптер

- `@inferdi/react` экспортирует `inferdiReact`, `InferdiReactBinding`, `InferdiStableSyncKey`, `InferdiStableAsyncKey`. Биндинг предоставляет `Provider` и хуки `useContainer`, `useService`, `useAsyncService` и `useAsyncServices`.
- `@inferdi/react/scopes` экспортирует `inferdiReactScope`, `InferdiReactScopeBinding<Scope, Input>`, `InferdiReactScopeOptions<Parent, Scope, Input>`. В дочернем биндинге также есть `ScopeProvider`.

Точные имена и детали жизненного цикла описаны на страницах адаптеров.
