# Elysia アダプター

[`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) は Elysia `^1.4.20` のプラグインです。スコープドモードでは、1 つのリクエストスコープを作成し、それを Elysia コンテキスト上で公開し、ユーザーのエラーハンドラーが利用できるように保持し、`onAfterResponse` から破棄します。

Elysia `^2.0.0-rc.7` では [Elysia 2 アダプター（`@inferdi/elysia2`）](./elysia2)を使用してください。

## インストール

```bash
pnpm add @inferdi/inferdi @inferdi/elysia 'elysia@^1.4.20'
```

```ts
import { Elysia } from 'elysia'
import { Container } from '@inferdi/inferdi'
import { inferdiElysia } from '@inferdi/elysia'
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

カスタムのコンテキストキーの場合:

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

ルートは、型付けされた Elysia チェーン内で `.use(inferdiElysia(...))` の後に登録する必要があります。

## オプション

| オプション                 | デフォルト                | 説明                                   |
|-----------------------|----------------------|--------------------------------------|
| `container`           | 必須                   | ルートコンテナ。                             |
| `key`                 | `'di'`               | Elysia のコンテキストキー。                    |
| `scopePerRequest`     | `true`               | ルート専用モードにするには `false` を設定します。        |
| `createScope`         | `root.createScope()` | カスタムのリクエストスコープ作成。                    |
| `setupScope`          | なし                   | スコープ作成後に追加の初期化を行います。                 |
| `setupValidatedScope` | なし                   | Elysia のバリデーション後に追加の初期化を行います。        |
| `disposeScope`        | `scope.dispose()`    | カスタムの破棄。                             |
| `autoDispose`         | `true`               | `false` または `false` を返す述語は所有権を移譲します。 |
| `onDisposeError`      | `console.error`      | クリーンアップ失敗のシンク。                       |

`InferdiElysiaOptions<typeof root>` のデフォルトは `di` です。独自のリテラルキーと絞り込んだスコープを使うときは、両方の型をオプションに指定し、`inferdiElysia` に渡します。

## ルート専用モード

```ts
const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    scopePerRequest: false,
  }))
  .get('/health', ({ di }) => di.get('health').check())
```

ルート専用モードはルートコンテナを公開し、リクエストスコープのライフサイクルフックをインストールしません。スコープド専用のオプションは静的に拒否されます。

## ライフサイクルに関する注意

クリーンアップはライフサイクル上 `onAfterResponse` にバインドされています。Elysia がそのフックに到達しなかった場合、アダプターはリクエストスコープが保持するリソースを解放できません。リクエストごとの記録は弱参照で保持されますが、リソースの破棄にはライフサイクルフックの実行が必要です。 ルートやバリデーションでエラーが発生すると、`onError` がそのエラーを記録し、`onAfterResponse` がスコープを破棄します。エラー時は `skipInferdiDispose` の指定を無視します。`autoDispose` の設定は引き続き適用されます。

バリデーション前に必要な値には `setupScope` を使用してください。バリデーション済みのボディ、クエリ、パラメータ、ヘッダー、または Cookie から導出される値には `setupValidatedScope` を使用してください。

## ストリーミング

Elysia は、ストリームがドレインする前にストリーミングの `Response` を生成することがあります。スコープドサービスがルートの戻りの後に使用される場合は、`skipInferdiDispose(context)` を呼び出し、スコープを自分で破棄してください。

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

どちらのセットアップフックでも失敗した場合は、手動破棄の設定にかかわらず、アプリのエラー処理より先にスコープが破棄されます。検証後のセットアップでは、同じキーでも各プラグインが自身のスコープを参照します。リテラルキーではスコープが保証され、動的キーではオプショナルになります。Elysia の予約フィールドと `phase`、`error`、`__proto__`、`constructor`、`prototype` はキーに使わないでください。スキップを無効にするルートエラーを検出できるよう、レスポンスを返す `onError` より先にプラグインを登録してください。

Elysia のネイティブなルート型推論には TypeScript 5.4 以降を使用してください。

`createScope` と `setupScope` ではルートパラメータが存在しない場合やスキーマの既定値が設定済みの場合があります。`setupValidatedScope` では `body`、`query`、`params`、`headers` を `unknown` から絞り込んでください。スキーマはフィールド全体を置換できます。AOT は Cookie など未使用のデータの解析を省略できます。元のヘッダーは `context.request.headers` から取得できます。

`aot: false` の Elysia 1.4.20 と 1.4.32 では、非同期の `onError` が待機中に `onAfterResponse` が実行され、再開時にはスコープが閉じている場合があります。AOT を使うか、必要なデータを `await` の前にコピーしてください。
