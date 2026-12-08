# スコープとリソース破棄

スコープは作業単位ごとに scoped サービス用のキャッシュを持ちます。祖先の登録と供給済みの入力を引き継ぎます。各スコープは自身のキャッシュのリソースを所有し、自分のライフサイクル境界で破棄します。

```ts
const root = new Container()
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('db', Db, [])
  .registerClass('handler', RequestHandler, ['request', 'db'], 'scoped')

async function handle(request: Request) {
  await using scope = root.createScope({ request })
  return await scope.get('handler').run()
}
```

`db` はルートの singleton です。request は外部のスコープ入力としてアプリケーションが所有し、`handler` はリクエストスコープが生成して破棄します。

`scoped` サービスは `createScope()` が返す子スコープから解決します。ルートから読むと開発ランタイムは `SCOPE_REQUIRED` を報告します。子孫スコープが開いている間も、親や中間のスコープは空いているキーを登録できます。

開発用ランタイムは、既存の登録や供給済みのスコープ入力との衝突を拒否します。祖先が後から登録して起きる衝突も対象です。本番用ランタイムは有効なグラフを前提とします。

## スコープ入力

Scope input は、スコープを開くときに存在する外部値を表します。対象には request、認証コンテキスト、tenant、job データなどがあります。先に宣言し、必要な部分を `createScope(inputs)` で渡します。

```ts
const root = new Container()
  .declareScopeInputs<{request: RequestContext}>()
  .registerClass('service', RequestService, ['request'], 'scoped')

await using scope = root.createScope({request})
scope.get('service')
```

コンテナー型は提供済み input を記録し、準備が整うまで依存サービスを隠します。名前付きプロファイル、nested refinement、依存キー付き factory、再利用型、入力検証の規則は[スコープ入力](./scope-inputs)を参照してください。

## 所有権

所有権は、コンストラクターを呼び出したコードだけでなく、登録方法によって決まります。

| 値 | 所有者とクリーンアップ |
| --- | --- |
| singleton の factory または class の結果 | 登録を所有するコンテナー |
| scoped の factory または class の結果 | 解決してキャッシュしたスコープ |
| transient の factory または class の結果 | 呼び出し元。InferDI は破棄のために保持しません |
| `registerValue` の値 | アプリケーション |
| `.override()` の値 | アプリケーションまたはテスト fixture |
| スコープ入力 | スコープを開いたコード |

スコープとすべての祖先が開いている間に解決してください。開発ランタイムはキャッシュの読み取りも含め、閉じた分岐を経由する読み取りを診断します。祖先を閉じても子孫や開始済みの初期化には波及しません。子スコープは自身の境界で、可能なら祖先より先に閉じます。

## ネイティブのリソース管理

Container は両方の破棄シンボルを実装しています:

```ts
using syncScope = root.createScope()
await using asyncScope = root.createScope()
```

所有するリソースのいずれかが非同期になりうる場合は、`await using` または `await container.dispose()` を使用してください。

同期破棄では `Symbol.dispose` と `.dispose()` を使用します。非同期専用メソッドには非同期破棄が必要です。

## 破棄のプロトコル

非同期破棄では、所有するインスタンスを生成と逆の順序で破棄し、次の順でメソッドを調べます。

1. `Symbol.asyncDispose`
2. `Symbol.dispose`
3. `.dispose()`

複数の破棄処理が失敗した場合、InferDI はそれらを `AggregateError` にまとめます。これにより、1 つの不正なクリーンアップが、後続のリソースのクローズを妨げることはありません。

非同期の破棄では、待機する前にキャッシュ済みの初期化すべてを監視します。初期化の結果が確定したら、最初に所有した順の逆順でリソースを破棄します。エイリアスがあっても同じリソースの破棄は一度だけです。

コンテナのライフサイクルが終わる時点で破棄してください。キャッシュ対象サービスの生成や破棄コールバックの同期部分からの `dispose()` 呼び出しは拒否されます。進行中の破棄 Promise を直接返す場合も同様です。開いているコンテナの同期生成中に `[Symbol.dispose]()` を呼ぶとエラーになります。非同期境界を越えた後で自分自身の破棄を待つと、デッドロックになることがあります。

非同期破棄はコンテナー単位で、繰り返し呼べます。処理中の呼び出しは同じ Promise を共有します。破棄可能なリソースのキャッシュ所有者は一つです。同じ所有者の別名は一度だけ、最初の生成順の逆順で破棄されます。
