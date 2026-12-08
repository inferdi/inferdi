---
description: "InferDI をインストールし、型付きサービスを解決して、リクエストスコープと開発・本番ランタイムの選択を設定します。"
---

# クイックスタート

ユーザー名のディレクトリを作り、キーで取得したあと、リクエストごとのコンテキストを追加します。

## インストール

::: code-group

```bash [pnpm]
pnpm add @inferdi/inferdi
```

```bash [npm]
npm install @inferdi/inferdi
```

```bash [yarn]
yarn add @inferdi/inferdi
```

:::

TypeScript 5.2 以降を使用してください。Bun と Deno のコマンドは[インストール](./installation)を参照してください。

## グラフを構築する

`quick-start-sync.ts` でユーザー名のマップを登録し、依存タプルにそのキーを指定します。InferDI が `UserDirectory` のコンストラクターにマップを渡します。

<<< ../../../snippets/quick-start-sync.ts#graph

## 型付きサービスを取得する {#サービスを解決する}

同じファイルに次の行を追加します。TypeScript は `'users'` キーから `UserDirectory` 型を推論します。TypeScript の実行環境でファイルを実行すると `Ada` と表示されます。

<<< ../../../snippets/quick-start-sync.ts#resolve

登録の依存タプルを `['userName']` に変えてみてください。グラフにあるキーは `'userNames'` なので、エディターや `tsc` で登録箇所に型エラーが出ます。

```ts twoslash
// @errors: 2554
import { Container } from '@inferdi/inferdi'

class UserDirectory {
  constructor(private readonly names: ReadonlyMap<string, string>) {}
}

new Container()
  .registerValue('userNames', new Map([['u1', 'Ada']]))
  .registerClass('users', UserDirectory, ['userName']) // [!code error]
```

次へ進む前に `['userNames']` に戻してください。

## ディレクトリを共有し、リクエストを分ける {#ライフタイムを選ぶ}

`'users'` には既定の `singleton` を使います。子スコープから繰り返し取得しても、同じディレクトリを再利用できます。リクエスト ID はリクエストごとに変わるので、スコープ入力として宣言し、`RequestUsers` を `scoped` にしてリクエストスコープごとに一つのインスタンスを持たせます。

次のコードを、最初のファイルと同じ場所に `quick-start-scope.ts` として保存します。

<<< ../../../snippets/quick-start-scope.ts

`await handle('req-1', 'u1')` は `{ requestId: 'req-1', name: 'Ada' }` を返します。処理が例外を投げても、`finally` が子スコープを閉じます。戻り値のデータはスコープを閉じたあとも使えます。共有ディレクトリの所有者はルートコンテナーです。アプリケーションの終了時にルートを閉じます。解決のたびにインスタンスを作りたいサービスには `transient` を使います。[スコープ入力](../core/scope-inputs) · [スコープとリソース破棄](../core/scopes)

## 開発時の診断を有効にする

npm パッケージとこの例のルートインポートを使う場合は、コンパイルしたコードを `node --conditions=development dist/main.js` で実行すると診断が有効になります。グラフの検証例とデプロイ時の選択手順は、[開発用と本番用のランタイム](./runtime-selection)を参照してください。

## アプリケーションに組み込む {#次に読むページ}

[構成ルート](./composition-root)でサービス定義と組み立てを分けるか、[フレームワークアダプター](../adapters/)で型付きスコープを組み込めます。設計の背景は [InferDI を選ぶ理由](./why-inferdi)を参照してください。
