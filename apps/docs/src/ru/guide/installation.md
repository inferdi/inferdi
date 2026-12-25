# Установка

InferDI публикуется в npm и JSR с одинаковыми именами пакетов и версиями. Для Node и Bun используйте npm-совместимую установку, для Deno и сред, которым удобнее исходники TypeScript, используйте JSR.

Руководство рассчитано на InferDI 7. Используйте совместимые версии 7.x ядра и адаптеров.

## Node.js

```bash
npm install @inferdi/inferdi
pnpm add @inferdi/inferdi
yarn add @inferdi/inferdi
```

```ts
import { Container } from '@inferdi/inferdi'
```

## Bun

```bash
bun add @inferdi/inferdi
bunx jsr add @inferdi/inferdi
```

```ts
import { Container } from '@inferdi/inferdi'
```

С пакетом из npm команда `bun --conditions=development main.ts` включает диагностику. При установке из JSR корневой импорт выбирает production.

## Deno

```bash
deno add jsr:@inferdi/inferdi
```

```ts
import { Container } from '@inferdi/inferdi'
```

Можно импортировать напрямую:

```ts
import { Container } from 'jsr:@inferdi/inferdi'
```

При прямом импорте из JSR в Deno используйте `jsr:@inferdi/inferdi/development` для диагностики, `jsr:@inferdi/inferdi/production` для production и `jsr:@inferdi/inferdi/testing` для тестовых подмен.

## Требования

| Среда | Требование |
| --- | --- |
| Node.js | 16 или новее для основного пакета |
| Bun | 1.0 или новее |
| Deno | 1.42+ для `deno add` из JSR |
| TypeScript | 5.2 или новее |

Минимальные версии Node.js для InferDI и установленных версий фреймворков

| InferDI | Node.js |
| --- | --- |
| `@inferdi/inferdi`, [React](../adapters/react) | 16+ |
| [Hono 4](../adapters/hono) (среда предоставляет Fetch API) | 16.9+ |
| [Hono 5](../adapters/hono) | 22.12+ |
| [Koa](../adapters/koa), [Express](../adapters/express) | 18+ |
| [Fastify](../adapters/fastify), [Elysia 1](../adapters/elysia) (`^1.4.20`) | 20+ |
| [Elysia 2](../adapters/elysia2) (`^2.0.0-rc.7`) | 22.18+ |

На версиях Node без нативных `Symbol.dispose` и `Symbol.asyncDispose` InferDI при импорте устанавливает полифил символов, чтобы `using` и `await using` продолжали работать.

Опубликованные декларации сами подключают библиотеку типов для Explicit Resource Management. Если проект нацелен на ES2022, добавлять `ESNext.Disposable` в настройку TypeScript `lib` не нужно.

См. [Development и production](./runtime-selection) для выбора production, development и testing.

## Установка адаптеров

У каждого адаптера есть отдельная страница с правилами жизненного цикла и настройкой типов.

Установите основной пакет, пакет адаптера и peer-зависимость фреймворка:

### React

```bash
pnpm add @inferdi/inferdi @inferdi/react react@^19.2.0
```

### Fastify

```bash
pnpm add @inferdi/inferdi @inferdi/fastify fastify@^5
```

### Hono

```bash
pnpm add @inferdi/inferdi@7 @inferdi/hono@7 hono
```

Для Hono 4 используйте `hono@^4` с теми же пакетами InferDI. Требования к TypeScript и совместимость с JSR описаны в [руководстве по адаптеру Hono](../adapters/hono).

### Koa

```bash
pnpm add @inferdi/inferdi @inferdi/koa koa@^3
pnpm add -D @types/koa@^3
```

### Express

```bash
pnpm add @inferdi/inferdi @inferdi/express express@^5
pnpm add -D @types/express@^5
```

### Elysia 1

```bash
pnpm add @inferdi/inferdi @inferdi/elysia 'elysia@^1.4.20'
```

### Elysia 2

```bash
pnpm add @inferdi/inferdi@^7.0.2 @inferdi/elysia2@^7.0.2 elysia@^2.0.0-rc.7
```

Для Elysia выберите команду по версии фреймворка. В [руководстве по Elysia 2](../adapters/elysia2) указаны проверенные с rc.7 версии HTTP-адаптера Node и Bun.
