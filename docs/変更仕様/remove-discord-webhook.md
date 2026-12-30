# Discord の Webhook 方式を廃止する

## 目的

Discord への通知が Webhook（旧方式）と Bot の 2 系統あり、チームのメンバーが見る設定画面と通知の処理が二重になっている。Bot だけにして、設定まわりの不具合の元を減らす。

## 対象範囲

- 含む:
  - 通知（タスク・コラボ・開始前リマインダー）の Webhook での送信をやめる
  - `/integrations/discord` の Webhook のフォームを無くす
  - `updateDiscordSettings`・`GET /api/discord/get-config`・型から `webhookUrl` を外す
  - プライバシーポリシーの取得する情報から Webhook URL を外す
  - 保存済みの `webhookUrl` を消す移行スクリプトと、その実行手順（`scripts/migration-runbook.md`）
- 含まない:
  - 移行スクリプトの本番での実行（リリースフローで行う）
  - Webhook だけのチームへの画面内の案内、別の方法での通知の継続
  - 1 サーバーに複数チームの通知を流すこと（IN-008 は変えない）
  - 解除の後に届いた保存で設定が作り直されること、設定の読み込み失敗時の表示、通知トグルの読み直し
  - Discord の送受信コードの共通化、送信失敗のログの重要度
  - `docs/変更仕様/discord-settings-unify.md` と、連携手順（`page.tsx` の `STEPS`）の文言
  - Stripe の Webhook、Interactions の応答に使う `/webhooks/{appId}/{token}`、投稿前の秘密情報の検査（`scripts/agent/lib.mjs`）の Webhook URL の検出

## 仕様書変更箇所

- 参照: `docs/仕様・計画/integration/`
- 仕様変更の有無: あり。この PR で更新した正本
  - `integration/README.md`: 対象範囲の通知の送信方法
  - `integration/requirements.md`: IN-002（メンバーだけに制限する理由）、IN-003-6（未接続では 6 トグルを出さない）、IN-004（Bot API だけで送る。`channelId` が無ければ送らない）
  - `integration/flows.md`: 「通知配送フロー」手順 2・4、「接続解除フロー」手順 4
  - `integration/model.md`: `DiscordTeamConfig` の `webhookUrl` を削除、制約の記述
  - `基本設計書.md`: システム構成図、`DiscordTeamConfig` の説明
  - `画面遷移.md`: Discord 連携の説明

## 設計

- データモデル: `DiscordTeamConfig` と `teams/{teamId}/discord/config` から `webhookUrl` を無くす。ほかの項目は変えない。既存データは「移行」で消す
- アクセス制御: 許可する条件は変更なし（`discord/{doc}` はメンバーだけ読み書き可）。`firestore.rules` は、理由を Webhook URL としているコメントだけを「Discord 連携の設定は閲覧もメンバーだけのため、サブコレクションに分ける」に直す
- インデックス: 変更なし
- 処理の流れ:
  - 送信（`notifyDiscord`・`scheduleReminders`）: `channelId` が無ければ、Embed の生成・処理済みの記録の作成・スケジュールの読み取りをせずに終える。あれば `sendMessage(channelId, { embeds: [embed] })` を直接呼ぶ。`sendEmbed` は分岐が無くなるので消す。送信失敗の扱いは変えない
  - `sendWebhook.ts` を消す。`DiscordEmbed`・`DiscordEmbedField` の型は `functions/src/discord/rest.ts` へ移す
  - `updateDiscordSettings`: `webhookUrl` の受け取り・検証・保存をやめる。送られてきても、形式を問わずエラーにせず無視する（開いたままの古い画面が送るため）。保存済みの `webhookUrl` には触らない。6 トグルの保存と権限の確認は変えない
  - `GET /api/discord/get-config`: `webhookUrl` を返さない
  - 設定画面（`DiscordSettingsSection`）: 未接続の表示は「Botをサーバーに追加」だけにし、`<details>` のフォーム・`handleWebhookSave`・`webhookUrl` と `savingWebhook` の state・使わなくなる `Input` の import を消す。接続済みのトグルの保存は 6 トグルの値と `teamId` だけを送る。登録解除で 6 トグルを初期値に戻す処理と `notifyResetCount` は残す（下の「根拠・仮定」）
  - プライバシーポリシー: 該当の項目を「Discord サーバーID、チャンネルID（チームの Discord 連携設定。メンバーのみが登録・閲覧）」にする。`LAST_UPDATED` はこの文言を変えた日（JST）にし、上のコメントに改定の行を足す
- 移行（`scripts/delete-discord-webhook-url.mjs`、一回性）:
  - 対象: `collectionGroup('discord')` のうち、パスが `teams/{teamId}/discord/config` で、`webhookUrl` の項目を持つもの（空文字も含む）
  - 処理: `update` で `webhookUrl` だけを `FieldValue.delete()` にする。400 件ごとのバッチ。`set`（merge）は使わない（読んだ後に登録解除で消えた設定を作り直すため）
  - 既定は dry-run。書き込むのは `--apply` を付けたときだけ。知らない引数は、何もせず終了コード 1
  - 出力: 接続先（本番ならプロジェクト ID、`FIRESTORE_EMULATOR_HOST` があれば Emulator）、対象の件数、内訳の 3 件数。Webhook だけのチームはパスも出す。**URL の値は出さない**（URL を知る人は誰でも投稿できるため）
    - Webhook だけ: `webhookUrl` が空でなく、`channelId` が無いか空
    - Bot 接続済み: `webhookUrl` が空でなく、`channelId` がある
    - 空の値: `webhookUrl` が空文字か `null`
  - 途中で失敗したら例外を出して終了コード 1。書き込み済みのバッチは戻さない。流し直せば残りだけが対象になる
  - `scripts/migration-runbook.md` に「適用待ちの一回性スクリプト」の節を作り、下の「実行手順」と、適用後にスクリプト・テスト・節を消すことを書く
- 実行手順（runbook に書く内容）:
  1. リリースの当日、リリースフローの手順 9 で行う。始める前に、次の 2 つがそろったことを持ち主が確かめる。当日にそろわなければ下の 2 以降を行わず、runbook の節を残し、そろった日に 2 から行う（消した URL は戻せないため、当日に行うことより優先する）
     - リリースフローの手順 7 の機能がすべて本番で動き、Bot 接続済みのチームへの通知も届いた
     - 前のリリースへ戻さないと、持ち主が決めた
  2. dry-run を流す。接続先が本番のプロジェクトでなければ止め、鍵と環境変数を直す。件数は何件でも進めてよい（Webhook だけのチームの通知が止まるのは決定済み）
  3. `--apply` を流す。失敗したら、エラーの内容を見て流し直す。2 回続けて失敗したら止め、持ち主が判断する
  4. もう一度 dry-run を流し、対象が 0 件であることを確かめる。0 件でなければ止め、`updateDiscordSettings` が新しい版かを確かめてから、流し直すかを持ち主が判断する
- 再利用: `sendMessage`（`functions/src/discord/rest.ts`）。スクリプトの接続・dry-run・引数の作りは、削除済みの `scripts/migrate-member-resource-urls.mjs`（`git show ddd182a^:scripts/migrate-member-resource-urls.mjs`）に揃え、`run(db, { apply, log })` を export する
- 互換性: 段階リリースはしない。順番は Vercel → Functions → 移行（リリースフローのとおり）

  | 段階                                 | Webhook だけのチーム                                             | Bot 接続済みのチーム                                                            | データの消失                                                       |
  | ------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
  | リリース前                           | Webhook に届く                                                   | Bot で届く                                                                      | なし                                                               |
  | Vercel だけ新しい                    | Webhook に届く。画面にフォームが無く、URL とトグルは変えられない | Bot で届く。トグルの保存は成功し、保存済みの `webhookUrl` は空文字になる        | 使っていない `webhookUrl` だけ                                     |
  | Functions も新しい・移行前           | 通知は止まる。Bot を接続すると再開する                           | Bot で届く                                                                      | なし（`webhookUrl` は残るが、読まない）                            |
  | 移行後                               | 同上                                                             | Bot で届く                                                                      | `webhookUrl`。前のリリースへ戻しても、Webhook での通知は再開しない |
  | 古い画面を開いたまま（Functions 新） | フォームの保存は成功と出るが、URL は保存されず、通知は再開しない | トグルの保存は成功する                                                          | なし                                                               |
  | 順番を誤り、Functions より先に移行   | 移行の時点で通知が止まる                                         | Bot で届く。トグルの保存で `webhookUrl` が空文字で作り直され、手順 4 で見つかる | `webhookUrl`                                                       |

  Webhook だけのチームが設定した 6 トグルは残り、Bot を接続した後もその値を使う。

## 受入条件

「Webhook だけの設定」は、`webhookUrl` があり `guildId`・`channelId` が無い `teams/{teamId}/discord/config`。

| ID    | 入力・操作                                                                                                                                                                                           | 期待結果                                                                                                                                     |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-1  | Webhook だけの設定のチームで、タスク作成の変更の記録が届く                                                                                                                                           | HTTP の送信が 0 回。`discordNotifiedEvents` に記録が作られない                                                                               |
| AC-2  | Webhook だけの設定のチームで、`notifyDiscord` をコラボの 2 つのトグル（作成・回答）で呼ぶ                                                                                                            | HTTP の送信が 0 回。Embed を生成する関数が呼ばれない                                                                                         |
| AC-3  | Webhook だけの設定のチームに 1 時間後・15 分後に始まるスケジュールがあり、`scheduleReminders` が動く                                                                                                 | HTTP の送信が 0 回。そのチームの `schedules` を読まない                                                                                      |
| AC-4  | `channelId` と `webhookUrl` の両方を持つチームで、AC-1〜AC-3 と同じ通知が起きる                                                                                                                      | 通知ごとに `channelId` のチャンネルへ Bot API で 1 通送る。`webhookUrl` へは送らない                                                         |
| AC-5  | 設定が無いチームと、Webhook だけの設定のチームのメンバーが、`/integrations/discord` を開く                                                                                                           | 「Botをサーバーに追加」が出る。「Webhook」の文字・URL の入力欄・通知タイミングのトグルが無い                                                 |
| AC-6  | Bot 接続済みのチームのメンバーが、「タスク作成時に通知」を切り替える                                                                                                                                 | `updateDiscordSettings` へ送る値が `teamId` と 6 トグルだけで、`webhookUrl` を含まない                                                       |
| AC-7  | メンバーが `webhookUrl`（正しい形式・誤った形式のそれぞれ）を付けて `updateDiscordSettings` を呼ぶ                                                                                                   | 成功を返し、6 トグルを保存する。`webhookUrl` は、無ければ作られず、保存済みなら元の値のまま                                                  |
| AC-8  | スタッフが `updateDiscordSettings` を呼ぶ                                                                                                                                                            | 拒否され、設定は変わらない                                                                                                                   |
| AC-9  | `webhookUrl` を保存済みのチームのメンバーが `GET /api/discord/get-config` を呼ぶ                                                                                                                     | 応答の `config` に `webhookUrl` が無く、6 トグルは保存済みの値                                                                               |
| AC-10 | 「タスク作成時に通知」をオフにした Webhook だけの設定のチームが、Bot を招待してチャンネルを保存する                                                                                                  | `guildId`・`channelId` が保存され、`notifyOnTaskCreate` は `false` のまま。接続済みの画面でもオフと出る                                      |
| AC-11 | Bot 接続済みのチームで登録を解除する                                                                                                                                                                 | 「Botをサーバーに追加」だけの未接続の表示になる                                                                                              |
| AC-12 | 「タスク作成時に通知」だけがオフの Bot 接続済みのチームで、それをオンに切り替え、保存の応答待ちに登録を解除する。保存が失敗した後、同じ画面のチャンネル選択（`?discord=channel-select`）で接続し直す | 接続済みの画面の 6 トグルがすべてオン                                                                                                        |
| AC-13 | `/privacy-policy` を開く                                                                                                                                                                             | 「Webhook URL」が無く、「Discord サーバーID、チャンネルID」がある。最終改定日が 2026年11月19日より後の日付                                   |
| AC-14 | Webhook だけ 2 件・Bot 接続済み 1 件・空文字 1 件・`webhookUrl` 無し 1 件に対し、スクリプトを引数なしで流す                                                                                          | 対象 4 件、内訳 2・1・1 件と、Webhook だけの 2 件のパスを出す。出力に URL の値が無い。全ドキュメントが実行前と同じ。終了コード 0             |
| AC-15 | AC-14 のデータに `--apply` で流す                                                                                                                                                                    | 4 件から `webhookUrl` が消え、ほかの項目は実行前と同じ。`webhookUrl` 無しの 1 件は変わらない。もう一度 dry-run すると対象 0 件、終了コード 0 |
| AC-16 | `teams/{teamId}/discord/config` 以外のパスの `discord` コレクションに `webhookUrl` を持つ文書を置き、`--apply` で流す                                                                                | その文書は変わらず、対象の件数に入らない                                                                                                     |
| AC-17 | スクリプトを `--aply` で流す                                                                                                                                                                         | 知らない引数と出て、終了コード 1。書き込まない                                                                                               |
| AC-18 | `scripts/migration-runbook.md` を開く                                                                                                                                                                | 「適用待ちの一回性スクリプト」に、スクリプト・目的・実行のタイミングと「実行手順」の 1〜4 がある                                             |
| AC-19 | `src/` と `functions/src/` を `webhookUrl` と `sendWebhook` で検索する                                                                                                                               | 0 件                                                                                                                                         |

## 影響ファイル（想定）

- `functions/src/discord/sendWebhook.ts`（削除）、`notifyDiscord.ts`、`rest.ts`
- `functions/src/notifications/scheduleReminders.ts`、`taskItemNotifications.ts`（型の import）
- `functions/src/notifications/collabNotifications.ts`（型の import。`collab-create-notification.md` の実装が先に入ったときだけ）
- `functions/src/teams/updateDiscordSettings.ts`
- `src/components/team/DiscordSettingsSection.tsx`、`src/app/api/discord/get-config/route.ts`、`src/lib/repositories/teams.ts`、`src/types/entities.ts`、`src/app/privacy-policy/page.tsx`
- `firestore.rules`（コメントだけ）
- `scripts/delete-discord-webhook-url.mjs`（新規）、`scripts/migration-runbook.md`
- テスト
  - `tests/unit/taskItems/taskItemNotifications.test.ts`: 「Webhook だけのチームでも…送信は 1 回だけ」を AC-1 に置き換える
  - `tests/unit/teams/discordNotifyToggleRollback.test.tsx`: 送る値から `webhookUrl` を外し、Webhook フォームのテストを AC-5 に、解除をまたぐ保存の失敗のテストを AC-12 の操作に置き換える
  - `tests/unit/teams/discordSettingsConfigHttpError.test.tsx`、`tests/e2e/settings/discord-thread-settings.spec.ts`: 固定値から `webhookUrl` を外す
  - `tests/e2e/settings/discord-notify-toggle.spec.ts`: 固定値から `webhookUrl` を外し、AC-5 を足す（既存のファイルなので `testMatch` は変えない）
  - `tests/e2e/privacy-policy.spec.ts`: AC-13
  - 新規: `notifyDiscord`・`scheduleReminders`・`updateDiscordSettings`・`get-config` のユニットテスト、`tests/emulator/deleteDiscordWebhookUrl.test.ts`

## 制約・注意

- 権限: 設定の閲覧・変更はメンバーだけ。サーバー側の確認（`requireMemberRole`・`get-config` のロールの確認・`firestore.rules`）は変えない
- プラン制限・日時の扱い: 変更なし
- Discord の失敗: 送信失敗はログに残すだけで、本体の処理は失敗させない（IN-005）
- Webhook だけのチームの通知は、Functions のデプロイの時点で止まる。リリースノートの「変更」に、旧方式の通知が終わることと、Bot の追加で再開できることを書く（リリース準備で行う）
- プライバシーポリシーから Webhook URL を外してから移行が済むまで、保存済みの URL が残る。移行はリリースの当日に行い、延ばすのは「実行手順」1 の条件がそろわないときだけにする
- 変更仕様 `discord-settings-unify.md` と同じ画面を変える。後から実装する側が、先に入った変更に合わせる
- 変更仕様 `collab-create-notification.md` が足すコラボ調整の作成通知も `notifyDiscord` で送るので、この廃止の対象に入る。実装の順番は問わない。処理済みの記録は Embed を生成する関数の中で作るため、`channelId` が無いチームでは作られない（AC-2）

## 根拠・仮定

- 持ち主の決定: Webhook 方式を廃止する。1 サーバー複数チームは対象外。Webhook だけのチームは Bot を招待し直すまで通知が止まる。保存済みの `webhookUrl` は移行スクリプトで消す
- 現行の挙動
  - `channelId` を優先し、無ければ `webhookUrl` へ送る（`functions/src/discord/notifyDiscord.ts:10-19`・`:42`、`functions/src/notifications/scheduleReminders.ts:40`）
  - `updateDiscordSettings` は、`webhookUrl` が無ければ空文字を書く（`functions/src/teams/updateDiscordSettings.ts:54`）。Functions が古いまま移行すると項目が作り直されるため、移行は Functions のデプロイの後にする
  - Bot の接続は `merge` で書くので、接続後も `webhookUrl` と 6 トグルが残る（`src/app/api/discord/save-guild-config/route.ts:71-73`）
  - 未接続の表示の Webhook フォーム（`src/components/team/DiscordSettingsSection.tsx:566-621`）
  - スレッドとダイジェストは Bot 接続済みのチームだけが対象で、Webhook では送っていない（`functions/src/taskItems/taskItemDigest.ts:121`）
- `notifyResetCount` を残す理由: チャンネル選択の URL を開いたまま解除すると、同じ画面で接続し直せる。その後の読み直しは 6 トグルの値を入れ直さない（`DiscordSettingsSection.tsx` の `handleChannelSave`）ので、解除前の保存の失敗が残ると、保存済みの値と違う表示になる
- 仮定: 古い画面が送る `webhookUrl` は、エラーにせず無視する。エラーにすると、Bot 接続済みのチームのトグルの保存まで、画面を開き直すまで失敗する
- 仮定: 移行の条件が当日にそろわなければ、日を延ばす。延ばす間に残る `webhookUrl` は読まれず、通知と画面に影響しない。runbook の節が残るので、次のリリースフローの手順 1 でも見つかる
- 仮定: Webhook だけのチームへの案内はリリースノートだけにする。決定に案内の指定が無く、画面には「Botをサーバーに追加」が出る

## 用語追加候補

なし
