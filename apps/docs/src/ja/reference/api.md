---
description: "TypeScript 向け InferDI のコア API リファレンスです。サービスの登録と解決、スコープの作成、モジュールの合成、リソースの破棄に使うメソッドを確認できます。"
---

# API サマリー

このページでは、公開されているコア API をまとめています。正確なジェネリック定義については、パッケージの README と TypeScript の型宣言を参照してください。

## Container

```ts
import {
  Container,
  type DependenciesMap,
  type Lazy,
  type AsyncLazy,
  type LazySpec,
  type AsyncLazySpec,
  type AsyncSpec,
  type Module,
  type Lifetime,
  type ScopeInputMap,
  type Spec,
  type SpecMap,
  type WithRequirements,
  type WithScope,
  type ModuleContainer
} from '@inferdi/inferdi'
```

```ts
class Container<T extends DependenciesMap = Record<never, never>> {
  constructor()

  declareScopeInputs<Inputs>()
  registerClass(key, Ctor, deps, lifetime?, lazyKey?)
  registerFactory(key, factory, lifetime?)
  registerFactory(key, factory, lifetime, lazyKey)
  registerFactory(key, factory, deps, lifetime?)
  registerFactory(key, factory, deps, lifetime, lazyKey)
  registerAsyncFactory(key, factory, deps, lifetime?, lazyKey?)
  registerValue(key, value)
  use(fn)

  createScope(inputs?)
  get(syncReadyKey)
  getAsync(readyKey): Promise
  has(key: string | symbol): boolean

  get disposed(): boolean
  dispose(): Promise<void>
  [Symbol.dispose](): void
  [Symbol.asyncDispose](): Promise<void>
}
```

`new Container()` は空のグラフから始まります。登録メソッドでグラフを構築し、構築済みのコンテナの型には `Container<Graph>` を使います。

## ランタイムの選択 {#container-options}

npm では、ローダーが `development` 条件を有効にすると `@inferdi/inferdi` は開発用ランタイムを選びます。それ以外では本番用を選びます。ルートの型宣言はどちらでもアプリケーション API を公開します。JSR のルートは本番用です。

`@inferdi/inferdi/production` と `@inferdi/inferdi/development` でランタイムを明示できます。同じモジュール形式では、`@inferdi/inferdi/testing` と `/development` は同じコンストラクターを提供し、`.override()` を使えます。

## 登録メソッド

| メソッド                                       | callback の入力                  | グラフ内の型                           | 解決方法                 |
|--------------------------------------------|-------------------------------|----------------------------------|----------------------|
| `registerClass`                            | `deps` に対応するコンストラクター引数        | `Spec` または伝播した `AsyncSpec`       | `get` または `getAsync` |
| `registerFactory(key, factory, ...)`       | ライフタイムで絞り込まれた読み取り専用リゾルバー                | ファクトリーの結果の `Spec`               | `get`                |
| `registerFactory(key, factory, deps, ...)` | `deps` だけを持つ resolver         | 入力要件付き `Spec`                    | `get`                |
| `registerAsyncFactory`                     | 位置引数。宣言的 async 依存関係は await 済み | `AsyncSpec<Awaited<ReturnType>>` | `getAsync`           |
| `registerValue`                            | なし                            | 外部所有の singleton `Spec`           | `get`                |

結果の型推論に使うオーバーロードと、サービス型を明示した場合の検証については、[ファクトリー](../core/factories)を参照してください。

`registerClass`、`registerFactory`、`registerAsyncFactory` は `singleton`、`scoped`、`transient` のライフタイムを受け付けます。`registerFactory` でコンパニオンを作る場合は、`'singleton'` を含めライフタイムを明示します。`registerValue` は常にシングルトンで、外部が所有します。

`registerClass` または `registerFactory` に `lazyKey` を渡すと、管理対象の `LazySpec` が追加されます。依存関係から async 状態が伝播したクラスでは、代わりに `AsyncLazySpec` が追加されます。Promise を返す `registerFactory` は同期の `Spec<Promise<T>>` のままで、コンパニオンも `Lazy<Promise<T>>` のままです。グラフに最終サービス型を保持させる場合は `registerAsyncFactory` を使います。

`registerClass`、`registerFactory`、`registerAsyncFactory` は `Lifetime | undefined` を受け付けます。`undefined` の場合は既定の singleton になります。型チェックでは、コンストラクターの公開オーバーロードを末尾から最大 8 個調べます。それより前のシグネチャを使う場合は、そのシグネチャで型付けした変数を経由してコンストラクターを渡してください。

`registerAsyncFactory` は同じライフタイムと省略可能な第 5 引数 `lazyKey` を受け付けます。主登録は最終型を `AsyncSpec` に保持し、コンパニオン型は `AsyncLazySpec<Awaited<ReturnType>, L>` です。依存するクラスはターゲットキーの async 状態を継承しますが、ラッパーの利用側は同期のままです。ターゲットは `getAsync()`、ラッパーは `get()` で解決します。

`registerAsyncFactory` と、依存関係タプルが非同期キーを選ぶ可能性のある `registerClass` では readonly タプルが必要です。InferDI は登録時に依存キーの順序を記録します。インラインリテラルは readonly として推論され、同期専用の `registerClass` は変更可能なタプルも受け付けます。

依存キー付き `registerFactory` と `registerAsyncFactory` は引数順が同じですが、callback 契約は異なります。前者は `deps` に制限された resolver を受け取り、後者は依存値を位置引数として受け取ります。

```ts
registerFactory(key, resolverFactory, deps, lifetime, lazyKey)
registerAsyncFactory(key, valueFactory, deps, lifetime, lazyKey)
```

開発ランタイムは初期化中やキャッシュ済みのサービスの上書きを拒否します。キャッシュ済みの利用側が依存を読み取った場合、依存自体が transient でも拒否されることがあります。上書きを止める記録が残らない読み取りもあります。別の依存が必要なテストには新しいグラフまたはスコープを作成してください。

置換値は、選んだキーのすべての登録候補に割り当てられる必要があります。単一の `Spec<number | string>` はどちらの型も受け付けます。分岐ごとに `Spec<number>` と `Spec<string>` を登録する場合は、具体的なグラフを組み立てる分岐で置換値を選びます。

ユニオン型、広い `string` や `symbol`、または `` `plugin:${string}` `` のようなパターンをキーに渡しても、一度の呼び出しで登録されるのは実際のキー一つです。グラフは衝突チェックのため候補をすべて予約します。型付きの解決、依存関係の宣言、上書き、サービスマップの補助型には確定したキーを使います。主キーと lazy キーは別々に判定します。名前付きモジュールは `Module<Requirements, Provides, PossibleKeys>` で出力候補を宣言できます。

## スコープ入力と解決

`declareScopeInputs<Inputs>()` は型にだけ存在する scoped エントリーを追加します。`createScope(inputs)` は不足している値の一部を提供し、必須プロパティに応じた準備済みキー集合を持つコンテナを返します。入力値はアプリケーションが所有します。

| API | 受け付けるキー |
| --- | --- |
| `get()` | `AsyncSpec` ではない準備済みキー |
| `getAsync()` | 準備済みの同期キーと宣言的 async キー |
| `has()` | 任意の string または symbol。登録の存在だけを証明 |

子スコープの静的なグラフにキーがなくても、`.has()` では祖先の後からの登録を確認できます。

登録時に依存キーとその順序が確定します。後からコンストラクターや非同期ファクトリの元の依存配列を変更しても、解決には影響しません。

`has()` はキーの準備状態や同期性を証明しません。宣言された scope input は型にしか存在せず登録ではないため、`createScope(inputs)` で値を渡した後も `has()` はそれらに `false` を返します。型状態の絞り込みは[スコープ入力](../core/scope-inputs)、Promise の動作は[非同期依存関係](../core/async-dependencies)を参照してください。

## 名前空間の型

```ts
namespace Container {
  type Scope<Graph>
  type KeyReservation<K>
  type ReadyKeys<C>
  type SyncReadyKeys<C>
  type Resolve<C>
  type ResolveUnwrapped<C>
  type UnwrappedValue<C, K>
  type Providers<C>
}
```

| 型 | 用途 |
| --- | --- |
| `Container.ReadyKeys<C>` | 必要なスコープ入力が提供済みのキーを抽出します。汎用リゾルバーはそのキーを `getAsync` に渡せます。 |
| `Container.SyncReadyKeys<C>` | 汎用リゾルバーが `get` に渡せる、準備済みの非同期ではないキーを抽出します。 |
| `Container.Resolve<C>` | 構築済みのコンテナからフラットな `{ key: Value }` マップを抽出します。 |
| `Container.ResolveUnwrapped<C>` | `Resolve` と同様ですが、管理対象の `LazySpec` と `AsyncLazySpec` を distributive に展開します。通常のラッパーサービスは変更しません。 |
| `Container.UnwrappedValue<C, K>` | アンラップされた 1 つのサービス型を参照します。 |
| `Container.Providers<C>` | テスト用にプロバイダーのサンクのマップを作成します。宣言された scope input は除外されます。 |

v6 のジェネリック resolver は受け付けるキー集合を保持する必要があります。`get()` には `Container.SyncReadyKeys<C>`、`getAsync()` には `Container.ReadyKeys<C>` を使い、制約なしの `keyof T` は使いません。

## 公開型

```ts
type Lazy<T> = { readonly get: () => T }
type AsyncLazy<T> = { readonly get: () => Promise<T> }
type Lifetime = 'singleton' | 'scoped' | 'transient'
type DependenciesMap = Record<
  string | symbol,
  Spec<unknown, Lifetime> | AsyncSpec<unknown, Lifetime>
>

interface Spec<V, L extends Lifetime = 'singleton'> {
  readonly type: V
  readonly lifetime: L
  readonly async: false
}

interface AsyncSpec<V, L extends Lifetime = 'singleton'> {
  readonly type: V
  readonly lifetime: L
  readonly async: true
}

interface LazySpec<V, TargetLifetime extends Lifetime>
  extends Spec<Lazy<V>, 'transient'> {
  readonly lazyOf: TargetLifetime
}

interface AsyncLazySpec<V, TargetLifetime extends Lifetime>
  extends Spec<AsyncLazy<V>, 'transient'> {
  readonly lazyOf: TargetLifetime
}

type SpecMap<M, L extends Lifetime = 'singleton'> = {
  [P in keyof M]: Spec<M[P], L>
}
```

名前付きモジュールの契約とテストでの上書きについては、[モジュール](../core/modules)を参照してください。

開発ランタイムは、参照可能な登録や供給済みのスコープ入力との衝突を診断します。祖先への後からの登録も対象です。

`LazySpec` と `AsyncLazySpec` は private な type-only discriminant を持ちます。
明示的な `Container` / `Module` shape では、この named interface を使ってください。
discriminant に runtime field はなく、export もされません。

`Spec`、`AsyncSpec`、`LazySpec`、`AsyncLazySpec` は型レベルのグラフエントリーを表します。これらのフィールドが解決済みサービス値に追加されることはありません。

`ScopeInputMap<M>` は必須かつ有限な string/symbol プロパティを scoped input エントリーへ変換します。optional キー、数値キー、広い index signature、キー集合が異なる union は拒否します。`WithRequirements<S, K>` はグラフエントリーに必要な input keys を付加し、名前付きモジュールの出力で利用できます。正確な conditional type 定義は公開 TypeScript declarations を参照してください。

## アダプター API の形

### HTTP アダプター

Fastify、Hono、Koa、Express、および両方の Elysia アダプターは以下をエクスポートします。

- `inferdiFastify` のような統合関数
- `skipInferdiDispose`
- `MaybePromise`
- 構造的な `InferdiScope`、`InferdiRoot`、`InferdiScopeOf` ヘルパー
- フレームワーク固有のオプションおよびコンテキストのヘルパー型

どちらの Elysia アダプターも `inferdiElysia` をエクスポートします。Elysia `^1.4.20` 用の [Elysia 1 アダプター（`@inferdi/elysia`）](../adapters/elysia)は `context.di` にコンテナーを公開します。`^2.0.0-rc.7` 用の [Elysia 2 アダプター（`@inferdi/elysia2`）](../adapters/elysia2)は `context.di.scope` に公開し、そのプロパティ用に `InferdiElysiaBinding` 型をエクスポートします。

### React アダプター

- `@inferdi/react` — `inferdiReact`, `InferdiReactBinding`, `InferdiStableSyncKey`, `InferdiStableAsyncKey`。`inferdiReact` が返すバインディングには `Provider`、`useContainer`、`useService`、`useAsyncService`、`useAsyncServices` があります。
- `@inferdi/react/scopes` — `inferdiReactScope`, `InferdiReactScopeBinding<Scope, Input>`, `InferdiReactScopeOptions<Parent, Scope, Input>`。子バインディングには `ScopeProvider` もあります。

正確な名前とライフサイクルの詳細は、各アダプターのページを参照してください。
