# schedule 正本を実モデルに合わせる 変更仕様

**作成日**: 2026-12-15
**状態**: 仕様確定（Issue #351、#391）。ドキュメントのみ。実装変更なし
**正本**: [docs/仕様・計画/schedule/](../仕様・計画/schedule/README.md)（SC-003、flows.md「スケジュール新規作成フロー」「スケジュール編集フロー」、model.md「今後詳細化する項目」）、[基本設計書](../仕様・計画/基本設計書.md)「データモデル（主要エンティティ）」の ScheduleEntry 行

## 変更名

schedule-canon-model

## 目的

schedule 正本に、ScheduleEntry に無い項目（配信プラットフォーム・参加者入力・`version`）と、取り下げた要件（動画投稿予定のタスク進捗保持）が残っている。実装者・レビュアーが正本を読んで誤った実装・指摘をしないよう、正本を現在のモデルと実装に合わせる。

## 現状（2026-12-15、develop の実コードで確認）

| 対象 | 状態 |
| --- | --- |
| `src/types/entities.ts` `ScheduleEntry` | `title`・`categoryId`・`startAt`・`endAt`・`description`・`participantIds`・`collabPartnerName`・`linkedTaskIds`・`allDay`（任意）と共通フィールド。プラットフォーム・`version` は無い |
| `src/components/calendar/ScheduleModal.tsx` | 入力欄はタイトル（必須）・カテゴリ（任意）・開始/終了日時・終日・説明。参加者の入力欄は無い。新規作成は `participantIds: []`（複製時は複製元の値） |
| 編集保存 | `updateSchedule(teamId, id, data, schedule.updatedAt)`。`src/lib/repositories/schedules.ts` がトランザクション内で保存先の `updatedAt` と比べ、違えば `CONFLICT` を投げる。モーダルは「保存に失敗しました。もう一度お試しください」を表示し、保存しない |
| 正本の食い違い | flows.md 新規作成フロー手順 2 に「プラットフォーム」「参加者」、編集フロー手順 5 に「`version` を用いて競合検知」、requirements.md SC-003 に「配信プラットフォーム（YouTube/Twitch/両方）」、基本設計書「データモデル（主要エンティティ）」の ScheduleEntry 行に `platform`・`version（楽観的ロック用）`（`collabPartnerName`・`linkedTaskIds`・`updatedAt` は無い） |
| 取り下げる要件（#391 の決定） | SC-004「動画投稿予定エントリは、紐付くタスクの進捗フィールドを持つ」、model.md「今後詳細化する項目」の「動画投稿予定におけるタスク進捗保持方法」 |

## 対象範囲

- 含む: 下記「仕様書変更箇所」の正本 4 ファイルの記述修正
- 含まない
  - ソースコード・テスト・rules の変更
  - model.md の上記 1 項目以外の表記（「関連する隣接モデル」の「動画投稿予定に紐付くタスク進捗の意味づけ」を含む。#391 の決定範囲外。要否は #455 で判断）
  - SC-003 のプラットフォーム以外の項目（説明・参加者を「必須」としている点。下記「ユーザーへの質問」）
  - `docs/仕様・計画/task/` の「動画投稿予定スケジュール」の記述
  - 複製新規作成フロー（SC-015〜SC-018。#341 で修正済み）

## 仕様書変更箇所

- 参照: `docs/仕様・計画/schedule/requirements.md` SC-003・SC-004、`flows.md`「スケジュール新規作成フロー」「スケジュール編集フロー」、`model.md`「今後詳細化する項目」
- 仕様変更の有無: あり（この PR で更新）
  - `docs/仕様・計画/schedule/requirements.md`
    - SC-003: 「配信プラットフォーム（YouTube/Twitch/両方）」を削除
    - SC-004: 削除。番号は振り直さず欠番にする（基本設計書「既存IDの再利用はしない」。schedule には既に SC-009・SC-019・C-6・F-2 の欠番がある）
  - `docs/仕様・計画/schedule/flows.md`
    - 新規作成フロー手順 2: 入力項目を「タイトル、カテゴリ（`categoryId`。任意）、開始日時、終了日時、終日、説明」にする（プラットフォーム・参加者を除く）
    - 編集フロー手順 5: 「`version` を用いて競合検知」を「`updatedAt` による楽観的ロック。一致すれば更新して再描画、不一致なら保存せずエラー表示」にする
  - `docs/仕様・計画/schedule/model.md`
    - 「今後詳細化する項目」から「動画投稿予定におけるタスク進捗保持方法」を削除
  - `docs/仕様・計画/基本設計書.md`
    - 「データモデル（主要エンティティ）」の ScheduleEntry 行: フィールド列挙をやめ、同じ表のほかの行と同じく「詳細は [schedule/model.md](./schedule/model.md) を参照。スケジュールの保持フィールドを管理」にする
- 共通用語: 変更なし（該当語なし）
- SC-004 の参照元: 正本・共通用語・トレーサビリティに無し（grep で確認。`tests/e2e/collabs/collab-ui-redesign.spec.ts` の `SC-004` は collab の旧仕様番号で別物）

## 設計

- データモデル: 変更なし
- アクセス制御: 変更なし
- インデックス: 変更なし
- 処理の流れ: 変更なし（正本の記述を既存の処理に合わせるだけ）
- 再利用: 変更なし
- 互換性: 変更なし

## 受入条件

| ID | 入力・操作 | 期待結果 |
| --- | --- | --- |
| AC-1 | `docs/仕様・計画/` を `プラットフォーム` で検索（英字の `platform` は platform カテゴリの記述に当たるので検索語にしない） | 0 件 |
| AC-2 | `docs/仕様・計画/` を `version（楽観的ロック` で検索 | 0 件 |
| AC-3 | `docs/仕様・計画/` と `docs/共通用語/` を `SC-004` で検索 | 0 件。requirements.md は SC-003 の次が SC-005 |
| AC-4 | flows.md 新規作成フロー手順 2 と `ScheduleModal.tsx` の入力欄を見比べる | 項目がタイトル・カテゴリ・開始日時・終了日時・終日・説明で一致する |
| AC-5 | flows.md 編集フロー手順 5 と `src/lib/repositories/schedules.ts` `updateSchedule` を見比べる | `updatedAt` 比較・不一致時は保存しない、が一致する |
| AC-6 | model.md「今後詳細化する項目」を見る | 「コラボ由来のスケジュール関連フィールド」の 1 項目だけ。それ以外の model.md の行は差分が無い |
| AC-7 | 正本 4 ファイルの差分を `#\d+`・「旧仕様」「改定」で検索 | 0 件（Issue 番号・経緯を書いていない） |
| AC-8 | 基本設計書「データモデル（主要エンティティ）」の ScheduleEntry 行を見る | 行が `schedule/model.md` へのリンクと「スケジュールの保持フィールドを管理」だけで、フィールド名を列挙していない |

## 影響ファイル（想定）

- `docs/仕様・計画/schedule/requirements.md`
- `docs/仕様・計画/schedule/flows.md`
- `docs/仕様・計画/schedule/model.md`
- `docs/仕様・計画/基本設計書.md`
- `docs/変更仕様/schedule-canon-model.md`（本書）

## 制約・注意

- ドキュメントのみ。実装・テストの変更は無い

## ユーザーへの質問

- 根拠: Issue #351（正本を `categoryId`・`updatedAt` の実モデルに合わせる）、Issue #391 の決定コメント（2026-12-15。要件取り下げ。SC-003 から配信プラットフォームを外し、SC-004 と model.md の未決項目を削除）
- 確認が必要な点
  - SC-003 は「必須項目」として説明・参加者・コラボ相手（任意）を挙げるが、実装の必須はタイトル・開始/終了日時だけで、説明は空でも保存でき、参加者はフォームに無い（新規は空配列）。今回は指示範囲（プラットフォームの削除）に留めた。「必須項目」を「保持する項目」へ直すか、必須の定義を実装に合わせるかは別途判断が要る（#454）
  - model.md「関連する隣接モデル > task 側で管理するもの」の「動画投稿予定に紐付くタスク進捗の意味づけ」と、task 正本の「動画投稿予定スケジュール」（`linkedScheduleId`）は残した。SC-004 取り下げ後もタスク側の紐付けとして意味があるかは未確認（#455）

## 用語追加候補

なし
