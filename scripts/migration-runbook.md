# 運用スクリプト 実行手順

## 方針

- **一回性のスキーマ移行スクリプトは、本番適用が完了した時点でリポジトリから削除する**（適用済みスクリプトの誤再実行を防ぐため）。過去の移行スクリプトが必要になった場合は Git 履歴から参照する。
- 本ドキュメントには、現在も実行し得る**常用メンテナンススクリプト**のみを記載する。

### 削除済みの適用済み移行スクリプト（Git 履歴参照）

| スクリプト                                          | 目的                                                                                                                   | 適用状況 |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------- |
| `migrate-task-schema.mjs`                           | kanbanColumns → taskStatuses 移行 / columnId 修復                                                                      | 適用済み |
| `migrate-team-schema.mjs`                           | ownerId → operatorUids 正規化 / icon バックフィル                                                                      | 適用済み |
| `migrate-category-schema.mjs`                       | taskCategories / scheduleCategories → categories 統合移行                                                              | 適用済み |
| `migrate-discord-schema.mjs`                        | Discord セッション guildId 移行 / config 既定値正規化                                                                  | 適用済み |
| `migrate-allday-schedule-encoding.mjs`              | 終日予定の endAt 排他的境界への移行                                                                                    | 適用済み |
| `delete-member-calendars.mjs`                       | メンバー予定ミラーの廃止に伴う既存データ（`teams/{teamId}/memberCalendars/**`・`users/{uid}.googleCalendar`）の削除    | 適用済み |
| `migrate-roles-to-staff.mjs`                        | ロール移行の本番作業①。旧 `member` / `rom` / `editor` / `viewer` → `staff` の書き換え                                  | 適用済み |
| `migrate-operator-to-member.mjs`                    | ロール移行の本番作業②。旧 `operator` / `owner` → `member` の書き換えと、`teams/*` の `operatorUids` / `ownerId` の削除 | 適用済み |
| `migrate-task-items/index.mjs`（計画は `plan.mjs`） | 旧データ（`tasks`・`briefs`・`steps`）を新タスク（`taskItems`）へ移す                                                  | 適用済み |
| `migrate-member-resource-urls.mjs`                  | 動画依頼の `ownerResourceUrls` を `memberResourceUrls` へ移し、旧項目を消す                                            | 適用済み |

---

## 現行スクリプト一覧

| コマンド                                          | スクリプト                     | 目的                                                                                               |
| ------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------- |
| `node scripts/beta-allowlist.mjs add/remove/list` | `beta-allowlist.mjs`           | クローズドベータの許可リストの追加・削除・一覧（本番接続）                                         |
| `node scripts/check-missing-timestamps.mjs`       | `check-missing-timestamps.mjs` | タスク・変更の記録・動画依頼の日時の欠損の検査（本番接続・読み取りのみ。欠損があれば終了コード 1） |

---

## 前提条件

### サービスアカウントキーの設定

```powershell
$env:FIREBASE_SERVICE_ACCOUNT_KEY = Get-Content .\service-account.json -Raw

# 確認（project_id が正しいか必ずチェックする）
$env:FIREBASE_SERVICE_ACCOUNT_KEY | ConvertFrom-Json | Select-Object project_id, client_email
```
