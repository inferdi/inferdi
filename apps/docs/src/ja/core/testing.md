# テストとオーバーライド

## サービスを直接テストする

ビジネスサービスは普通の値を受け取るため、単体テストにコンテナーは不要です。

```ts
type Logger = { info(message: string): void }
type Database = { findUser(id: string): { id: string } | undefined }

class UserRepo {
  constructor(readonly logger: Logger, readonly db: Database) {}

  find(id: string) {
    this.logger.info(`find ${id}`)
    return this.db.findUser(id)
  }
}

const messages: string[] = []
const repo = new UserRepo(
  { info: (message) => messages.push(message) },
  { findUser: (id) => ({ id }) }
)

expect(repo.find('42')).toEqual({ id: '42' })
expect(messages).toEqual(['find 42'])
```

アプリケーションの依存グラフ自体を検証するときは、統合テストでコンテナーを使います。

## 組み立てたグラフをテストする

テストで既存の登録をモックに置き換える必要がある場合は、`.override()` を使用します。

```ts
import { Container } from '@inferdi/inferdi/testing'

function buildContainer() {
  return new Container()
    .registerClass('logger', ConsoleLogger, [])
    .registerClass('db', PgDb, [])
    .registerClass('users', UserRepo, ['logger', 'db'])
}

const c = buildContainer()
  .override('logger', mockLogger)
  .override('db', mockDb)
```

置き換えの値は、候補となるすべてのキーについて、登録済みのサービス型に代入できる必要があります。サービスごとに異なる値が必要な場合は、`.override()` を呼ぶ前にキーの型を絞り込んでください。

```ts
const app = new Container()
  .registerFactory('port', (): number => 80)
  .registerFactory('host', (): string => 'localhost')

function replace(key: 'port' | 'host') {
  if (key === 'port') return app.override(key, 8080)
  return app.override(key, 'test')
}
```

## 型付き Provider

`Container.Providers<C>` は構築済みコンテナーの型を Provider 関数の集合へ変換します。テストヘルパーは本番グラフを解決せずにモックを作成できます。

```ts
type TestProviders = Container.Providers<ReturnType<typeof buildContainer>>

const providers: TestProviders = {
  logger: () => mockLogger,
  db: () => mockDb,
  users: () => mockUsers
}
```

管理対象の遅延 companion を含め、登録済みサービスの具体的な型が保持されます。`declareScopeInputs()` だけで宣言したキーは `createScope(inputs)` から渡すため、この map には含まれません。これらの Provider は自動登録されず、所有権もテスト側に残ります。

## オーバーライドのタイミング

依存関係グラフを解決する前にオーバーライドを適用してください:

```ts
const logger = c.get('logger')
c.override('logger', mockLogger) // LATE_OVERRIDE
```

開発ランタイムは初期化中やキャッシュ済みのサービスの上書きを拒否します。キャッシュ済みの利用側が依存を読み取った場合、依存自体が transient でも拒否されることがあります。上書きを止める記録が残らない読み取りもあります。別の依存が必要なテストには新しいグラフまたはスコープを作成してください。

## 所有権

オーバーライドの値は外部によって所有されます。`registerValue` と同様に、オーバーライドはコンテナの破棄キューに追加されません。クリーンアップはテストフィクスチャが所有します。

## スコープの局所性

オーバーライドは、呼び出されたコンテナのみを変更します:

```ts
const scope = root.createScope().override('db', mockDb)
```

ルートおよび兄弟スコープは変更されません。親レベルのオーバーライドは、通常の親ルックアップを通じて参照できます。

## ランタイムの選択

グラフの検証例とビルドの確認手順は、[開発用と本番用のランタイム](../guide/runtime-selection)を参照してください。

アプリケーションが内部で `new Container()` を呼ぶ場合、`NODE_OPTIONS=--conditions=development` を付けて Vitest を起動します。型を絞って置き換える前に、作成されたオブジェクトのコンストラクターを確認してください。

```ts
import { Container, type ModuleContainer, type Spec } from '@inferdi/inferdi'
import { Container as Testing } from '@inferdi/inferdi/testing'

type Config = { port: Spec<number> }
type Address = { address: Spec<string> }

const services = (c: ModuleContainer<Config>) =>
  c.registerFactory('address', (r) => `:${r.get('port')}`)

const fixture = new Testing()
  .registerFactory('port', () => 80)
  .use(services)
  .override('port', 81)
fixture.get('address') // ':81'

function buildApp() {
  return new Container().registerFactory('port', () => 80).use(services)
}

const app = buildApp()
if (app.constructor !== Testing) throw new Error('Run with --conditions=development')
const appFixture = app as Testing<Config & Address>
appFixture.override('port', 82)
appFixture.get('address') // ':82'
```
