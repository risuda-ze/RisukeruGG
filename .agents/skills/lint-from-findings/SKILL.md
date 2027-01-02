---
name: lint-from-findings
description: review-finding Issue のうち2回以上発生した指摘を、ESLint ルールや E2E テストなど CI で落ちる機械検査に変換する
---

# lint-from-findings

## 対象の選定

`gh issue list --label review-finding --state open --json number,title,comments` で、コメント（発生）が1件以上ある＝2回以上出た Issue を選ぶ。

## 変換方法

1. 既存ルールの有効化: typescript-eslint / eslint-config-next / eslint 本体に該当ルールがあれば `eslint.config.mjs` で有効にする
2. `no-restricted-syntax` / `no-restricted-imports` / `no-restricted-properties`: AST セレクタで書けるもの。`message` に「なぜ駄目か」と「代わりに何を書くか」を必ず書く。テストは `tests/unit/eslint-rules/` に置き、`new ESLint` で `eslint.config.mjs` を読み込んで `lintText` で確かめる（例: `uiParts.test.ts`）
3. ローカルルール: 上で書けないものだけ `eslint-rules/<rule>.mjs` に実装し、flat config にインラインのプラグインとして登録する。`meta.messages` に理由と代替を書き、`tests/unit/eslint-rules/` に RuleTester のテストを置く
4. E2E: UI の振る舞い（例: 失敗時にエラー表示が出る）は `tests/e2e/` の spec にする。未認証で確かめられるものは smoke プロジェクト、ログイン後の画面は emulator プロジェクトに置く（どちらも CI で実行される）。`expect` の第2引数に理由付きメッセージを書く

2・3 のテストには、「違反にしない」除外条件ごとに、除外条件に似ているが違反の例を 1 件以上入れる。

## 手順

1. 変換したルールを有効にした状態で `pnpm lint` を実行し、既存の違反件数を出す
2. 既存違反は同じ PR で直す（件数が多ければ違反修正の PR を先に出す）。ルールの除外リストや抑制コメントでの回避はしない
3. ルール・`no-restricted-syntax` などの項目を追加・削除・変更したら、同じ PR で `docs/lint規約一覧.md` の表を更新する（弾くもの・理由・由来の Issue 番号）。テストが検出するのはルール名と `no-restricted-syntax`・`no-restricted-imports` の項目数の違いだけなので、表の中身と、項目を 1 つ足して 1 つ消した場合は自分で確かめる
4. PR 本文に `Closes #<finding Issue>` を書く。わざと違反を入れたときのエラーメッセージ例も貼る
