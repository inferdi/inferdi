# フレームワークアダプター

InferDI アダプターは正確なコンテナー型をフレームワーク lifecycle に接続します。HTTP アダプターは request scope を 1 つ作成してフレームワーク固有の場所に公開します。React アダプターは型付き context を提供し、クライアントで作る子 scope も所有できます。

これがアダプターの仕事のすべてです。アダプターは薄いライフサイクルのグルーです。[`@inferdi/inferdi`](https://github.com/inferdi/inferdi/tree/main/packages/inferdi) をゼロ依存に保つのと同じ設計が、デコレーター、コントローラースキャン、ハンドラーパラメータ注入、ルート探索をコアから排除し続けています。あなたが選ぶのはフレームワークのリクエストライフサイクルであって、フレームワーク独自の依存性注入の考え方ではありません。

## パッケージ

| パッケージ                                                                               | フレームワーク    | スコープの場所        | ルート専用モード |
|-------------------------------------------------------------------------------------|------------|----------------|----------|
| [`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) | Fastify v5 | `request.di`   | あり       |
| [`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono)       | Hono v4/v5    | `c.var.di`     | なし       |
| [`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa)         | Koa v3     | `ctx.state.di` | なし       |
| [`@inferdi/express`](https://github.com/inferdi/inferdi/tree/main/packages/express) | Express 5  | `req.di`       | なし       |
| [`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) | [Elysia 1](./elysia) `^1.4.20` | `context.di` | あり |
| `@inferdi/elysia2` | [Elysia 2](./elysia2) `^2.0.0-rc.7` | `context.di.scope` | あり |
| [`@inferdi/react`](https://github.com/inferdi/inferdi/tree/main/packages/react)     | React 19.2+   | React context  | 外部 `Provider` |

React は以下の request lifecycle ではなく、コンポーネント lifecycle を使います。外部 `Provider` はコンテナーを dispose せず、managed `ScopeProvider` は commit 後に子 scope を作成して必ず dispose します。詳しくは [React アダプター](./react) を参照してください。

## 共通のライフサイクル契約

スコープを使う場合、通常は次の 4 段階でリクエストを処理します。

1. ルートコンテナーからスコープを **作成** します（`createScope`、デフォルトは `root.createScope()`）。Elysia 2 では入力の検証に成功してから作成します。
2. ハンドラー実行前に追加の初期化が必要なら、`setupScope` でスコープを **セットアップ** します。非同期でもかまいません。 Hono、Koa、Express は `setupScope` の前にコンテキストにスコープを設定します。どちらの Elysia アダプターも `setupScope` の後にスコープを公開します。Elysia 1 は検証前に、Elysia 2 は検証後にセットアップを実行します。Fastify はセットアップ成功後に `request.di` を設定し、失敗時はクリーンアップフックの実行中だけスコープを公開します。
3. リクエストを **処理** します。ルートハンドラーは公開されたスコープを使います。フレームワークが公開していれば、エラーハンドラーも使えます。
4. 所有権が移譲されていない限り、フレームワークの安全な完了ポイントでスコープを **破棄** します（`disposeScope`、デフォルトは `scope.dispose()`）。

既定のスコープ型は入力なしの `root.createScope()` に対応します。構造的に互換性のあるコンテナでオーバーロードが曖昧な場合は、`createScope: root => root.createScope()` を指定するか、この関数で入力を渡します。名前付きオプションでキーの型に `di` が含まれない場合、`key` は必須です。オプションに型を付ける前に、オーバーロードされたファクトリを `createScope: (root, ctx) => open(root, ctx)` のような明示的な呼び出しで包んでください。型注釈でオーバーロードが隠れる場合があります。

初期設定でファクトリーが渡す入力が必要な場合は、オプションの `createScope` を必須にしてください。任意にすると、入力なしで `root.createScope()` を呼び出せます。

### 共通オプション

| オプション                     | デフォルト                | 目的                                                                                                      |
|---------------------------|----------------------|---------------------------------------------------------------------------------------------------------|
| `container`               | 必須                   | アプリに公開されるルートコンテナ。アダプターはこれを破棄しません（Fastify のオプトインの `disposeRootOnClose` を除く）。                             |
| `createScope`             | `root.createScope()` | リクエストスコープを構築し、宣言済みの入力をここで渡します。非同期でもかまいません。                                                              |
| `setupScope`              | なし                   | ハンドラー実行前に追加の初期化を行います。非同期でもかまいません。                                                                       |
| `disposeScope`            | `scope.dispose()`    | カスタムのクリーンアップ。同期でも非同期でもかまいません。                                                                           |
| `autoDispose`             | `true`               | `false`、または `false` を返す述語を指定すると、破棄をあなたのコードに委ねます。                                                        |
| `onDisposeError`          | アダプターごとのシンク          | リクエストスコープの破棄失敗を受け取ります。Fastify は `request.log.error`、Koa は `ctx.app.emit('error')`、その他は `console.error`。 |
| `skipInferdiDispose(...)` | —                    | ストリーミングやバックグラウンド作業のために、1 つのリクエストをアプリケーション所有としてマークします。                                                   |

### エラーと所有権のルール

- **セットアップの失敗は元のエラーのみを表面化します。** `setupScope` がスローした場合、アダプターは構築途中のスコープを破棄し、そのエラーを再送出します。このクリーンアップ中のクリーンアップ失敗は `onDisposeError`（またはシンク）に送られ、表面化されるエラーに集約されることはありません。
- **検知したルートエラーがスキップを無効にします。** `autoDispose` は引き続き適用されます。Express は処理済みのルートエラーを検知できません。どちらの Elysia バージョンでも、先に実行された `onError` がレスポンスを返すとアダプターがエラーを検知できないことがあります。こうした場合はスキップが有効なままです。
- **引き渡し後はアプリケーションが所有権を引き受けられます。** `autoDispose: false`、判定結果が `false`、または `skipInferdiDispose` が有効な場合、アプリケーションが自身の完了時点でスコープを破棄します。Elysia 2 は引き渡し前に中断を検知すると、手動モードでも作成済みのスコープを破棄します。
- **レスポンスが生成された後のクリーンアップエラーはシンクにルーティングされ、握りつぶされます。** レスポンスはすでに送信されているため、遅れたクリーンアップ失敗がそれを破損させることは決してありません。

## 重要な違い

| アダプター   | 違い                                                                                                      |
|---------|---------------------------------------------------------------------------------------------------------|
| Fastify | 送信後に自動で破棄するには、[InferDI の `onResponse` フック](./fastify#response-hook-errors) まで処理が進む必要があります。途中で止まると、ルートの自動破棄を有効にしている場合にサーバーの終了も止まることがあります。 |
| Hono    | `await next()` の後に破棄します。ストリーミングヘルパーはストリーム作業が終わる前に戻ることがあるため、ストリーミングルートではしばしば `skipInferdiDispose` が必要です。 |
| Koa     | Node レスポンスの `finish` または `close` を待つため、通常のストリームボディにはスキップは不要です。                                          |
| Express | コールバックミドルウェアから処理済みのダウンストリームのルートエラーを検出できません。スキップされた失敗したリクエストはアプリケーション所有のままになります。                         |
| Elysia 1  | クリーンアップは `onAfterResponse` にバインドされています。そのフックに到達しなかった場合、スコープが保持するリソースはアダプターによって解放できません。                  |
| Elysia 2 | 引き渡し後は `defer` を使います。一部のレスポンスでラップされたストリームは破棄後も動作し続け、切断時にはジェネレーターの再開より先に破棄されることがあります。[ストリーミングと手動破棄](./elysia2#streaming)を参照してください。 |
