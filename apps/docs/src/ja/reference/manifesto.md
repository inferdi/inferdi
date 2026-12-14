---
description: "InferDI の設計原則を紹介します。TypeScript が依存グラフを検証する仕組みと、コンテナーがスコープやサービスのライフサイクルを管理する方法を説明します。"
---

# InferDI マニフェスト

<!-- Preserve fragments from the previous manifesto. -->
<h6 id="inferdi-コアアーキテクチャ宣言" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_1-哲学と約束" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="ミッション" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="価値提案" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-妥協できない柱" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

**依存グラフは型に表れる。**

InferDI は TypeScript でアプリケーションの依存関係を検証し、インスタンスのライフサイクルを管理します。結線はコードから読み取れ、実行時にもグラフを組み立てられます。

## 1. 型でグラフを検証する

<h6 id="_2-1-エンドツーエンドの型安全性" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="型システム" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

API は、キー、サービス型、依存関係、ライフタイム、非同期初期化、スコープの準備状態をコンテナーの型に記録します。TypeScript で規則を確実に表せる場合、依存の不足、登録の衝突、引数の不一致、ライフタイム違反を原因となる操作で報告します。

型推論の使いやすさとエディターの応答性も重視します。コンパイラーが確認できない事実は、型にも確定事項として表しません。

## 2. 組み立てを明示する

<h6 id="_2-2-ゼロデコレーター、ゼロ-reflect-metadata" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-3-1-async-モードは型状態である" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-3-2-スコープの準備状態は型状態である" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-3-3-モジュールは要件契約である" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

通常の TypeScript のコンストラクター、ファクトリー、キー、依存タプルで組み立てます。モジュールは要件と出力を示し、スコープの入力は呼び出し側から渡します。実行時に一つのキーを選ぶ登録では、型で確定できるキーだけを利用できます。

宣言的な非同期初期化はグラフの一部です。`get()` は同期のままで、`getAsync()` は同期サービスと宣言的な非同期サービスを扱います。遅延依存にもライフタイムと準備状態の規則が適用されます。

## 3. 一つの契約と二つのランタイム

開発ランタイムは観測可能な DI 違反をなるべく早い時点で診断します。キャッシュの読み取りも検査します。本番ランタイムは、検証済みグラフを実行するための解決とリソース管理の仕組みを備えます。

有効なグラフでのインスタンス、Promise、初期化順、リソースの所有権は同じです。組み立て、動的な分岐、破棄処理を開発で確認し、同じ組み立てコードを本番ランタイムで実行します。

## 4. アーキテクチャと性能

<h6 id="_2-4-解決のホットパスは小さく保つ" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-5-ゼロランタイム依存" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="ホットパスとランタイム形状" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="依存とビルド" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

本番のローカルキャッシュヒットには `Map.get()` 一回で足ります。キャッシュ済みの初期化は同じ Promise を返します。コアの実行時依存はありません。CPU、メモリー、割り当て、起動時間、バンドルサイズ、コンパイラーの応答性を測定し、動作の正確さと予測可能性を保ちます。

## 5. ライフタイムが所有者を決める

<h6 id="_2-3-ライフタイムは型である" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_2-6-破棄は所有権を強制する" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="ライフサイクルと破棄" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

singleton は scoped や transient に直接依存できません。キャッシュされたクラスとファクトリーの結果はキャッシュの所有者に属します。渡された値、テストの上書き、transient は呼び出し側が所有します。破棄可能なリソースには一つのキャッシュ所有者が必要です。

破棄の範囲は一つのコンテナーです。非同期破棄は所有する初期化を待ちます。同期破棄は同期リソースに使います。アプリケーションがライフサイクル境界を決め、コンテナーが委ねられたリソースを解放します。

## 6. DI 契約の範囲

<h6 id="_3-pr-フィルター" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_4-厳格な管理チェックリスト" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="脱出口と動的利用" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_5-意識的なトレードオフ" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>
<h6 id="_6-非目標" aria-hidden="true" style="height:0;margin:0;padding:0;overflow:hidden"></h6>

サービスの意味やドメインデータの検証はアプリケーションの責任です。TypeScript が検証するのは型の構造です。`any`、安全でない型アサーション、自作のグラフ型は呼び出し側が管理します。開発ランタイムは観測できた DI 違反を診断します。

間接的な Promise の待機、任意の非同期処理、所有権移転の一部は観測できないことがあります。診断は実際に確認できる操作に基づきます。フレームワークとの連携と専用ツールはコアの外にあります。
