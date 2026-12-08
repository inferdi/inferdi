---
description: "InferDI の本番ランタイムと開発ランタイムを 13 種類の DI 操作で比較します。生データ、測定方法、再現手順を確認できます。"
---

<script setup>
import BenchmarkResults from '../../../.vitepress/theme/BenchmarkResults.vue'

const labels = ["キャッシュ済み singleton", "transient の解決", "深いグラフ (10 階層)", "幅広のグラフ (依存 4 個)", "幅広のグラフ (依存 10 個)", "登録", "初回の解決", "スコープの作成", "scoped の初回解決", "キャッシュ済み scoped", "同期破棄", "非同期破棄", "遅延解決"]
</script>

# パフォーマンス

## 記録された結果

2026 年 12 月 7 日の計測では、キャッシュ済み singleton の読み取りの中央値は **本番で 4.033 ns/op**、**開発で 27.912 ns/op** でした。InferDI 7.0.0 のビルド済み ESM エントリーを使用しています。開発ランタイムはキャッシュの読み取りも診断します。本番ランタイムはローカルキャッシュに値があれば、1 回の `Map.get()` で返します。

## ベンチマークスイート

時計測の前に、singleton と scoped の同一性、transient の新規生成、遅延解決、破棄プロトコルをテストします。毎ラウンド、8 個の測定対象をそれぞれ新しい Node プロセスで実行します。8 ラウンドの均衡ラテン方格で、実行順と直前の測定対象を入れ替えます。Tinybench 2.9.0 は各シナリオを 50 ms ウォームアップし、100 ms 計測します。各ラウンドのバッチ時間の中央値をバッチサイズで割り、表にその中央値と中央絶対偏差 (MAD) を示します。

環境は Node.js 24.22.2、pnpm 10.34.5、Intel Core i5-10400F、x64 WSL2 (Linux 6.18.58.1) です。コミット `574ea6c38e0d53e50b648a8a9671f1f509f20dfc` にローカル変更がある状態で実行しました。JSON に環境情報と全測定値が含まれます。

比較対象は InversifyJS 8.2.3、Awilix 13.0.5 (PROXY と CLASSIC)、TSyringe 4.10.0、TypeDI 0.10.0、Typed Inject 5.0.0 です。登録は未解決のグラフ一つ分 (InferDI では 29 件のクラス登録) を計測します。TypeDI はインポート時にデコレーターを評価するため対象外です。初回の解決では構成済みグラフから singleton を四つ生成します。transient と幅広のグラフは生成済み singleton に依存し、深いグラフは transient を十個生成します。遅延解決ではキャッシュ済みの利用側と対象を既存のラッパーでつなぎます。

InversifyJS と Typed Inject は、計測対象の子スコープ作成時に scoped サービスを登録します。初回の scoped 解決では、作成済みのスコープと初期化済みのルートロガーを使用します。再取得はキャッシュにヒットします。破棄の計測では I/O のないリソースを一つ持つスコープを閉じます。同期 API と非同期 API には別々の行があります。N/A は、その条件で測定対象外の操作を示します。

<BenchmarkResults
  locale="ja"
  :labels="labels"
  scenario="シナリオ"
  caption="中央値 ± MAD (ns/op) と、行の最小中央値に対する比"
  chart="中央値 (ns/op)。小さいほど高速です。"
  download-label="生データ"
/>

この計測では 13 シナリオすべてで本番の中央値が最小でした。開発ランタイムが他のコンテナーより遅い行もあります。10 階層のグラフでは InversifyJS が 364.82 ns/op、InferDI は本番で 262.15、開発で 1,441.9 です。キャッシュ済み scoped の取得では Typed Inject は 7.883 ns/op で、本番の 6.324 ns/op に近い結果でした。小さな差はスケジューリングや JIT、GC で変動します。MAD はラウンド間のばらつきです。

長時間稼働するプロセスでは初回の登録後に singleton の再取得が多くなる場合があります。リクエストには、スコープ作成、scoped の初回解決、破棄が含まれます。用途に合う行を参照し、フレームワーク、サービスコード、I/O を含めてアプリケーションを計測してください。このスイートは総合スコアを算出しません。

## ランタイムの選択 {#fast-true}

npm のルートは、ローダーが `development` 条件を有効にした場合に開発を選び、既定では本番を選びます。JSR のルートは本番です。開発で構成、動的な分岐、破棄を試し、同じコードを本番ランタイムでデプロイします。[開発用と本番用のランタイム](./runtime-selection)を参照してください。

## ホットパスの細かな詳細

### transient サービスの生成

同期クラスの依存タプルが解決順を指定します。本番では依存が 7 個以下ならコンストラクターを直接呼び、より長いシグネチャでは `Reflect.construct` を使います。所有者がインスタンスのキャッシュと破棄を担当します。初期化をキャッシュすると、並行する呼び出しが同一のネイティブ Promise を受け取れます。

### 本番バンドルのサイズ {#キーの表現}

現在の本番 ESM エントリーは **minify 後 9,021 B、gzip 後 3,210 B** です。サイズは別に測定しました。esbuild 0.28.1 で Node 16 を対象とし、tree shaking と minify を有効にして、ソースマップとライセンスコメントを含めずにバンドルします。Node zlib で gzip レベル 9 に圧縮します。これはアプリケーションでバンドルする前のコアのサイズです。

## ローカルで再現する

生データを取得し、レポーターを実行すると表を再現できます。公開ベンチマークは、lockfile を固定した独立のワークスペースで新しいデータを取得します。記録された実行にはローカル変更がありました。時間はソースの状態やマシンに応じて変わります。 [ベンチマークの測定方法](https://github.com/inferdi/inferdi/blob/main/benchmarks/README.md#measurement-method)

```bash
corepack pnpm run benchmarks:report -- results/public-2026-12-07T12-40-34-447Z.json
corepack pnpm run benchmarks:public
corepack pnpm run test:bundle-size
```
