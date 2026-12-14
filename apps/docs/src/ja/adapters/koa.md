# Koa アダプター

[`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa) は Koa v3 のミドルウェアです。1 つのリクエストスコープを作成し、それを `ctx.state.di` として公開し、Node レスポンスが finish または close した後に破棄します。

## インストール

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

## リクエストスコープ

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

## カスタム state キー

上流のミドルウェアがすでに `di` を使っている場合、スコープには `requestScope` を指定します。ハンドラーでは両方の値がそれぞれの型を保ちます。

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

アダプターはスコープの作成前と公開前に選択されたキーを確認します。`undefined` と呼び出し可能な `dispose()` を持つ値を受け入れます。それ以外の値は保持したまま、衝突したキーをエラーで知らせます。ファクトリがスコープを作成済みの場合は、公開失敗時の手順で解放してからエラーを報告します。 この場合、`disposeScope` では引数の `scope` を使います。コンテキストには前段の値が残っています。

## オプション

| オプション            | デフォルト                   | 説明                                   |
|------------------|-------------------------|--------------------------------------|
| `container`      | 必須                      | ルートコンテナ。このミドルウェアによって破棄されることはありません。   |
| `key`            | `'di'`                  | Koa の state キー。                      |
| `createScope`    | `root.createScope()`    | カスタムのリクエストスコープ作成。                    |
| `setupScope`     | なし                      | スコープ作成後に追加の初期化を行います。                 |
| `disposeScope`   | `scope.dispose()`       | カスタムの破棄。                             |
| `autoDispose`    | `true`                  | `false` または `false` を返す述語は所有権を移譲します。 |
| `onDisposeError` | `ctx.app.emit('error')` | クリーンアップ失敗のシンク。                       |

`setupScope` では、`ctx.state[key]` から新しいスコープを取得できます。他の状態フィールドとコンテキスト拡張の型はそのままです。

## ストリーミング

通常の Koa ストリームボディにはスキップは不要です。アダプターは `finish` または `close` を待ちます。

`skipInferdiDispose(ctx)` は、バックグラウンド作業など、アプリケーションコードが意図的にスコープを HTTP レスポンスの境界を超えて保持する場合にのみ使用してください。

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

自動破棄が有効なら、観測できた後続ミドルウェアのエラーは skip を上書きします。`autoDispose: false` では引き渡し後のスコープをアプリケーションが所有します。

`skipInferdiDispose(ctx)` を一度呼ぶと、異なる state キーを使うものも含め、そのリクエストのすべての InferDI ミドルウェアインスタンスに適用されます。保持した各スコープはアプリケーション側で破棄する必要があります。

同じキーを使うクリーンアップフックは順番に実行され、完了まで自身のスコープを参照できます。その後、以前の値が復元されます。動的キーを使うときは、サービスを取得する前にスコープの有無を確認してください。

同期の解放フックはレスポンスイベント内で実行されます。フックが Promise を返さなければ、元の値はすぐに復元されます。
