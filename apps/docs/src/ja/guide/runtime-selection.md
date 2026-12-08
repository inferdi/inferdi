---
description: "開発用ランタイムで InferDI のグラフを検証し、デプロイするビルドで本番用ランタイムが選ばれていることを確認します。"
---

# 開発用と本番用のランタイム

InferDI 7 の二つのランタイムは同じアプリケーション API を持ち、有効なグラフでは同じように動作します。サービスとコンテナの組み立てには共通のコードを使います。開発用ランタイムは、その分の時間とメモリを使って、キーの重複登録や閉じたスコープからの読み取りなどの DI 操作を検査します。本番用ランタイムは、依存関係の解決、キャッシュ、リソースの解放をより少ないオーバーヘッドで実行します。

## 開発用ランタイムでグラフを検証する

TypeScript はグラフの型から分かるキー、依存関係、ライフタイムを検査します。実行して初めて分かる挙動は、開発用ランタイムで統合テストを実行して確かめます。デプロイ時に使う設定の分岐やモジュール、後から行う登録、起動後のサービス読み取りもテストします。リクエスト単位のサービスにはスコープ入力を渡し、アプリケーションが使う箇所で非同期解決、遅延読み取り、リソースの解放を確認します。開発用ランタイムが報告できるのは、実行した経路で観測できた DI 違反です。任意の非同期処理の再開や間接的な Promise の待機があると、観測できる範囲が限られます。

この例では、モジュールのコールバックにある二つの分岐を実行します。各実行でリクエスト ID を渡してスコープ内のレポートを非同期で取得し、スコープを閉じたときにレポートが解放されたことを確認します。外側の `finally` でルートコンテナを閉じます。

この例を `main.ts` として保存します。

<<< ../../../snippets/runtime/main.ts

Node.js 16 以降と npm を使い、空のディレクトリに InferDI 7 と TypeScript 5.2 以降をインストールします。このページのファイルをそのディレクトリにコピーし、コンパイルして実行します。

```bash
npm init -y
npm install '@inferdi/inferdi@^7'
npm install -D 'typescript@^5.2'
```

二つ目のファイルは `collision.ts` として保存します。最初の登録後も、古い参照 `base` の型は空のグラフのままです。二つ目の呼び出しはコンパイルできますが、開発用ランタイムで重複登録を実行すると `KEY_COLLISION` が報告されます。アプリケーションでは、各登録と `.use()` の戻り値を使って組み立てを続けます。

<<< ../../../snippets/runtime/collision.ts

```bash
npx tsc --strict --target ES2022 --module Node16 --lib ES2022,DOM --outDir dist main.ts collision.ts
node --conditions=development dist/main.js
node --conditions=development dist/collision.js
```

最初の実行では `Summary: req-1` と `Detailed report: req-2` が表示されます。二つ目は `KEY_COLLISION` で失敗します。テストで実装を差し替えるには、[テストとオーバーライド](../core/testing)を参照してください。

## デプロイで本番用ランタイムを選ぶ

npm パッケージでは、リゾルバーがエクスポート条件 `development` を有効にすると、`@inferdi/inferdi` は開発用ランタイムを選びます。ESM、CommonJS ともに既定は本番用です。Node を直接起動する場合は、起動コマンドか `NODE_OPTIONS` に `--conditions=development` を指定します。`NODE_ENV` だけを設定しても Node のエクスポート条件は変わりません。

- **InferDI を外部依存として残す場合**、デプロイ先のローダーが起動時にランタイムを選びます。この例では TypeScript が CommonJS のパッケージ参照を出力に残します。Node の既定条件で実行し、例のディレクトリから解決先を確認します。起動コマンドと `NODE_OPTIONS` のどちらにも `development` 条件を指定しません。
- **InferDI をバンドルに含める場合**、バンドラーがインポートを解決するときにランタイムを選びます。本番ビルドの解決条件から `development` を外します。明示的に選ぶには、ビルド時のエイリアスなどで、アプリケーションのコンテナのインポートを `@inferdi/inferdi/production` に向けます。バンドラーの依存関係レポートで、本番用エントリーが含まれ、開発用エントリーが含まれていないことを確認します。起動時の Node のフラグが影響するのは、外部に残したインポートだけです。

```bash
node -p "require.resolve('@inferdi/inferdi')"
node dist/main.js
```

この CommonJS の例では解決先が `dist/production.cjs` で終わり、有効なグラフは本番用でも同じ二行を出力します。実際にデプロイする成果物でも、同じようにスモークテストを実行します。

ランタイムを明示するには `@inferdi/inferdi/development` または `@inferdi/inferdi/production` を使います。JSR のルートは本番用を選びます。どちらのサブパスも利用でき、たとえば Deno では `jsr:@inferdi/inferdi/development` と書けます。両方のレジストリで、テストの差し替えには `/testing` を使います。[インストール](./installation)
