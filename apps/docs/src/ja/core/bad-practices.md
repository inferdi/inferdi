# バッドプラクティス

登録や `.use()` の呼び出しごとに、返されたコンテナーを使います。古い参照は同じ実行時オブジェクトを指しますが、グラフの型は以前のままです。`@inferdi/inferdi/development` でグラフの組み立てと破棄を実行すると、コンテナーが観測できる違反を検出できます。

<h6 id="stale-builder-references" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

## 古い参照を再利用する

登録は実行時オブジェクトを更新し、具体化されたグラフ型で同じオブジェクトを返します。ここでは `base` の型が空のグラフのままなので、重複登録もコンパイルを通ります。開発用ランタイムは登録を変更する前に `KEY_COLLISION` を投げます。

```ts
import { Container } from '@inferdi/inferdi/development'

const base = new Container()
const app = base.registerValue('port', 8080)
base.registerValue('port', 8081) // [!code error]
```

## コンパイラが許可する理由

TypeScript はメソッドを呼び出した参照のグラフ型でキーの重複を確認します。`app` の型には `port` があるため、こちらから同じ登録をすると型エラーになります。可変オブジェクトが更新されても、TypeScript は別の参照のグラフ型を更新できません。本番用ランタイムは有効なグラフを前提とし、重複登録の結果は未規定です。

## 最新の戻り値を使う

```ts twoslash
import { Container } from '@inferdi/inferdi'

const app = new Container()
  .registerValue('port', 8080)
  .registerFactory('serverUrl', (c) => `http://localhost:${c.get('port')}`, ['port'])

app.get('serverUrl')
```

各登録と `.use()` の戻り値を使います。モジュールでは渡された `ModuleContainer` を通じて登録し、最後の登録の戻り値を返してください。すべての分岐で同じ出力キーを追加します。[モジュール](./modules)を参照してください。

祖先に空いているキーを後から追加すると、既存の子スコープにも実行時に見えます。子スコープの型は作成時のグラフを表したままで、`.has()` は登録の有無を真偽値で返すだけです。新しいキーへ型付きでアクセスするコードでは、具体化された親の参照から新しいスコープを作成してください。

## `register*` を置き換え API として使わない

組み立て時に実装を選び、同じ分岐では各キーを一度だけ登録します。開発用ランタイムは主キー、遅延コンパニオン、供給済みのスコープ入力の重複を検出します。開いた子孫スコープのキーと衝突する祖先の後続登録も対象です。

テストフィクスチャでは `@inferdi/inferdi/testing` から `Container` を読み込み、グラフを解決する前に `.override()` を適用します。元のサービス型に適合する値を使い、該当する場合は遅延ラッパーの型も合わせます。ローカルな `registerValue()` の値はすでにキャッシュされているので、フィクスチャの構築時に別の値を渡してください。[テストとオーバーライド](./testing)を参照してください。

## Promise 値を非同期登録として扱う

`registerFactory()` で登録したファクトリーが返す Promise は同期サービスの値です。依存するコンストラクターは Promise 自体を受け取ります。InferDI が初期化を待ち、その結果を必要とするサービスに渡すには、依存を明示して `registerAsyncFactory()` を使い、`getAsync()` で解決してください。[非同期依存](./async-dependencies)を参照してください。

## ビジネスロジックでの Service Locator

ドメインサービスへコンテナーを渡すと本当の依存関係が隠れ、キー不足の失敗が呼び出し箇所まで遅れます。サービス自体を渡してください。

```ts
class UserController {
  constructor(
    private readonly container: AppContainer // [!code --]
    private readonly users: UserRepo // [!code ++]
  ) {}

  show(id: string) {
    return this.container.get('users').find(id) // [!code --]
    return this.users.find(id) // [!code ++]
  }
}
```

コンストラクターやファクトリーの依存はタプルで宣言します。組み立てにリゾルバー付きのファクトリーが必要なら、コールバックに渡されるリゾルバーを使います。外側から捕捉したコンテナーを使うと、別のリクエストスコープからサービスを取得したり、依存関係がグラフ型に現れなかったりします。

## グローバルなリクエストスコープ

変更可能なグローバルスコープは、並行する別のリクエストへ値を漏らす可能性があります。リクエスト境界の中で作成して閉じてください。

```ts
let currentScope = root.createScope({ request }) // [!code warning]

async function handle(request: Request) {
  const scope = root.createScope({ request }) // [!code focus]
  try {
    const handler = await scope.getAsync('handler')
    return await handler.run()
  } finally {
    await scope.dispose()
  }
}
```

ハンドラーの終了後もストリームやバックグラウンド処理がスコープのサービスを使う場合は、その処理が終わるまでスコープを開いたままにします。アプリケーションが破棄を引き受ける場合は、[アダプターのライフサイクル](../adapters/)に従ってください。

## 具体的なコンテナー型を失う

`Container` という注釈は蓄積したグラフ状態を消します。builder の戻り値を推論させ、そこから alias を作ります。

```ts
const buildContainer = (): Container => new Container() // [!code --]
const buildContainer = () => new Container() // [!code ++]
  .registerClass('users', UserRepo, [])

type AppContainer = ReturnType<typeof buildContainer>
```

実際にコンテナーを組み立てる関数やスコープを作る関数に `ReturnType` を使います。名前付きモジュールには `satisfies Module<Requirements, Provides>` を使うと、公開インターフェースを確認しつつ、テストでのオーバーライドに必要な推論型を保持できます。[モジュール](./modules)を参照してください。

## 所有権を失う

対応する cleanup なしでスコープを作ると、所有する scoped インスタンスが解放されません。作成と同じライフサイクル境界で cleanup します。

```ts
async function handle(request: Request) {
  const scope = root.createScope({ request }) // [!code --]
  await using scope = root.createScope({ request }) // [!code ++]
  const handler = await scope.getAsync('handler')
  return await handler.run()
}
```

所有するサービスの初期化や破棄が非同期になり得る場合は、`await using` または `try/finally` と `await scope.dispose()` を使います。作業が終わってから、スコープを開いたコードが破棄を開始します。ファクトリーや破棄メソッドが自分の所有元の破棄を待つと、デッドロックすることがあります。

シャットダウン時は、祖先より先に各子スコープを個別に閉じます。親を閉じた後も、子は自身のリソースを破棄する責任を持ちます。閉じた分岐からの新しい解決は、子のキャッシュにあるサービスでも契約違反です。ファクトリーやクラスが生成した破棄可能なリソースを所有できるキャッシュは一つです。値、オーバーライド、スコープ入力、transient の結果は呼び出し元が所有します。[スコープと破棄](./scopes)を参照してください。
