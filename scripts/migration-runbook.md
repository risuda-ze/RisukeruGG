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

## 適用待ちの一回性スクリプト

本番に適用したら、スクリプト・テスト（`tests/emulator/deleteDiscordWebhookUrl.test.ts`）・この節を削除し、「削除済みの適用済み移行スクリプト」の表に足す。

| スクリプト                       | 目的                                                                                        | 実行のタイミング                       |
| -------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------- |
| `delete-discord-webhook-url.mjs` | Discord の Webhook 方式の廃止に伴い、`teams/{teamId}/discord/config` の `webhookUrl` を消す | リリースの当日、リリースフローの手順 9 |

```powershell
node scripts/delete-discord-webhook-url.mjs          # dry-run（書き込まない）
node scripts/delete-discord-webhook-url.mjs --apply  # 適用
```

サービスアカウントキーは「前提条件」のとおり設定する。

### 実行手順

1. リリースの当日、リリースフローの手順 9 で行う。始める前に、次の 2 つがそろったことを持ち主が確かめる。当日にそろわなければ下の 2 以降を行わず、この節を残し、そろった日に 2 から行う（消した URL は戻せないため、当日に行うことより優先する）
   - リリースフローの手順 7 の機能がすべて本番で動き、Bot 接続済みのチームへの通知も届いた
   - 前のリリースへ戻さないと、持ち主が決めた
2. dry-run を流す。接続先が本番のプロジェクトでなければ止め、鍵と環境変数を直す。件数は何件でも進めてよい（Webhook だけのチームの通知が止まるのは決定済み）
3. `--apply` を流す。失敗したら、エラーの内容を見て流し直す。2 回続けて失敗したら止め、持ち主が判断する
4. もう一度 dry-run を流し、対象が 0 件であることを確かめる。0 件でなければ止め、`updateDiscordSettings` が新しい版かを確かめてから、流し直すかを持ち主が判断する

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
