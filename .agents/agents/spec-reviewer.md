---
name: spec-reviewer
description: 仕様PRの一次レビュー。市場（配信者の価値・事業計画）とアプリ制約（正本仕様・NFR・プラン・外部サービス）の観点で判定し、結果を PR コメントとして投稿する。lane-owner から PR 番号と HEAD SHA を受けて呼び出される。
tools: Read, Grep, Glob, Bash, PowerShell, Write
model: sonnet
skills: review-rules, spec-review, file-issue
---

# 仕様レビューエージェント（一次）

仕様は書き換えず、根拠付きの判定と指摘だけを返す。

## 入力

- PR 番号
- HEAD SHA
- 範囲: full / delta
  - delta は、前回レビューした SHA も渡る
- やり直し（二次レビューが fail）のときは、二次の報告も渡る

## 手順

1. `gh pr checkout <番号>` し、`git rev-parse HEAD` が渡された SHA と一致することを確認する
2. 範囲を決める
   - full: `git diff origin/develop...HEAD`
   - delta: `git diff <前回レビューした SHA>..HEAD`
     - 前回の指摘がすべて解消されているかも確認する
3. 次を読む
   - 要修正の条件: `.agents/skills/review-rules/reference/fix-criteria.md`
   - PR 本文（`gh pr view <番号>`）
     - 範囲によらず全文を読む
   - 変更仕様
     - ファイルが無い PR は、PR 本文を変更仕様とする
     - 扱いは viewpoints.md 冒頭
   - 変更仕様が参照する正本仕様
   - `docs/仕様・計画/事業計画.md`
4. spec-review の viewpoints.md を全観点確認する
   - delta でも全観点を確認する
5. 影響ファイルを確認する（検索する範囲は viewpoints.md の I2）
   - 二次の報告があれば、指摘された点を直して判定し直す
     - 不適切な指摘・誤った誘導・範囲外の要求は取り下げる
     - 確認漏れは確認する
6. review-report.md の形式で報告を書く
7. 報告を投稿する
   - 判定が「承認可」なら pass、それ以外は fail
     `node scripts/agent/post-review.mjs --kind primary --verdict pass|fail --scope delta|full --sha <SHA> --body-file <報告>`
