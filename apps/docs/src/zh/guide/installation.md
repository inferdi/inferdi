# 安装

InferDI 以一致的包名和一致的版本号发布到 npm 和 JSR。在 Node 和 Bun 上使用兼容 npm 的安装方式，或在 Deno 以及偏好 TypeScript 源码的运行时上使用 JSR。

本指南适用于 InferDI 7。核心包和适配器请使用配套的 7.x 版本。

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

通过 npm 安装时，使用 `bun --conditions=development main.ts` 启用开发诊断。通过 JSR 安装时，根入口使用生产运行时。

## Deno

```bash
deno add jsr:@inferdi/inferdi
```

```ts
import { Container } from '@inferdi/inferdi'
```

你也可以直接导入：

```ts
import { Container } from 'jsr:@inferdi/inferdi'
```

在 Deno 中直接使用 JSR 时，可导入 `jsr:@inferdi/inferdi/development` 启用开发诊断，导入 `jsr:@inferdi/inferdi/production` 选择生产运行时，或导入 `jsr:@inferdi/inferdi/testing` 使用测试覆盖。

## 环境要求

| 运行时 | 要求 |
| --- | --- |
| Node.js | 内核包需要 16 或更高版本 |
| Bun | 1.0 或更高版本 |
| Deno | 通过 JSR 执行 `deno add` 需要 1.42+ |
| TypeScript | 5.2 或更高版本 |

InferDI 和已安装框架所需的最低 Node.js 版本

| InferDI | Node.js |
| --- | --- |
| `@inferdi/inferdi`, [React](../adapters/react) | 16+ |
| [Hono 4](../adapters/hono)（宿主提供 Fetch API） | 16.9+ |
| [Hono 5](../adapters/hono) | 22.12+ |
| [Koa](../adapters/koa), [Express](../adapters/express) | 18+ |
| [Fastify](../adapters/fastify), [Elysia 1](../adapters/elysia) (`^1.4.20`) | 20+ |
| [Elysia 2](../adapters/elysia2) (`^2.0.0-rc.7`) | 22.18+ |

在原生 `Symbol.dispose` 和 `Symbol.asyncDispose` 出现之前的 Node 版本上，InferDI 会在导入时安装一个 symbol polyfill，使显式资源管理（Explicit Resource Management）的互操作仍能正常工作。

发布的声明文件会自行引用显式资源管理类型库。以 ES2022 为目标的使用者无需在 TypeScript 的 `lib` 配置中额外添加 `ESNext.Disposable`。

关于应用、开发和测试入口，请参见[开发版与生产版](./runtime-selection)。

## 适配器安装

每个适配器都有专门的页面，介绍其生命周期规则和类型配置。

安装内核包、适配器包以及框架对等依赖：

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

使用 Hono 4 时，请将框架依赖改为 `hono@^4`，InferDI 包保持相同。有关 TypeScript 和 JSR 的兼容性，请参阅 [Hono 适配器指南](../adapters/hono)。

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

请根据 Elysia 版本选择对应的命令。[Elysia 2 指南](../adapters/elysia2)列出了与 rc.7 一起测试的 Node HTTP 适配器和 Bun 版本。
