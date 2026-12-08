# 型安全性

InferDI は宣言された依存グラフをコンテナーの型に保持します。登録するたびに、キー、サービス型、ライフタイム、同期・非同期状態、スコープ入力の要件が追加されます。以降の呼び出しは、蓄積されたグラフの型状態に対して検査されます。

## コンストラクターのシグネチャ

`registerClass` は、依存キーとコンストラクター引数を位置と構造的代入可能性の両方で照合します。

```ts twoslash
import { Container } from '@inferdi/inferdi'

class Logger {
  info(message: string) {}
}

class Database {
  findUser(id: string) {
    return { id }
  }
}

class UserRepo {
  constructor(
    private readonly logger: Logger,
    private readonly database: Database
  ) {}
}

const container = new Container()
  .registerClass('logger', Logger, [])
  .registerClass('database', Database, [])
  .registerClass('users', UserRepo, ['logger', 'database'])

const users = container.get('users')
//    ^?
```

2 つの依存は公開構造が異なるため、順序を入れ替えると実際にエラーになります。

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

class Logger {
  info(message: string) {}
}

class Database {
  findUser(id: string) {
    return { id }
  }
}

class UserRepo {
  constructor(logger: Logger, database: Database) {}
}

new Container()
  .registerClass('logger', Logger, [])
  .registerClass('database', Database, [])
  .registerClass('users', UserRepo, ['database', 'logger']) // [!code error]
```

TypeScript は構造的型付けを採用しています。空のクラス同士や公開メンバーが同じクラス同士は代入可能なので、意味上の順序までは判別できません。契約ごとに異なる構造を持たせてください。同じ構造の値を区別する必要がある場合は、[Symbol キー](./symbol-keys#same-value-shape)で説明するブランド型を使います。

## キーの一意性

チェーン上の各登録は、グラフ型が広がったコンテナーを返します。登録済みキーを再登録するとエラーになります。

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

new Container()
  .registerValue('dsn', 'postgres://localhost/app')
  .registerValue('dsn', 'sqlite://memory') // [!code error]
```

テストで意図的にサービスを差し替える場合は `.override()` を使います。登録のたびに返されたコンテナーを使ってください。古い参照には後続ノードのグラフ状態がありません。[バッドプラクティス](./bad-practices#stale-builder-references)に具体例があります。

衝突チェックでは、確定したキーと過去の呼び出しで登録された可能性のあるキーを調べます。`'dsn' | 'replica'` 型で登録すると、どちらの名前も以後の登録に使えません。型付きの解決と依存関係の宣言には確定したキーだけを使います。`string`、`symbol`、テンプレートリテラルのパターンにも同じルールが適用されます。

TypeScript は接頭辞が異なるテンプレートリテラルのパターンでも重なり得ると判断することがあります。そのため、`` `plugin:${string}` `` 型のキーを登録すると、後続の `` `other:${string}` `` 型のキーが拒否される場合があります。

開発用ランタイムは、既存の登録や供給済みのスコープ入力との衝突を拒否します。祖先が後から登録して起きる衝突も対象です。本番用ランタイムは有効なグラフを前提とします。

## 動的キー

実行時に取得したキーは、解決する前に宣言済みグラフのキーと比較してください。

```ts twoslash
import { Container } from '@inferdi/inferdi'

const container = new Container()
  .registerValue('answer', 42)
  .registerAsyncFactory('name', async () => 'InferDI', [])

declare const key: string | symbol

if (key === 'answer' || key === 'name') {
  await container.getAsync(key)
}
```

`.has()` は実行時の登録を調べて真偽値を返します。チェックありの子スコープは、自身の静的グラフに含まれない親の追加登録も `.has()` で確認できます。

## 型に含まれるライフタイム

各エントリーはライフタイムを記録します。シングルトンはスコープドまたはトランジェントな依存を保持できません。

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

class RequestContext {
  readonly requestId = 'req-1'
}

class UserService {
  constructor(readonly request: RequestContext) {}
}

new Container()
  .registerClass('request', RequestContext, [], 'scoped')
  .registerClass('users', UserService, ['request'], 'singleton') // [!code error]
```

開発用ランタイムは同じツリー内の同期的な循環とライフタイム違反を検査します。キャッシュ済みの短命なサービスも対象です。宣言的な async サービスは `getAsync()` で解決してください。

## 準備状態と async 状態

スコープ入力と宣言的な非同期依存は、キーの準備状態と `.get()` / `.getAsync()` の選択にも反映されます。

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

type RequestContext = { requestId: string }

class Database {
  query() {}
}

class Handler {
  constructor(request: RequestContext, database: Database) {}
}

const root = new Container()
  .declareScopeInputs<{ request: RequestContext }>()
  .registerAsyncFactory('database', async () => new Database(), [])
  .registerClass('handler', Handler, ['request', 'database'], 'scoped')

root.getAsync('handler') // [!code error]

const scope = root.createScope({ request: { requestId: 'req-1' } })
scope.get('handler') // [!code error]

const handler = await scope.getAsync('handler')
//    ^?
```

ルートには `request` がありません。スコープ内の `handler` は準備済みでも、`database` に依存するため非同期のままです。続けて[スコープ入力](./scope-inputs)と[非同期依存関係](./async-dependencies)を読んでください。
