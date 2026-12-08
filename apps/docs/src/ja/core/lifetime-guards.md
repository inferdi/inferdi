# ライフタイム

InferDI には 3 つのライフタイムがあります:

| 種類          | 生成タイミング       | キャッシュ先   | コンテナによる破棄 |
|-------------|---------------|----------|-----------|
| `singleton` | 所有コンテナごとに 1 回 | 所有コンテナ   | あり        |
| `scoped`    | 子スコープごとに 1 回  | 子スコープ    | あり        |
| `transient` | 解決のたびに        | キャッシュしない | なし        |

`scoped` サービスは `createScope()` が返す子スコープから解決します。ルートから読むと開発ランタイムは `SCOPE_REQUIRED` を報告します。子孫スコープが開いている間も、親や中間のスコープは空いているキーを登録できます。

## ライフタイムのルール

シングルトンは `scoped` または `transient` なサービスに直接依存することはできません。シングルトンは 1 回だけ生成され、すべてのリクエストで共有されます。そのため、スコープドな値 — 現在のリクエストのコンテキスト、ユーザー、トランザクション — をキャプチャしてしまうと、その 1 つのリクエストの状態が他のすべてのリクエストへ静かに漏れ出します。InferDI は、このようなケースをコードレビューに委ねるのではなく、型システム上で表現不可能にします。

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

宣言したスコープ入力は scoped 依存として扱われます。request、認証コンテキスト、tenant、job payload を読む利用者は `scoped` または `transient` で登録してください。singleton 利用者はコンパイル時に拒否されます。詳しくは[スコープ入力](./scope-inputs)を参照してください。

<!-- Preserve deep links from before the container-option sections moved -->
<h6 id="既定の実行時チェック" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="fast-true" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
