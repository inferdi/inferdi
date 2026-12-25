# React アダプター

`@inferdi/react` は React からコンテナーを使うための API です。`@inferdi/react/scopes` は React にスコープの所有を任せるための API です。

## インストール

```bash
pnpm add @inferdi/inferdi @inferdi/react react@^19.2.0
```

React 19 系の `19.2.0` 以降が必要です。アダプターは `react-dom` を import しないため、renderer はアプリケーションが選択します。 クラシック SSR には Node.js 16 以降、TypeScript には 5.2 以降が必要です。 管理スコープのプロバイダーは React 19.2 から利用できる `useEffectEvent` を使用します。

JSR からインストールする場合、[JSR は peer dependencies をサポートしていない](https://github.com/jsr-io/jsr/issues/880)ため、React は通常の依存関係になります。バージョンを変更すると React が重複して残り、`Invalid hook call` が発生することがあります。pnpm 10 では、ルートの `package.json` の `pnpm.overrides` にアプリケーションで使用する React のバージョン（`react-dom` と同じバージョン）を指定してください。

```json
{
  "pnpm": {
    "overrides": {
      "react": "19.2.8"
    }
  }
}
```

設定を変更したら `pnpm install` を実行してください。

## 正確なコンテナー型を binding する

Binding はモジュールスコープで宣言します。各呼び出しは、InferDI graph の正確な type-state ひとつに対応する React context を所有します。

<<< ../../../snippets/react.tsx#binding

Scope inputs が不足している root の binding は、準備済みの子 scope を受け取れません。Inputs を渡す関数の正確な return type から別の binding を作成してください。

## 外部 providers

`Provider` は呼び出し側が所有するコンテナーを公開し、dispose しません。アプリケーション root、サーバーで作る request scope、テスト fixture に使います。

<<< ../../../snippets/react.tsx#external

`container` の置換は通常の React context セマンティクスに従います。ネストした provider では最も近いコンテナーが選ばれます。Unmount または stream 完了後の disposal は bootstrap や request コードが担当します。

## Service hooks と Suspense

`useService` は準備済みの同期 singleton と scoped key を受け取ります。`useAsyncService` と `useAsyncServices` は準備済みの宣言的 async key または sync/async 混合 key を受け取り、安定してキャッシュされた Promise を React `use` に渡します。

<<< ../../../snippets/react.tsx#async

Tuple hook は最初に suspend する前に全サービスを開始します。Reject されたサービスは最も近い Error Boundary に届きます。Transient key は、render の再試行で React が所有できないインスタンスを作り得るため拒否されます。イベントまたは Effect で resolve してください。

## サーバーレンダリング

完全な classic SSR では、HTTP handler が正確で準備済みの request scope を所有します。

<<< ../../../snippets/react.tsx#ssr

HTTP 統合は stream の完了または切断後に render を中止して scope を dispose する必要があります。コンテナーは HTML に serialize されません。React Server Components と Next.js 専用 lifecycle helpers はこのパッケージの対象外です。

準備の成功後にだけスコープを公開したい場合は、アプリケーションコードで作成と初期化を済ませてください。準備済みスコープを通常の `Provider` に渡し、使用後にアプリケーション側で解放します。

## 管理される子 scope

クライアントのサブツリーがスコープを所有する場合は、`inferdiReactScope` をインポートして同期ファクトリを渡します。`ScopeProvider` はコミット後の Effect でスコープを作り、置き換え時やアンマウント時に `scope.dispose()` を呼びます。

<<< ../../../snippets/react.tsx#managed

Managed scope の disposal は無効化できません。処理をコンポーネントより長く存続させる場合は、React の外で scope を作って所有し、`Provider` に渡します。

## Identity と teardown

親コンテナーオブジェクトと `scopeKey` が managed generation を定義します。`input` は generation が実際に始まるときに読むデータ snapshot です。`input` だけを変更しても scope は再作成も更新もされません。

`scopeKey` が変わると、同じ Provider は古いスコープの解放中に fallback を表示します。React の `key` は Provider を再マウントし、別のキューを使います。

管理される子孫スコープは祖先より先に解放されます。古くなった世代はキューからスキップされ、実際に開始する世代は最新のコミット済み `input` を読み取ります。

## Strict Mode と Activity

アダプターは render、lazy state initialization、モジュール評価中に scope を作りません。Strict Mode の Effect replay は別々の generation を作り、最初の disposal 完了後に次を作成します。

React `Activity` で非表示にすると Effects が切断され、React がコンポーネント state を保持していても managed generation は終了します。再表示時には新しい generation を作ります。Scope を非表示中も維持する場合は、外部 `Provider` をその境界の外に置いてください。

Managed Effects はサーバーでは動きません。`ScopeProvider` はサーバーと最初の hydration render で fallback のみを出力し、client commit 後に scope を作ります。

バインディングの浅いコピーは同じ `useContainer` 関数と解放順序を維持します。管理対象の子スコープは親より先に解放を完了します。外部の `Provider` では呼び出し側が管理します。

## エラー

ファクトリのエラーは最も近い Error Boundary に届きます。解放エラーは同期の `onDisposeError` または `console.error` で扱います。非同期レポートはハンドラー内で `void reportCleanupError(error)` を呼び出します。
