# Hono アダプター

[`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono) は Hono v4 と v5 のミドルウェアです。ミドルウェアの呼び出しごとに 1 つのリクエストスコープを作成し、それを Hono のコンテキスト変数を通じて公開し、境界の定まったルートパイプラインが完了した後に破棄します。

## インストール

```bash
pnpm add @inferdi/inferdi@7 @inferdi/hono@7 hono
```

Hono 4 を使う場合は `hono@^4` をインストールしてください。JSR では Hono 4 に `jsr:@inferdi/hono`、Hono 5 に `jsr:@inferdi/hono/v5` を使用します。Node.js では Hono 5 に 22.12 以降が必要です。Hono 4 には 16.9 以降と実行環境が提供する Fetch API が必要です。

TypeScript 5.2 以降は `skipLibCheck` を有効にすると利用できます。現在の Hono の型宣言を完全に検査するには TypeScript 5.7 以降が必要です。ESM では `moduleResolution: Bundler`、`Node16`、`NodeNext` のいずれかを使用します。Hono 5 を CommonJS で使う場合は TypeScript 5.8 以降と `module: NodeNext` を使用します。

```ts
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { Container } from '@inferdi/inferdi'
import { inferdiHono, type InferdiHonoScopeEnv } from '@inferdi/hono'
```

## リクエストスコープ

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

`c.get('di')` は `c.var.di` と同等です。

## カスタムキー

上流のミドルウェアがすでに `di` を使っている場合、スコープには `requestScope` を指定します。ハンドラーでは両方の値がそれぞれの型を保ちます。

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

アダプターはスコープの作成前と公開前に選択されたキーを確認します。`undefined` と呼び出し可能な `dispose()` を持つ値を受け入れます。それ以外の値は保持したまま、衝突したキーをエラーで知らせます。ファクトリがスコープを作成済みの場合は、公開失敗時の手順で解放してからエラーを報告します。 この場合、`disposeScope` では引数の `scope` を使います。コンテキストには前段の値が残っています。

このアダプターは Hono の `ContextVariableMap` をグローバルに拡張しないため、ミドルウェアの欠落は TypeScript から引き続き見えます。

## オプション

| オプション            | デフォルト                | 説明                                   |
|------------------|----------------------|--------------------------------------|
| `container`      | 必須                   | ルートコンテナ。このミドルウェアによって破棄されることはありません。   |
| `key`            | `'di'`               | コンテキスト変数のキー。                         |
| `createScope`    | `root.createScope()` | カスタムのリクエストスコープ作成。                    |
| `setupScope`     | なし                   | スコープ作成後に追加の初期化を行います。                 |
| `disposeScope`   | `scope.dispose()`    | カスタムの破棄。                             |
| `autoDispose`    | `true`               | `false` または `false` を返す述語は所有権を移譲します。 |
| `onDisposeError` | `console.error`      | クリーンアップ失敗のシンク。                       |

`InferdiHonoOptions<typeof root>` のデフォルトは Hono の `Env` と `di` キーです。`createScope` のコンテキストには上流の変数が残っています。`setupScope` では、新しいスコープを `c.var[key]` から取得できます。上流の Hono 環境で互換性のない型が宣言されている場合は、別のキーを指定してください。

## ストリーミング

Hono のストリーミングヘルパーは、ストリームコールバックが終わる前に `Response` を返すことがあります。`skipInferdiDispose(c)` を呼び出し、ストリームのライフサイクルからスコープを破棄してください。

この例では、`subscribe()` を持つ `events` サービスがグラフに登録されていることを前提とします。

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

アダプターが観測したルートエラーでは skip が無効になり、`autoDispose` は引き続き適用されます。skip は同じ Hono コンテキストのすべての InferDI ミドルウェアに適用されます。保持した各スコープは、アプリケーションの完了境界で破棄してください。

Hono 4 では `Error` インスタンス以外の throw された値はリクエストの外へ伝播します。Hono 5 は `Error` を `onError` に渡し、元の値を `error.cause` に保持します。どちらのバージョンにも同じスコープ所有権ルールが適用されます。

単一のリテラルキーではスコープが保証されます。動的キーではスコープの有無を確認してください。`@hono/node-server` を使う場合は、そのパッケージの Node.js 要件にも従ってください。
