# 最終レポート

PR #562（Closes #338）: チームの解散（チームタブの「危険ゾーン」と確認モーダル、Callable `dissolveTeam`）を削除する。

変更ファイル（6 件、+30 / -197）

- `src/app/(protected)/team/page.tsx`: 危険ゾーン・解散確認モーダル・関連 state とハンドラを削除
- `src/lib/repositories/teams.ts`: `dissolveTeam` 呼び出しを削除
- `functions/src/teams/dissolveTeam.ts`: 削除
- `functions/src/index.ts`: `dissolveTeam` の export を削除
- `tests/e2e/team/team-tab.spec.ts`: 新規 e2e（チームタブに解散の入口が出ないこと）
- `playwright.config.ts`: 新規 e2e を emulator プロジェクトに追加

## 二次レビュー結果まとめ

- 最終セットの結論: セット 1（scope=full）で一次合格・二次 pass。受入条件 AC-1〜AC-6 すべてにテストケースがある。AC-1 は新規 e2e で自動化し、develop では解散の入口があることも確かめたので、e2e は回帰を検出できる。AC-2〜AC-5 は検索・functions のビルド・検証コマンドで確認。Emulator + シードで PR と develop の両方の画面を動かし、コンソールのエラー・4xx/5xx がないことも確認した。二次は一次の記述（削除範囲、呼び出し元が残っていないこと、正本の同期、CI 全件 pass、スクリーンショット）を実物と突き合わせ、すべて一致と判定した
- 二次が不適切と判定した一次の指摘: なし（一次の指摘 0 件）
- 別 Issue に切り出した指摘: なし。関連する範囲外の課題は既存の扱いで足りると二次が判定した
  - teams の直接削除を許す Firestore ルール: #515 で扱い中
  - 未使用になったアイコン `group_remove`: 変更仕様で対象外と決めている
  - 過去の解散で `teamIds` に残った削除済みチーム: 仕様 PR #525 で人の判断待ち（下の「人が確認すべき点」）

| セット | 範囲 | 一次判定 | 二次判定 | 主な指摘・判断 |
| ------ | ---- | -------- | -------- | -------------- |
| 1 | full | 合格 | pass | 要修正 0 件。削除漏れ・未使用の残りなし。CI 全件 pass |

## 画面の変更

メンバーでログインし、チーム画面の「チーム」タブを開く。

| 画面・操作 | 変更前 | 変更後 |
| ---------- | ------ | ------ |
| チームタブ | ![変更前](team-tab-before-develop.png) | ![変更後](team-tab-after.png) |
| 「チームを解散する」を押す | ![解散確認モーダル](dissolve-modal-before-develop.png) | 入口がないため表示されない |

## lint / E2E 定義の変更

| 変更 | 内容 | 理由（finding Issue など） |
| ---- | ---- | -------------------------- |
| `tests/e2e/team/team-tab.spec.ts` 追加 | メンバーでチームタブを開き、「チームから退出」があり、「危険ゾーン」「チームを解散する」が 0 件であることを確認する。データは読むだけ | AC-1 の自動化（finding Issue 由来ではない） |
| `playwright.config.ts` | 上の spec を emulator プロジェクトの `testMatch` に 1 行追加 | ログイン後の画面のため emulator プロジェクトに置く規約 |

- 違反したときのエラーメッセージ例: develop（入口あり）では `toHaveCount(0)` が「危険ゾーン」見出しで失敗する（一次が develop に入口があることを確認済み）
- 既存コードの違反件数と修正件数: lint ルールの変更はないため該当なし
- CI への影響: emulator プロジェクトに spec が 1 件増えるだけ。必須チェックの構成は変わらない。CI の E2E emulator は pass

## 人が確認すべき点

1. マージ後の Functions 再デプロイ（AC-6）: Functions をデプロイすると、Firebase CLI が `dissolveTeam` の削除を確認してくるので承認する。承認しなかった場合は Firebase CLI の関数削除コマンドで `dissolveTeam`（リージョン asia-northeast1）を消す。完了後、関数一覧に `dissolveTeam` が無いことを確認する
2. 過去の解散で、ユーザーの `teamIds` に削除済みチームが残っているユーザーがいるかの確認: 仕様 PR #525 で「ユーザーへの質問」として残っている。いる場合の修復方針は人が決める（この PR では扱わない）
