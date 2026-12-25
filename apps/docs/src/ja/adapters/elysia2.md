# Elysia 2 アダプター

`@inferdi/elysia2` は InferDI を Elysia `^2.0.0-rc.7` に接続します。入力の検証後にリクエストスコープを作成し、`di.scope` で公開して、Elysia の `defer` フックで破棄します。Elysia `^1.4.20` では [Elysia 1 アダプター（`@inferdi/elysia`）](./elysia)を使用してください。

## インストール

InferDI `^7.0.0`、ピア依存関係 `elysia@^2.0.0-rc.7`、TypeScript 5.7 以降が必要です。Node.js の最小バージョンは 22.18 です。Node の HTTP サーバーには動作確認済みの `@elysia/node@2.0.0-rc.2` を使用してください。Bun 1.4.5 でも動作を確認しています。 RC.7、RC.9〜RC.13 で動作を確認しています。

```bash
pnpm add @inferdi/inferdi@^7.0.2 @inferdi/elysia2@^7.0.2 elysia@^2.0.0-rc.7
# Node の HTTP サーバーを使う場合
pnpm add @elysia/node@2.0.0-rc.2
```

## リクエストスコープ

`.use(inferdiElysia(...))` の後にルートを登録します。この例では、ルートが `x-user-id` ヘッダーと JSON ボディを検証した後に、プラグインがスコープを作成し `setupScope` を実行します。入力の検証でリクエストが拒否された場合、どちらのコールバックも実行されません。

<<< ../../../snippets/elysia2.ts#request-scope

`createScope(parent, context)` は、宣言したスコープ入力にリクエストヘッダーの値を渡します。コールバックが受け取るのは Elysia の汎用リクエストコンテキストです。`body.quantity` など、ルートのスキーマに応じた型はハンドラー内で推論されます。ハンドラーの `di.scope` は `createScope` が返したインスタンスそのもので、`setupScope` で初期化したサービスが使えます。独立した `setupValidatedScope` フックは Elysia 1 アダプターのものです。

プラグインは検証後に実行されます。スキーマはフィールド全体を置換できるため、フックでは `body`、`query`、`params`、`headers` を `unknown` から絞り込んでください。ルートハンドラではスキーマの型推論が維持されます。

## ルート専用モードとカスタムキー

`scopePerRequest: false` の場合、`di.scope` はプラグインに渡したルートコンテナーそのものです。ルートを所有するのはアプリケーションで、シャットダウン時の破棄もアプリケーションが行います。このモードではリクエストのライフサイクルフックは登録されず、リクエストスコープ専用のオプションは使えません。

<<< ../../../snippets/elysia2.ts#root-only

どちらのモードでも、`key: 'appDI'` を設定すると `appDI.scope` でアクセスできます。次の例では上のルートコンテナーを再利用します。

<<< ../../../snippets/elysia2.ts#custom-key

単一の文字列リテラルを指定すると必須のプロパティになります。有限個の文字列リテラルのユニオンでは、候補それぞれがオプショナルなプロパティになります。`.scope` を読む前にそのプロパティが存在することを確認してください。型付き API は、広い `string` 型、候補が有限でないテンプレートリテラル型、シンボル、予約名を拒否します。予約名には、`body`、`defer`、`contentType` などの標準フィールド、クリーンアップ用の `phase` と `error`、`_arf` などの内部名、プロトタイプのキー、`~` で始まる名前が含まれます。

## オプション

| オプション | デフォルト | 用途 |
| --- | --- | --- |
| `container` | 必須 | アプリケーションが所有するルートコンテナー。 |
| `key` | `'di'` | `.scope` を持つコンテキストのプロパティ。 |
| `scopePerRequest` | `true` | `false` でルート専用モードを選択。 |
| `createScope` | `root.createScope()` | 検証後にリクエストスコープを作成。 |
| `setupScope` | なし | ルートハンドラーの実行前に新しいスコープを初期化。 |
| `disposeScope` | `scope.dispose()` | リクエストスコープを破棄。 |
| `autoDispose` | `true` | 真偽値またはクリーンアップの判定関数。`false` の場合、引き渡し後の破棄はアプリケーションが担当。 |
| `onDisposeError` | `console.error` | クリーンアップの失敗を処理。 |

`createScope(parent, context)`、`setupScope(scope, context)`、`disposeScope(scope, context)`、判定関数 `autoDispose(context)`、`onDisposeError(error, context)` は同期的に実行するか、Promise を返せます。後ろの 3 つにはクリーンアップコンテキストが渡されます。このコンテキストには `request`、`phase`（`'setup'`、`'error'`、`'afterResponse'` のいずれか）、取得できた場合は元のエラーや中断理由、および設定したキーにこのプラグインインスタンスのプロパティが含まれます。

破棄の判定関数が失敗すると、アダプターはその失敗を報告して破棄を試みます。クリーンアップの失敗は `onDisposeError` に渡され、未設定の場合は `console.error` に記録されます。エラーハンドラーも失敗した場合は両方を記録します。元のリクエストエラーとレスポンスは維持されます。

## ライフサイクルと所有権

アダプターは Elysia の `defer` を使ってリクエストスコープを破棄します。セットアップに失敗した場合や、引き渡し前に中断を検知した場合は、手動破棄モードでも作成済みのスコープを破棄します。引き渡し後は `autoDispose` と `skipInferdiDispose(context)` が適用されます。スキップは、同じ Elysia の呼び出しに含まれるこのアダプターの全インスタンスに適用されます。

アダプターの `onError` がエラーを検知するとスキップは無効になりますが、`autoDispose` の設定は引き続き適用されます。先に実行された `onError` がレスポンスを返し、アダプターがエラーを検知できなかった場合は、スキップが有効なままです。

## ストリーミングと手動破棄 {#streaming}

rc.7 の `defer` は、ジェネレーター、Server-Sent Events（SSE）、直接返した `ReadableStream` が正常に終了するまで待機します。`Response(stream)`、`bytes()`、`mapResponse` で追加されたストリームでは、先にクリーンアップが実行されることがあります。クライアントが切断すると、`await` で中断中のジェネレーターが再開する前に破棄されることもあります。Elysia のクリーンアップ後もスコープを使う処理が続く場合は、アプリケーションで破棄を引き受けてください。レスポンスでラップしたストリームについては [Elysia issue #2065](https://github.com/elysiajs/elysia/issues/2065) を参照してください。

この例では、レスポンスを作成してから `skipInferdiDispose(context)` を呼びます。ストリームの終了、読み取りエラー、読み取りのキャンセル、リクエストの中断シグナルは、同じ処理でスコープを破棄します。この例の読み取りは同期的です。非同期ソースを使う場合は、どの終了経路でもソースを停止し、開始済みの操作がすべて完了してからスコープを破棄してください。

<<< ../../../snippets/elysia2-stream.ts#manual-stream
