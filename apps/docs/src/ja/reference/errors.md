# エラー

表は開発ランタイムの診断メッセージの例です。`InferDI [KEY_COLLISION]` のようなコードで始まり、操作、サービスキー、解決経路が含まれる場合があります。本番でも、キーが見つからない場合など、実行に必要なエラーは発生します。DI 契約違反の診断には開発ランタイムでアプリのグラフを実行してください。

| トリガー | メッセージの形 |
| --- | --- |
| 存在しないキーに対する `.get(k)` | `Key "k" not found` |
| 破棄されたコンテナでの解決 | `Container is disposed (key: "k")` |
| 破棄された祖先コンテナでの解決 | `Ancestor container is disposed (key: "k")` |
| 破棄後の `createScope()` | `Cannot create scope from a disposed container` |
| 破棄後の登録 | `Cannot register on a disposed container (key: "k")` |
| 重複キーを登録した | `Key "k" is already registered or supplied as a scope input` |
| 登録キーと遅延参照用のキーが同じ | `Registration key and lazy key both use "k"` |
| 継承したサービスの解決時に子の登録とキーが衝突した | `Inherited resolution conflicts with local key "k"` |
| 継承したサービスの解決時にスコープ入力とキーが衝突した | `Inherited resolution conflicts with scope input "k"` |
| ルートから scoped キーを解決 | `Scoped "k" cannot be resolved from the root container. Use createScope().` |
| シングルトンのライフタイム違反 | `Singleton "x" cannot depend on scoped "y"...` |
| 同期的な循環 | `Circular dependency detected: a -> b -> a...` |
| 非同期リソースに対する同期破棄 | `Sync [Symbol.dispose] called on a resource whose .dispose() returned a Promise...` |
| キャッシュ済み async 初期化に対する同期破棄 | `Sync [Symbol.dispose] called on a container that cached a Promise from an async factory...` |
| 遅延したオーバーライド | `Cannot override "k" because it has already been resolved...` |
| 破棄されたコンテナでのオーバーライド | `Cannot override on a disposed container (key: "k")` |

同期破棄では、キャッシュ済みのネイティブ Promise と、呼び出し済みの破棄メソッドが返したネイティブ Promise の拒否を可能な範囲で監視します。カスタム thenable は開始しません。

非同期破棄では、失敗した依存とその依存先が同じ `Error` オブジェクトで reject する場合があります。InferDI はそのオブジェクトを一度だけ報告します。異なるオブジェクトは、メッセージが同じでも別々の `AggregateError` cause として残ります。

## 非同期ファクトリーの循環

開発ランタイムは事前解決中の同期循環を検出し、Promise の採用を観測できる場合は待機の循環も報告できます。任意の非同期処理を経由する間接的な待機は、初期化が完了しなくても観測できないことがあります。共通の初期化を前段の依存へ切り出して循環を解消します。

## アダプターのクリーンアップエラー

レスポンスが生成された後のアダプターのクリーンアップエラーが、クライアントに表面化することは決してありません。これらは `onDisposeError` またはアダプターのフォールバックのシンクにルーティングされます。

セットアップの失敗は異なります。元のセットアップエラーが表面化し、セットアップのクリーンアップ中に発生したクリーンアップの失敗は、表面化されるエラーに集約されることなくシンクにルーティングされます。

開発用ランタイムは同じツリー内の同期的な循環とライフタイム違反を検査します。キャッシュ済みの短命なサービスも対象です。宣言的な async サービスは `getAsync()` で解決してください。

依存タプルを持つファクトリーのリゾルバーは、自身の登録に従って読み取りを検査します。`await` の後も同様です。別途キャプチャーしたコンテナーからの読み取りも DI 操作として検査されます。どの非同期初期化から呼ばれたかを特定できない場合があります。
