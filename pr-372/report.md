# 最終レポート

PR #372（#265 の PR A: 新タスク構造のデータの土台）。UI は含まない（PR B・C で作る）。対象 SHA: 9e02a08。

## 何が変わったか

- 新タスク構造 `taskItems`（親子のタスク）と `taskItemEvents`（変更の記録）の型・Zod・リポジトリ・操作層（作成・編集・日時・状態・付け替え・削除・進め方から生成）
- 日時の計算（終日・時刻あり、片方だけの補完、子がはみ出したときの祖先の拡張）。最後の日はカレンダーと同じ `getEventLastDay` の規則で計算する
- `firestore.rules` / `firestore.indexes.json`（書き込みはメンバーのみ、記録は追記だけ）
- 進め方の工程に `durationDays` / `defaultCategoryId`（どちらも任意項目）を追加（編集画面の入力欄は PR B）
- Functions: Kick・退出・アカウント削除で、その人が担当の `taskItems` の担当者も空にする（`removeTeamMember` / `leaveTeam` / `leaveSpecificTeam` / `deleteAccount`）
- 正本の同期: `task/model.md`、`team/model.md`・`team/requirements.md`、`production/model.md`
- 前回レポート（1d8dfac）以降の変更は docs だけ。develop への追従のあと、ユーザーの文言訂正（`production/README.md`・`production/requirements.md` の PD-003・PD-004・PD-013 など）と、`production/model.md` の `StepDef` 2 項目の型を実装に合わせる修正。コードは 1d8dfac の時点と同じ

## 二次レビュー結果まとめ

- 最終セットの結論: 一次は前回指摘（StepDef の型・PD-013 の主語）の解消を実装・Zod・変更仕様と突き合わせ、PR 全体の負債基準・正本との整合・受入条件ごとのテストケースを確認した。`pnpm verify`（630 tests）成功、Emulator での rules 検査 OK。二次は SHA・差分範囲・型の一致・`getAssignedTaskRefs` の呼び出し元 4 つを確かめ、すべて事実どおりと判定した
- 二次が不適切と判定した一次の指摘: なし。一次の要確認 1 で変更仕様の分担の段落を「594 行」としていたが実際は 347 行（内容は正しく、判定に影響なし）
- 別 Issue に切り出した指摘: #373（未設定の表記の統一）

| セット | 範囲 | 一次判定 | 二次判定 | 主な指摘・判断 |
| ------ | ---- | -------- | -------- | -------------- |
| 1（c141423） | full | 要修正 1 | pass（HEAD が進んだため PR 未投稿） | 時刻ありの子の最後の日がカレンダーと別規則。操作層で入力を Zod 検証しない。正本の更新先 PR が不明 |
| 最終（1d8dfac） | full | 合格 | pass | 上記の解消を確認。R1 仕様確認要、R2 PR B への申し送り |
| 最終（0f92b8d、文言訂正後） | full | 要修正 1 | なし（修正へ） | `production/model.md` の `StepDef` 2 項目の型が実装・変更仕様と食い違い。未設定の表記の統一は #373 に起票 |
| 最終（9e02a08） | full | 合格 | pass | 型の食い違いと PD-013 の主語を解消。PD-005 の更新は PR B（要確認） |

## 受入条件

- PR A で満たしたもの（ユニットテストか Emulator で確認）: AC-1〜AC-19・AC-25・AC-26・AC-47・AC-51〜AC-54 のデータと操作の部分、AC-18・AC-20（工程 0 件・締切なし）・AC-48・AC-49 の生成と入力検証、AC-24 の Functions（Kick・アカウント削除・退出で `assigneeId` が null）、AC-28〜AC-33（rules）
- PR B 以降に残したもの: 画面の表示・確認ダイアログ・入力欄のエラー表示（AC-1〜AC-26 の画面部分、AC-27、AC-34〜AC-46・AC-50）、AC-21（進め方編集画面）、AC-22・AC-23（カテゴリ・状態の削除の拡張）、AC-24 の実機確認

## CI

- Lint & TypeScript・Unit Tests・E2E smoke: pass
- E2E emulator: 確認時点で pending（実行待ち）。マージ前に結果を確かめる

## 反映時の作業

- Firestore の rules と索引を本番にデプロイする（Emulator は索引の有無を検査しないため、索引が足りるかはデプロイ後に確かめる）
- Functions 4 つを再デプロイする（`removeTeamMember` / `leaveTeam` / `leaveSpecificTeam` / `deleteAccount`）
- 画面は PR B まで無いので、反映の順は問わない

## 人が確認すべき点

- R1（ユーザー判断）: Kick・退出・アカウント削除で `taskItems` の担当者を空にするとき、変更の記録（担当者の変更）を残すか。実装は既存の `tasks` と同じく記録を残さない。変更仕様「処理の流れ」9 には記録の扱いが書かれていない（7・8 のカテゴリ・状態の削除は「変更の記録は残さない」と明記）。今の動きでよければ、9 に「変更の記録は残さない」を 1 文足すか決めてほしい（PR B での追記でもよい）

## PR B への申し送り

- 操作層の `confirm` を必ず渡す。省略すると、祖先を広げる確認なしで保存する
- PD-005（`production/requirements.md:9`、進め方編集で扱う項目）に所要日数・既定カテゴリを足す。変更仕様 46 行は `production/requirements.md` の更新を挙げるが、347 行の分担では PR A・PR B のどちらにも入っていない。AC-21 と合わせて PR B で更新する
- 「1枚紙」の表記を統一する。今回 PD-003・PD-013・`production/README.md` では言い換えたが、PD-004・PD-040、`production/flows.md`、`team/requirements.md`（TE-017-2）・`team/flows.md`、`基本設計書.md`、`画面遷移.md` に残っている。共通用語の更新と合わせて PR B で行う

## 関連 Issue

- #265（本体）
- #373 未設定の表記の統一
