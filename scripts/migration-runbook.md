# 運用スクリプト 実行手順

## 方針

- **一回性のスキーマ移行スクリプトは、本番適用が完了した時点でリポジトリから削除する**（適用済みスクリプトの誤再実行を防ぐため）。過去の移行スクリプトが必要になった場合は Git 履歴から参照する。
- 本ドキュメントには、現在も実行し得る**常用メンテナンススクリプト**のみを記載する。

### 削除済みの適用済み移行スクリプト（Git 履歴参照）

| スクリプト                             | 目的                                                                                                                                                   | 適用状況               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `migrate-task-schema.mjs`              | kanbanColumns → taskStatuses 移行 / columnId 修復                                                                                                      | 適用済み               |
| `migrate-team-schema.mjs`              | ownerId → operatorUids 正規化 / icon バックフィル                                                                                                      | 適用済み               |
| `migrate-category-schema.mjs`          | taskCategories / scheduleCategories → categories 統合移行                                                                                              | 適用済み               |
| `migrate-discord-schema.mjs`           | Discord セッション guildId 移行 / config 既定値正規化                                                                                                  | 適用済み               |
| `migrate-allday-schedule-encoding.mjs` | 終日予定の endAt 排他的境界への移行                                                                                                                    | 適用済み               |
| `delete-member-calendars.mjs`          | メンバー予定ミラーの廃止に伴う既存データ（`teams/{teamId}/memberCalendars/**`・`users/{uid}.googleCalendar`）の削除                                    | 適用済み（2026-11-22） |
| `migrate-roles-to-staff.mjs`           | ロール移行の本番作業①（`docs/変更仕様/two-roles.md`）。旧 `member` / `rom` / `editor` / `viewer` → `staff` の書き換え                                  | 適用済み               |
| `migrate-operator-to-member.mjs`       | ロール移行の本番作業②（`docs/変更仕様/two-roles.md`）。旧 `operator` / `owner` → `member` の書き換えと、`teams/*` の `operatorUids` / `ownerId` の削除 | 適用済み               |

---

## 適用待ちの一回性スクリプト

| コマンド                                        | スクリプト                                          | 目的                                                                                                                                                        | 実行のタイミング                                                                                       |
| ----------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `node scripts/migrate-task-items/index.mjs`     | `migrate-task-items/index.mjs`（計画は `plan.mjs`） | 旧データ（`tasks`・`briefs`・`steps`）を新タスク（`taskItems`）へ移す（`docs/変更仕様/task-items-migration.md`）。`--rollback` で移行で作った新タスクを消す | v0.2.4 のリリース当日、Firebase へのデプロイ（rules・索引・Functions）の直後。前日までに本番で dry-run |
| `node scripts/migrate-member-resource-urls.mjs` | `migrate-member-resource-urls.mjs`                  | 動画依頼の `ownerResourceUrls` を `memberResourceUrls` へ移し、旧項目を消す（`docs/変更仕様/member-resource-urls.md`）                                      | この変更を含むリリースの当日、Functions のデプロイの直後。前日までに本番で dry-run                     |

適用後（戻す判断の期限を過ぎてから）、スクリプト・テスト（`tests/unit/scripts/migrateTaskItemsPlan.test.ts`・`tests/emulator/migrateTaskItems.test.ts`）とこの節の行を削除する。旧データ（`tasks`・`briefs` とその配下、`teams/*/migrations`）は次のリリースの削除スクリプトで消す。

### migrate-task-items — 旧データの新タスクへの移行（v0.2.4）

- 既定は dry-run。`--apply` を付けたときだけ書き込む。**同時に 2 つ流さない**
- チームごとに移し、済んだら `teams/{teamId}/migrations/taskItems` に記録を書く。記録のあるチームは「移行済み」として飛ばす。記録の無いチームは、まだ無い新タスクだけを作る（途中で失敗したら、原因を直して流し直すと続きから処理する）
- 旧データは変えない。`taskItemEvents` は書かない（Discord への投稿・通知は起きない）
- 終了コード 1: 「移さない」チームがある（ID の重なり、工程 200 件超、状態が 0 個、タイトルの無い旧データ）、書き込みに失敗した、戻しの処理で「戻さない」チームがある
- 鍵の設定と `project_id` の確認は「前提条件」の節のとおり。出力の 1 行目の「接続先」が本番のプロジェクトであることを確かめる（`接続先: Emulator` と出たら、`FIRESTORE_EMULATOR_HOST` を消してから流し直す）

#### 1. 前日まで: 本番で dry-run（読み取りだけ）

その時点で本番に設定しているサービスアカウントの鍵を使う（リリースフロー 3 の新しい鍵はまだ無い）。

```powershell
node scripts/migrate-task-items/index.mjs
```

チームごとの単発・親・子の「作る件数」、「移さない（理由）」、「要確認」（パスと理由）を人が見る。「移さない」チームは原因を人が判断する。

#### 2. 当日: エクスポート

リリース PR をマージする直前に、Firestore 全体をエクスポートし、完了を確かめてから次へ進む。エクスポートは旧データを削除するリリースの後、さらに 30 日保管してから消す。

```powershell
gcloud firestore export gs://{バケット}/{日付}-before-v0.2.4 --project {本番のプロジェクト ID}
```

#### 3. 当日: マージ → Firebase へのデプロイ → 移行

利用の少ない時間帯（早朝の JST）に、間を空けずに行う。

1. リリース PR をマージ（Vercel）し、すぐに Firebase へ rules・索引・Functions をデプロイする。export を外した旧 Functions の削除を CLI が確かめるので、削除を選ぶ
2. リリースフロー 3 で発行した新しい鍵で、移行を流す

```powershell
node scripts/migrate-task-items/index.mjs            # dry-run
node scripts/migrate-task-items/index.mjs --apply    # 移行
node scripts/migrate-task-items/index.mjs            # 全チームが「移行済み」か、前日に確かめた「移さない」だけであること
```

最初の dry-run で、前日に無かった「移さない」チームが出たら、`--apply` を流さずに止めて人が判断する。

3. 代表のチームで、ガントと一覧に旧タスク・ブリーフが出ること、進行中の動画依頼の納品ができることを確かめる

#### 戻し方

戻す判断の期限はリリースの当日中（翌朝のダイジェストの前まで）。それ以降は前のリリースへ戻さず、修正のリリースで直す。

**A. リリースごと戻す**

1. Vercel の本番を前のリリース（v0.2.3）のデプロイに戻す
2. `v0.2.3` のタグの rules・索引・Functions をデプロイする。v0.2.4 で足した Functions の削除を選ぶ
3. v0.2.4 のツリーにある移行スクリプトで戻しの処理を流す。`--with-descendants` は付けない。「戻さない」チーム（移行のタスクの下に利用者の配下がある）は、そのまま残す

```powershell
node scripts/migrate-task-items/index.mjs --rollback           # dry-run（消す件数、移行の後に更新された件数、利用者の配下）
node scripts/migrate-task-items/index.mjs --rollback --apply
```

4. リリース後に作った動画依頼は v0.2.3 の一覧に出るが操作は失敗するため、利用者に案内する
5. v0.2.4 を出し直すときは、出し直しの前に移行の dry-run を流し、止まったチーム（記録があり飛ばされる）を確かめる。出し直した後に移行（dry-run → `--apply` → dry-run）を流す。止まったチームについて dry-run が出す「移行の後に変わった旧データ」と「消された旧データの候補」を見て、チームごとに戻し方 B で流し直すかを人が決める

**B. 移行だけをやり直す**（リリースはそのまま。移行の対応に誤りがあったとき）

1. `--rollback` の dry-run → `--rollback --apply` で移行で作った新タスクを消す。移行のタスクは動画依頼の ID 2 項目を先に `null` にしてから消すため、その依頼は消えない
2. 「戻さない」チームが出たら、利用者の配下を消してよいかを人が決め、`--with-descendants` で流す。配下の動画のタスクを消すとその依頼とサムネのタスクも消え、サムネのタスクだけを消すと依頼のサムネの紐付けが外れる（dry-run に「消える動画依頼」「サムネだけ外れる動画依頼」として出る）

```powershell
node scripts/migrate-task-items/index.mjs --rollback --with-descendants          # dry-run
node scripts/migrate-task-items/index.mjs --rollback --apply --with-descendants
```

3. スクリプトを直す PR をマージし、`--apply` で流し直す。この間、旧データ由来のタスクはガントと一覧から消え、移行の後に利用者が変えた内容は失われる

**最後の手段**: 旧データを消した後は、2 のエクスポートからの取り込み（`gcloud firestore import`）だけが戻す手段になる。取り込みは同じ ID のドキュメントを上書きし、ほかのドキュメントは消さない。

### migrate-member-resource-urls — 動画依頼のメンバー共有資料の項目名の移行

- 既定は dry-run。`--apply` を付けたときだけ書き込む。**同時に 2 つ流さない**
- `teams/{teamId}/videoRequests/{id}` のうち `ownerResourceUrls` を持つものが対象。空でない配列は `memberResourceUrls` へ `arrayUnion` で足して旧項目を消し、空の配列は旧項目を消すだけ。配列でない値は書き換えずにパスと値を出す
- 終了コード 1: 配列でない値がある
- 鍵の設定と `project_id` の確認は「前提条件」の節のとおり。出力の 1 行目の「接続先」が本番のプロジェクトであることを確かめる

利用の少ない時間帯に、2 から 4 を間を空けずに行う。

1. 前日まで: 本番で dry-run し、対象件数と「配列でない」件数を人が確かめる。「配列でない」が 1 件以上あれば、リリースを止めて扱いを決める
2. リリース PR をマージ（Vercel）し、すぐに Firebase へ Functions をデプロイする。CLI が `addVideoOwnerResourceUrl` の削除を確かめるので、削除を選ぶ
3. 移行を流す

```powershell
node scripts/migrate-member-resource-urls.mjs            # dry-run
node scripts/migrate-member-resource-urls.mjs --apply    # 移行
node scripts/migrate-member-resource-urls.mjs            # 対象 0 件であること
```

4. 代表のチームで、既存のメンバー共有資料が依頼カードに出ることを確かめる

適用後、スクリプト・テスト（`tests/emulator/migrateMemberResourceUrls.test.ts`）とこの節・表の行を削除する。戻し方は変更仕様の「戻し方」のとおり。

---

## 現行スクリプト一覧

| コマンド                           | スクリプト                        | 目的                                                                                                                                                   |
| ---------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm cleanup:discord-invite-temp` | `cleanup-discord-invite-temp.mjs` | Bot 招待フローの途中失敗で残った一時データ（`discord_bot_invite_requests` / `discord_bot_invite_pending`）の削除。スキーマ移行ではなく任意メンテナンス |

共通仕様:

- **Firebase Admin SDK 使用**（本番接続）
- **既定は dry-run**。`--apply` を付けない限り Firestore には一切書き込まない

---

## 前提条件

### サービスアカウントキーの設定

```powershell
$env:FIREBASE_SERVICE_ACCOUNT_KEY = Get-Content .\service-account.json -Raw

# 確認（project_id が正しいか必ずチェックする）
$env:FIREBASE_SERVICE_ACCOUNT_KEY | ConvertFrom-Json | Select-Object project_id, client_email
```

---

## cleanup:discord-invite-temp — Bot 招待一時データの掃除

### dry-run

```powershell
pnpm cleanup:discord-invite-temp
```

### 本適用

```powershell
pnpm cleanup:discord-invite-temp -- --apply
```

実行タイミング: 必要時のみ（Bot 招待フローの失敗が続いた後など）。定期実行は不要。
