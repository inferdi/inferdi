# Fastify アダプター

[`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) は Fastify v5 のプラグインです。スコープドモードでは、ルートを `app.di` として公開し、`onRequest` で 1 つのリクエストスコープを作成し、それを `request.di` として公開し、破棄用の `onResponse` フックを登録します。

## インストール

```bash
pnpm add @inferdi/inferdi @inferdi/fastify fastify@^5
```

```ts
import Fastify, { type FastifyRequest } from 'fastify'
import { Container } from '@inferdi/inferdi'
import { inferdiFastify } from '@inferdi/fastify'
```

## リクエストスコープ

モジュール拡張（module augmentation）で具体的なコンテナ型を公開します。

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

Fastify の `app.register` は、インラインフックに対してプラグインのジェネリクスを十分に深く推論できないため、具体的なスコープ型が必要な場合はフックのパラメータに型注釈を付けてください。

## オプション

| オプション                | デフォルト                | 説明                                                |
|----------------------|----------------------|---------------------------------------------------|
| `container`          | 必須                   | `app.di` として公開されるルートコンテナ。                         |
| `scopePerRequest`    | `true`               | ルート専用モードにするには `false` を設定します。                     |
| `createScope`        | `root.createScope()` | カスタムのリクエストスコープ作成。非同期でもかまいません。                     |
| `setupScope`         | なし                   | スコープ作成後に追加の初期化を行います。                              |
| `disposeScope`       | `scope.dispose()`    | カスタムの破棄。同期でも非同期でもかまいません。                          |
| `autoDispose`        | `true`               | `false` または `false` を返す述語は、所有権をアプリケーションコードに移譲します。 |
| `disposeRootOnClose` | `false`              | `fastify.close()` 中にルートを破棄します。                    |
| `onDisposeError`     | `request.log.error`  | リクエストスコープの破棄失敗のシンク。                               |

## ルート専用モード

ハンドラーがシングルトンサービスのみを必要とする場合は、ルート専用モードを使用します。

```ts
await app.register(inferdiFastify, {
  container: root,
  scopePerRequest: false,
})

app.get('/health', async function () {
  return this.di.get('health').check()
})
```

ルート専用モードは、リクエストデコレーションもリクエストライフサイクルフックもインストールしません。

## ライフサイクルに関する注意

- `request.di` は、セットアップが成功した後にのみ公開されます。
- セットアップの失敗は、構築途中のスコープを破棄し、元のセットアップエラーのみを表面化します。
- クリーンアップフックは、実行中に `request.di` を参照します。
- アダプターがリクエストのエラーを検出すると、`skipInferdiDispose` は無効になります。`autoDispose` は引き続き適用されます。
- レスポンスが完了する前にクライアントが切断すると、ネイティブレスポンスの `close` イベントでクリーンアップします。セットアップ中なら、その終了後にルートへ渡さずスコープを破棄します。
- ルートの破棄エラーは、`disposeRootOnClose` が有効な場合にのみ `fastify.close()` を通じて伝播します。

プラグインの開始時に接続が切れている場合、スコープは作成されません。`disposeRootOnClose: true` では作成、初期設定、エラー処理を含む自動解放が終わるまで終了処理が待機します。手動で管理するスコープの処理はルートを閉じる前に完了してください。

### `onResponse` のエラーでスコープの破棄が止まるのを防ぐ {#response-hook-errors}

先行する共有または継承された `onResponse` フックは処理を次に渡す必要があります。例外、Promise の拒否、`done(error)` によって破棄処理が実行されず、`disposeRootOnClose: true` の場合は `app.close()` が待ち続けることがあります。送信後に接続が閉じても、また `await reply` が完了しても、フックが終了したとは限りません。

ログ出力の失敗も含め、各フック内でエラーを処理してください。非同期フックは正常に終了させます。コールバック形式では引数なしの `done()` を 1 回だけ呼び、非同期形式と併用しないでください。Fastify が破棄用のフックをスキップすると、先行するフックのエラーは `onDisposeError` に届きません。

### 手動での破棄

個別のリクエストが成功した場合に手動で破棄するには、送信前に `skipInferdiDispose(request)` を呼びます。引き渡し後にクライアントが切断してもこの指定は有効です。`autoDispose: false` では、各スコープが公開された時点でアプリが所有権を引き継ぎます。判定関数を使う場合は、関数が実行されて `false` を返したときに限り所有権が移ります。

エラーや切断時も後続のフックに依存せず破棄できるようにし、最後の利用が終わったら `finally` で `await scope.dispose()` を 1 回実行します。サーバー終了後も処理が続く場合は `disposeRootOnClose: false` のまま、すべての子スコープの破棄が終わってからルートを破棄してください。
