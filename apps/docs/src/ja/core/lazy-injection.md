# 遅延注入

`Lazy<T>` と `AsyncLazy<T>` は `.get()` まで解決を遅延します。同期ターゲットは `T`、宣言的 async ターゲットは `Promise<T>` を返します。依存キーが両方のモードを選び得るクラスは `Lazy<T> | AsyncLazy<T>` を受け取ります。

```ts
import { Container, type Lazy } from '@inferdi/inferdi'

class Clock {
  now() {
    return Date.now()
  }
}

class Audit {
  constructor(private readonly clock: Lazy<Clock>) {}

  record(event: string) {
    console.log(event, this.clock.get().now())
  }
}

const c = new Container()
  .registerClass('clock', Clock, [], 'singleton', 'clockLazy')
  .registerClass('audit', Audit, ['clockLazy'], 'singleton')
```

`registerClass`、`registerFactory`、または `registerAsyncFactory` に `lazyKey` を渡すと、値が `{ get: () => target }` であるコンパニオン登録が生成されます。

```ts
const c = new Container()
  .registerFactory('clock', () => new Clock(), 'singleton', 'clockLazy')
```

`registerAsyncFactory` では第 5 引数にコンパニオンキーを渡します。

```ts
import { type AsyncLazy } from '@inferdi/inferdi'

const c = new Container()
  .registerAsyncFactory('db', connectDatabase, [], undefined, 'dbLazy')

const dbLazy: AsyncLazy<Database> = c.get('dbLazy')
const db = await dbLazy.get()
```

ラッパーの取得や注入ではファクトリーを開始しません。Singleton と scoped
の `.get()` は rejection を含むキャッシュ済み native Promise を返します。
Transient は呼び出しごとに開始され、caller が所有します。Promise-valued
`registerFactory` は `Lazy<Promise<T>>` を生成します。

## ライフタイムは保持される

Lazy コンパニオンはターゲットのライフタイムを保持します。シングルトンは singleton ターゲットの `Lazy` または `AsyncLazy` だけを注入できます。TypeScript は short-lived の可能性がある target-lifetime union と managed/unmanaged wrapper union も拒否します。

```ts
new Container()
  .registerClass('request', RequestContext, [], 'scoped', 'requestLazy')
  // Rejected: Lazy<scoped> is not safe for singleton consumers.
  .registerClass('app', AppService, ['requestLazy'], 'singleton')
```

スコープドおよびトランジェントな利用者は、グローバルにキャッシュされないため、任意のライフタイムに対する lazy コンパニオンを使用できます。

## キャプチャしたスコープとリソース破棄

遅延ラッパーは別のスコープを開いた後も、解決元のスコープを使います。そのスコープと祖先が開いている間に呼び出してください。開発ランタイムは閉じた分岐を診断し、`AsyncLazy.get()` は拒否された Promise を返します。

## 循環依存

開発ランタイムは事前解決中の同期循環を検出します。遅延依存で読み取りを先送りしても、サービスが自身の初期化を待てば循環が生じます。観測可能な Promise の待機循環は報告されます。間接的な待機が保留のままになる可能性はあります。[エラー](../reference/errors)を参照してください。
