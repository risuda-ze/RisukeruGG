# RisukeruGG

こちらのプロジェクトでは配信者向けのタスク管理・スケジュール管理アプリ「RisukeruGG」を開発する。
技術スタック・プロジェクト構成などの詳細は、正本仕様 `docs/仕様・計画/基本設計書.md` と各カテゴリ配下の詳細ファイルを参照する。セットアップ・開発コマンドは `docs/開発手順書.md` を参照する。

## 開発フロー

1. Issue またはユーザー指示を orchestrator（最上位セッション。起動方法は `.agents/agents/orchestrator.md`）が受け、レーン担当（lane-owner）に割り振る。lane-owner が仕様変更の要否を判定し、PR ごとに 2〜4 をマージの手前まで進める
2. 仕様変更あり: spec-author が `docs/変更仕様/<変更名>.md` と、必要に応じて正本 `docs/仕様・計画/*`・共通用語を更新した仕様だけの PR を作る → レビューセット。
   - ソースコード（`src/` `functions/src/` など）の変更を伴わない仕様修正では、変更仕様ファイルを作らない。PR 本文に `.agents/skills/spec-authoring/reference/spec-template.md` の「PR 本文に書く項目」を書く。実装 PR は作らない
3. 実装:仕様書をレビューした PR で実装を行う。実装 → レビューセット → 最終レポート → 共通指摘の記録（4） → マージ。
   - エージェントがマージするのは、仕様 PR と、`bug` ラベル付き Issue を閉じる PR だけ。実行するのは orchestrator だけ。Bug 以外の実装 PR は、最終レポートを読んで人間がマージする
4. 最終レポート投稿の後（マージ前）、review-auditor が共通指摘を `review-finding` Issue に記録する。マージする人（エージェント／人間）によらず記録する。2回以上出た指摘は lint-from-findings で機械検査に変える
5. リリース: 開発者の「リリースの準備」の指示で、lane-owner がリリース準備 PR（`develop` 向け、レビューセットあり）を、orchestrator がリリース PR（`develop` → `main`、本文はパッチノート）を作る（`.agents/agents/orchestrator.md`「リリースの準備」）。どちらも人間がマージする

## レビューセット

一次レビューと二次レビューの2回を1セットとする。

### 一次レビュー

- 仕様 PR の場合は spec-reviewer が行う
- 実装 PR の場合は code-reviewer が行う
- 変更箇所をレビューし、指摘と判定を出す
- 指摘点をgithubのコメントに投稿する
- 以下が1つでもあれば「要修正」。要修正0件のとき合格とする
  - 受入条件の未達、回帰、仕様と実装の食い違い、正本仕様・共通用語の未同期
  - 例外の握りつぶし（通知・メール送信などの失敗を成功扱いにする）
  - 症状だけの修正（同じ関数の他の呼び出し元・同種の箇所を放置）
  - 仕様にないフォールバック・デフォルト値で失敗を隠す
  - テストの不安定性を固定 sleep・retry・`.skip` で隠す
  - 暫定実装（上限と移行条件が `ponytail:` コメントで明記されていないもの）、Issue 番号のない TODO/FIXME
  - 非推奨 API の新規使用、指示範囲外のリファクタの混入
  - 抑制コメント（`eslint-disable`・`@ts-ignore`・`@ts-expect-error`）の新規追加
  - 共通コンポーネントの再実装

### 二次レビュー

- review-auditorが行う
- 一次レビューの結果をレビューする。
- 以下の観点を重点的に確認する。
  - 不適切な指摘（根拠がない・事実と違う・基準外の好み）がないか
  - 間違った修正に誘導していないか
  - 範囲外の解決策を今回の PR に求めていないか
  - 判定に必要な確認（観点・受入条件・動作確認）が抜けていないか
- 二次レビューの結果が fail なら、二次の報告を付けて一次レビューをやり直す

### 最終セット

- 懸念がなくなったら、最後に PR 全体を対象にしたセットをもう一度行う
- 修正の積み重ねで全体の整合が崩れていないかを見る

### 最終レポート

- 最終セットの二次レビューが pass したら、review-auditor が final-report スキルで人間向けレポートを投稿する
- マージ前の hook は、現在の HEAD に対する一次・二次の最新判定がともに `scope=full` の pass であることと、最終レポートの投稿を確認する。リベースなどで SHA だけが変わり、変更内容が同じコミットへの判定とレポートは、現在の HEAD に対するものとして扱う（再レビュー不要）
- 解決策が今回の対象範囲外、または変更が大きくなりすぎる指摘は、この PR では求めず file-issue で別 Issue にする（一次が起票し、二次は漏れや過剰な要求がないかを確認する）

## Gitブランチ運用

- 機能開発は `develop` から `feature/` ブランチを切る
- push前に`develop`でリベースを行う
  - 例外: 手順が「マージで取り込む」と定める、push 済みの PR の更新（マージできずに再開されたとき、open のリリース準備 PR の更新）。リベースすると force push が要り、レビュー済みのコミットも変わるため、`origin/develop` をマージで取り込む

## コマンド

```bash
pnpm dev          # 開発サーバー起動 (localhost:3000)
pnpm build        # プロダクションビルド
pnpm verify       # push 前検証（lint + format:check + typecheck + functions build + unit test）。hook と CI が使う
pnpm typecheck    # TypeScript 型チェック (tsc --noEmit)
pnpm lint         # ESLint（リポジトリ全体。警告 1 件でも失敗）
pnpm lint:fix     # ESLint 自動修正
pnpm format       # Prettier フォーマット

pnpm test                   # Vitest ユニットテスト (run mode)
pnpm test:e2e:smoke         # Playwright E2E（未認証の画面）
pnpm test:e2e:emulator      # Playwright E2E（ログイン後の画面。Emulator 必須）
pnpm vitest run tests/unit/tasks/columnTransition.test.ts   # 単一ファイル

node scripts/agent/dev-up.mjs        # 自分でアプリを動かす前の環境確認・dev サーバー起動
node scripts/agent/file-issue.mjs    # 範囲外の課題・共通指摘の起票（file-issue スキル参照）
```

## ドキュメントについて

- アプリ要件は `docs/仕様・計画/基本設計書.md`
- 基本仕様は `docs/仕様・計画/*`
- 変更仕様・実装計画は `docs/変更仕様/*`
- 正本（`docs/仕様・計画/*` と `docs/共通用語/共通用語.md`）には、今の仕様だけを書く。次の 2 つは書かない。書く場所は変更仕様（`docs/変更仕様/*`）と Issue・PR
  - Issue 番号・PR 番号（`#123`、Issue・PR の URL）
  - 経緯（いつ・どの変更で決めたか、以前はどうだったか。例: 「2026-12 改定」「spec 003 で追加」「旧仕様では〜」「〜を反映済み」）

## 手順書の書き方

エージェント定義（`.agents/agents/*`）・スキル（`.agents/skills/*`）・この `AGENTS.md` を書く・変えるときに守る。

- 手順ごとに、実行主体・起動手段・結果の渡し先を書く
- 担当を増やす・入れ替えるときは、受け手の作業に要る入力を挙げ、渡すものの列挙と突き合わせる。前の手順の結果が、最後に使う担当まで届くかをたどる
- 前提（ツールの制約など）は、実際の挙動で確かめてから書く
- 原因を確かめていないものを断定で書かない。対処だけを書き、原因調査は Issue にする。原因を書くときは、該当コードの行か再現結果で確かめる
- hook・エージェント定義・スクリプトのどの版（本体フォルダ / 作業ディレクトリ）が動くかを書くときは、ファイルごとに参照先をコードで確かめ、両方について更新の要否を書く
- 共有スキル・スクリプトの引数や区分の意味を変えるときは、引数名・区分名で grep して呼び出し元を全件挙げ、新しい区分に振り分ける。振り分けないものは理由を PR に書く
- 手順を足す・移すときは、前後の番号付き手順と、その手順に言及する他の箇所の順序も合わせる
- 手順に操作を書くときは、同じ操作についての共通の規約（この `AGENTS.md` など）を検索する。規約と違うなら、例外であることと条件・理由を書く。例外を別の担当に実行させるときは、例外であることも指示に含める

## コーディング規約

- ソースコード内コメントは日本語、変数名・関数名・コンポーネント名・ファイル名は英語
- 配置: ページ `src/app/`、UI `src/components/`、状態 `src/stores/`（zustand）、副作用のないロジック `src/lib/`、共有 hooks `src/hooks/`、型 `src/types/`、サーバー処理 `functions/src/<機能>/`
- Firestore ドキュメントの型は `src/types/` の既存定義を再利用する。外部入力は zod で検証してから型付けする
- 日時は JST 基準（NFR-010）、演算は date-fns
- テスト: ユニットは `tests/unit/<機能>/<対象>.test.ts(x)`（Firebase 依存は `tests/unit/setup.ts` の方式でモック）、UI 変更は `tests/e2e/` の spec。未認証で確かめられる変更は smoke プロジェクト、ログイン後の画面の変更は emulator プロジェクトに置き、`playwright.config.ts` の該当プロジェクトの `testMatch` に足す。どちらのプロジェクトも CI で実行される

## PR規約

- レビュー結果は `node scripts/agent/post-review.mjs`
- 最終レポートは `node scripts/agent/publish-report.mjs` で PR コメントとして投稿する
- スクリーンショットなどレポート素材は `review-artifacts/pr-<番号>/`（git 管理外）に置く
- 関連するチケットをDevelopmentに入れること

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
