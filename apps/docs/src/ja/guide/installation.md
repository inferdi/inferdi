# インストール

InferDI は、一致するパッケージ名と一致するバージョンで npm および JSR に公開されています。Node と Bun には npm 互換のインストールを、Deno や TypeScript ソースを好むランタイムには JSR を使用してください。

このガイドは InferDI 7 向けです。コアとアダプターには対応する 7.x を使用します。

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

npm パッケージでは `bun --conditions=development main.ts` で開発診断を有効にできます。JSR からインストールした場合、ルートは本番ランタイムです。

## Deno

```bash
deno add jsr:@inferdi/inferdi
```

```ts
import { Container } from '@inferdi/inferdi'
```

直接インポートすることもできます。

```ts
import { Container } from 'jsr:@inferdi/inferdi'
```

Deno で JSR から直接インポートする場合、開発診断には `jsr:@inferdi/inferdi/development`、本番には `jsr:@inferdi/inferdi/production`、テストの上書きには `jsr:@inferdi/inferdi/testing` を使います。

## 要件

| ランタイム      | 要件              |
|------------|-----------------|
| Node.js    | コアパッケージには 16 以降 |
| Bun        | 1.0 以降          |
| Deno | JSR パッケージを `deno add` で追加する場合は 1.42 以降 |
| TypeScript | 5.2 以降          |

InferDI とインストール済みフレームワークに必要な Node.js の最低バージョン

| InferDI | Node.js |
| --- | --- |
| `@inferdi/inferdi`, [React](../adapters/react) | 16+ |
| [Hono 4](../adapters/hono)（ホストが Fetch API を提供） | 16.9+ |
| [Hono 5](../adapters/hono) | 22.12+ |
| [Koa](../adapters/koa), [Express](../adapters/express) | 18+ |
| [Fastify](../adapters/fastify), [Elysia 1](../adapters/elysia) (`^1.4.20`) | 20+ |
| [Elysia 2](../adapters/elysia2) (`^2.0.0-rc.7`) | 22.18+ |

ネイティブの `Symbol.dispose` および `Symbol.asyncDispose` より前の Node バージョンでは、InferDI はインポート時にシンボルのポリフィルをインストールするため、Explicit Resource Management の相互運用が引き続き機能します。

公開される型宣言は Explicit Resource Management の型ライブラリを自身で参照します。ES2022 をターゲットにする利用側が TypeScript の `lib` 設定へ `ESNext.Disposable` を追加する必要はありません。

アプリケーション、開発、テスト用のエントリーは[開発用と本番用のランタイム](./runtime-selection)を参照してください。

## アダプターのインストール

各アダプターには、そのライフサイクルのルールと型のセットアップを解説した専用ページがあります。

コアパッケージ、アダプターパッケージ、そしてフレームワークの peer をインストールします。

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

Hono 4 の場合は同じ InferDI パッケージと `hono@^4` を使用してください。TypeScript と JSR の互換性については [Hono アダプターガイド](../adapters/hono) を参照してください。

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

Elysia は、使用するバージョンに対応したコマンドを実行してください。rc.7 で動作確認済みの Node HTTP アダプターと Bun のバージョンは [Elysia 2 ガイド](../adapters/elysia2)に記載しています。
