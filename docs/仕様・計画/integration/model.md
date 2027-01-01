# integration model

## モデル方針

Discord 連携のデータは、チーム単位の通知設定（サブコレクション）と、サーバーサイド専用のルートコレクション 3 つ（AI セッション・招待ノンス・チャンネル一覧一時保存）で構成する。

登録されるスケジュール・タスク・コラボ本体は各カテゴリの model を参照する。AI の提案データ構造（Proposal）は ai カテゴリの model を参照する。

## DiscordTeamConfig

Firestore コレクション配置: `teams/{teamId}/discord/config`（サブコレクション・単一ドキュメント）

| フィールド                                | 型 / 例  | 意味                                                                                                             |
| ----------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------- |
| `guildId?`                                | string   | リンク済み Discord サーバー ID。Bot 招待完了後に書き込む。未設定は未連携として扱う                               |
| `channelId?`                              | string   | Bot 通知先チャンネル ID。Bot 招待完了後に書き込む。連携後も変更可能（IN-009-1）                                  |
| `channelName?`                            | string   | 通知先チャンネル名（表示用）。チャンネル保存・変更時に書き込む                                                   |
| `notifyOnTaskCreate?`                     | boolean  | タスク作成時に通知するか（Discord Bot 経由の作成は除く）。未設定は true として扱う                               |
| `notifyOnTaskUpdate?`                     | boolean  | タスク変更時に通知するか（主要フィールドの変更のみ）。未設定は true として扱う                                   |
| `notifyOnCollabCreate?`                   | boolean  | コラボ調整の作成時に通知するか（Discord Bot 経由の作成は除く）。未設定は true として扱う                         |
| `notifyOnCollabResponse?`                 | boolean  | コラボ調整への回答時に通知するか。未設定は true として扱う                                                       |
| `notifyBefore1h?`                         | boolean  | スケジュール開始 1 時間前にリマインダーを送るか。未設定は true として扱う                                        |
| `notifyBefore15min?`                      | boolean  | スケジュール開始 15 分前にリマインダーを送るか。未設定は true として扱う                                         |
| `briefThreadsEnabled?`                    | boolean  | 進め方から生成した親タスクにスレッドを立てるか（IN-023）。未設定は true として扱う                               |
| `briefChannelId?` / `briefChannelName?`   | string   | スレッドの親チャンネル。未設定は `channelId` として扱う                                                          |
| `digestEnabled?`                          | boolean  | 朝ダイジェストを送るか。未設定は true として扱う                                                                 |
| `digestChannelId?` / `digestChannelName?` | string   | ダイジェストの送信先。未設定は `channelId` として扱う                                                            |
| `digestTime?`                             | string   | `HH:00`（JST）。未設定は `09:00` として扱う                                                                      |
| `taskReminderDays?`                       | number[] | 締切前リマインドを送る日（締切の何日前か。`0`・`1`・`3`）。未設定は `[1]` として扱い、空配列は送らない（IN-028） |

ドキュメントを新しく作るのは、Bot 招待後の通知チャンネルの保存（IN-009）だけとする。ほかの保存は、ドキュメントがあるときだけ更新する（IN-011-1）。

トグルはいずれも opt-out で、明示的に `false` の場合だけ送信しない（IN-003）。

スレッドの連携情報（`TaskItem.discord`）は task カテゴリの model を参照する。

## DiscordSession

Firestore コレクション配置: `discord_sessions/{guildId}`（ルートコレクション。キーは Discord サーバー ID）

`/risukerugg` AI ボットの会話セッション。サーバー単位で全メンバー共有。

| フィールド                | 型 / 例                                                 | 意味                                                                                                           |
| ------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `guildId`                 | string                                                  | Discord サーバー ID（セッションキー）                                                                          |
| `teamId`                  | string                                                  | 対応する RisukeruGG チーム ID                                                                                  |
| `messages`                | Array<{ role: 'user' \| 'assistant'; content: string }> | Claude へ渡す会話履歴（最大 20 件）                                                                            |
| `pendingProposals?`       | Array\<object\>                                         | 確認待ちの `%%PROPOSAL%%` データ。1 応答に複数ブロックがある場合は全件保持する。未設定は確認待ちなしとして扱う |
| `initiatorDiscordUserId?` | string                                                  | 提案を発行させた Discord ユーザー ID。登録・修正操作を本人に限定するためのバインドキー                         |
| `updatedAt`               | timestamp                                               | 最終更新日時。30 分無操作で自動リセット判定に使用                                                              |

## 招待フロー一時データ

| コレクション                          | 内容                                                                                      | 寿命                               |
| ------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------- |
| `discord_bot_invite_requests/{nonce}` | Bot 招待の CSRF 保護用ノンス。`teamId` と `expiresAt`（発行から 10 分）を保持             | 使い捨て。コールバック検証後に削除 |
| `discord_bot_invite_pending/{nonce}`  | 招待完了後に取得したチャンネル一覧の一時保存。`teamId` / `guildId` / チャンネル一覧を保持 | チャンネル保存完了まで             |

## Discord 同期の処理済みの記録

コレクション: `teams/{teamId}/discordSyncedEvents/{eventId}`。タスクのスレッド・要約の同期（IN-024-6）が、Discord へ新しく投稿する前に作る。ドキュメント ID は変更の記録（`taskItemEvents`）のドキュメント ID。削除しない

| フィールド  | 型        | 意味                                       |
| ----------- | --------- | ------------------------------------------ |
| `createdAt` | timestamp | 処理済みとして記録した日時（サーバー時刻） |

## 通知の処理済みの記録

コレクション: `teams/{teamId}/discordNotifiedEvents/{eventId}`。タスク作成通知・タスク変更通知・コラボ調整の作成通知（IN-003-5）が、通知チャンネルへ送る前に作る。ドキュメント ID は、タスクの通知では変更の記録（`taskItemEvents`）のドキュメント ID、コラボ調整の作成通知ではコラボ（`collabSessions`）のドキュメント ID。削除しない

| フィールド  | 型        | 意味                                       |
| ----------- | --------- | ------------------------------------------ |
| `createdAt` | timestamp | 処理済みとして記録した日時（サーバー時刻） |

## 開始前リマインダーの処理済みの記録

コレクション: `teams/{teamId}/discordReminderEvents/{reminderId}`。開始前リマインダー（IN-003-3）が、スケジュールごとに、通知チャンネルへ送る前に作る。ドキュメント ID は `{スケジュールの ID}_{開始日時の JST の yyyy-MM-ddTHH:mm}_{notifyBefore1h か notifyBefore15min}`（例: `abc123_2026-12-10T13:00_notifyBefore1h`）。変更の記録の ID はクライアントが決められるので、通知の処理済みの記録とはコレクションを分ける。削除しない

| フィールド  | 型        | 意味                                       |
| ----------- | --------- | ------------------------------------------ |
| `createdAt` | timestamp | 処理済みとして記録した日時（サーバー時刻） |

## ダイジェストの処理済みの記録

コレクション: `teams/{teamId}/discordDigestRuns/{runId}`。朝ダイジェスト・締切前リマインドの起動（IN-027-3）が、そのチームへ送る前に作る。ドキュメント ID は起動の予定時刻を JST の `yyyy-MM-ddTHH` にした文字列（例: `2026-12-10T09`）。削除しない

| フィールド  | 型        | 意味                                       |
| ----------- | --------- | ------------------------------------------ |
| `createdAt` | timestamp | 処理済みとして記録した日時（サーバー時刻） |

## 制約（アクセス制御）

- `teams/{teamId}/discord/{doc}` は Firestore ルールでメンバーのみ読み書き可。Cloud Functions / API Route（Admin SDK）はルールをバイパスして読み取る
- `discord_sessions` / `discord_bot_invite_requests` / `discord_bot_invite_pending` はルールで `allow read, write: if false`（Admin SDK 専用。クライアント不可）
- `teams/{teamId}/discordSyncedEvents` / `discordNotifiedEvents` / `discordReminderEvents` / `discordDigestRuns` はルールに規則を持たない（クライアントは読み書きできない。Functions だけが書く）
- 同一 `guildId` を複数チームの config が持つことは禁止（1 サーバー 1 チーム。招待時に重複チェック）

## 関連する隣接モデル

### schedule / task / collab 側で管理するもの

- Discord から登録される ScheduleEntry / TaskItem / CollabSession の定義
- 通知トリガーとなるスケジュールの開始日時

### ai 側で管理するもの

- `%%PROPOSAL%%` の提案データ構造（Proposal）と解析ルール
- システムプロンプトの対応範囲・フォーマット定義

### team 側で管理するもの

- ロール（メンバー / スタッフ）の定義と権限境界
