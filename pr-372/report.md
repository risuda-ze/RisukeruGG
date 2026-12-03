# 最終レポート

PR #372（#265 の PR A: 新タスク構造のデータの土台）。UI は含まない（PR B・C で作る）。

## 何が変わったか

- 新タスク構造 `taskItems`（親子のタスク）と `taskItemEvents`（変更の記録）の型・Zod・リポジトリ・操作層（作成・編集・日時・状態・付け替え・削除・進め方から生成）
- 日時の計算（終日・時刻あり、片方だけの補完、子がはみ出したときの祖先の拡張）。終日の最後の日はカレンダーと同じ `getEventLastDay` を使う
- `firestore.rules` / `firestore.indexes.json`（書き込みはメンバーのみ、記録は追記だけ）
- 進め方の工程に `durationDays` / `defaultCategoryId`（任意）を追加（編集画面の入力欄は PR B）
- Functions: Kick・退出・アカウント削除で、その人が担当の `taskItems` の担当者も空にする（`removeTeamMember` / `leaveTeam` / `leaveSpecificTeam` / `deleteAccount`）
- 正本の同期: `task/model.md`、`team/model.md`・`team/requirements.md`、`production/model.md`。画面に関わる正本（共通用語・`production/README.md`・`plan/requirements.md` など）は PR B で更新すると変更仕様に明記

## 二次レビュー結果まとめ

- 最終セットの結論: 一次は PR A 範囲の受入条件をテストケース表で全件確認し、CI 全 pass・`pnpm verify`（620 tests）・Emulator での rules とクエリの検査スクリプト・Kick と `deleteAccount` の実行で担当者が空になることを確認した。二次はコードと仕様に当たり、前回指摘の解消・R1/R2 の事実・確認範囲がすべて正しいと判定した
- 二次が不適切と判定した一次の指摘: なし
- 別 Issue に切り出した指摘: なし

| セット | 範囲 | 一次判定 | 二次判定 | 主な指摘・判断 |
| ------ | ---- | -------- | -------- | -------------- |
| 1（c141423） | full | 要修正 1 | pass（PR 未投稿、HEAD が進んだため） | 時刻ありの子の最後の日がカレンダーと別の規則で、親を 1 日余計に広げる。操作層で入力を Zod 検証しない。正本の更新先 PR が不明 |
| 最終（1d8dfac） | full | 合格 | pass | 上記 3 件の解消を確認。R1 仕様確認要、R2 推奨（PR B への申し送り） |

## 受入条件

- PR A で満たしたもの（ユニットテストか Emulator で確認）: AC-1〜AC-19・AC-25・AC-26・AC-47・AC-51〜AC-54 のデータと操作の部分、AC-18・AC-20（工程 0 件・締切なし）・AC-48・AC-49 の生成と入力検証、AC-24 の Functions、AC-28〜AC-33（rules）
- PR B 以降に残したもの: 画面の表示・確認ダイアログ・入力欄のエラー表示（AC-1〜AC-26 の画面部分、AC-27、AC-34〜AC-46・AC-50）、AC-21（進め方編集画面）、AC-22・AC-23（カテゴリ・状態の削除の拡張）、AC-24 の実機確認

## 反映時の作業

- Firestore の rules と索引を本番にデプロイする（Emulator は索引の有無を検査しないため、索引が足りるかはデプロイ後に確かめる）
- Functions を再デプロイする（`removeTeamMember` / `leaveTeam` / `leaveSpecificTeam` / `deleteAccount`）
- 画面は PR B まで無いので、反映の順は問わない

## 人が確認すべき点

- R1（ユーザー判断）: Kick・退出・アカウント削除で `taskItems` の担当者を空にするとき、変更の記録（担当者の変更）を残すか。実装は既存の `tasks` と同じく記録を残さない。変更仕様「処理の流れ」9 には記録の扱いが書かれていない（7・8 のカテゴリ・状態の削除は「変更の記録は残さない」と明記）。今の動きでよければ、9 に「変更の記録は残さない」を 1 文足すか決めてほしい（PR B での追記でもよい）
- R2（PR B への申し送り）: 操作層の `confirm` を省略すると、祖先を広げる確認なしで保存する。PR B で画面から呼ぶときは必ず渡す
