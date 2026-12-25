# integration flows

## Bot 招待フロー

1. メンバーが `/integrations/discord` で「Botをサーバーに追加」を押す
2. `POST /api/discord/bot-invite-start`（ID トークンでメンバー認証）が nonce を発行し、`discord_bot_invite_requests/{nonce}`（期限 10 分）へ保存して Discord OAuth2 URL（scope: `bot applications.commands`、`state=nonce`）を返す
3. ユーザーが Discord 認証画面でサーバーを選択・許可する
4. `GET /api/discord/bot-invite-callback` が `state`（nonce）を検証して teamId を解決し、guildId の重複（他チーム使用中）をチェックする。使用中なら `?discord=error&reason=already-linked` で設定画面へ戻す
5. Bot トークンでチャンネル一覧を取得して `discord_bot_invite_pending/{nonce}` に一時保存し、`?discord=channel-select&nonce=...` で設定画面へリダイレクトする
6. 設定画面がチャンネル選択ドロップダウンを表示し、メンバーが通知チャンネルを選んで保存する
7. `POST /api/discord/save-guild-config`（メンバー認証）が `guildId` / `channelId` / `channelName` を `teams/{teamId}/discord/config` へ保存し、`/risukerugg` をギルドコマンドとして登録する
8. 設定画面は「接続済み」表示（通知チャンネル名。旧データはチャンネル ID）に切り替わる

## 通知チャンネル変更フロー（接続済み）

1. メンバーが設定画面の接続済み表示で「通知チャンネルを変更する」を押す
2. `GET /api/discord/guild-channels`（メンバー認証）が config の `guildId` を読み、Bot トークンで現在のテキストチャンネル一覧を取得して返す（Bot がサーバーから削除されている等で取得できない場合はエラー）
3. 設定画面がチャンネル選択ドロップダウン（現在の通知チャンネルを初期選択）を表示し、メンバーが新しいチャンネルを選んで保存する
4. `POST /api/discord/update-channel`（メンバー認証）が指定 `channelId` を Bot トークンで取得した実チャンネル一覧と照合し、有効なら `channelId` / `channelName` を更新する
5. 設定画面の接続済み表示が新しいチャンネル名に切り替わる（Bot 招待のやり直しは不要）

## 通知タイミングの切り替えフロー（接続済み）

1. メンバーが設定画面の「通知タイミング」のトグルを切り替える
2. 設定画面が切り替えたスイッチの表示を先に切り替え、6 トグルすべてを操作できなくする
3. `updateDiscordSettings`（メンバー認証）が 6 トグルの値を `teams/{teamId}/discord/config` へ保存する
4. 保存に成功した場合は、6 トグルを操作できる状態に戻す
5. 保存に失敗した場合は、切り替えたスイッチの表示を切り替える前の値に戻し、toast でエラーを表示して、6 トグルを操作できる状態に戻す（IN-003-6）

## 通知配送フロー

1. タスク作成・変更（Firestore トリガー）、コラボ調整の作成・回答（Cloud Functions）、または開始前リマインダー（毎分の定期実行）が発火する
2. `teams/{teamId}/discord/config` を読み、該当トグルを確認する（未設定はデフォルト有効、`false` のみスキップ）。タスク・コラボは共通ヘルパー `notifyDiscord` が `notifyOnTaskCreate` / `notifyOnTaskUpdate` / `notifyOnCollabCreate` / `notifyOnCollabResponse` を、開始前リマインダーは `scheduleReminders` が `notifyBefore1h` / `notifyBefore15min` を確認する
3. タスク作成・変更の通知は、送る内容が決まった後、送信の前に、処理済みの記録 `teams/{teamId}/discordNotifiedEvents/{記録の ID}` を、無いときだけ作る。すでにあれば（同じ記録の 2 回目）送らずに終える。作れなかったときは送らず、ログに残す（IN-003-5）
4. `channelId` 設定済みなら Bot API で、未設定かつ `webhookUrl` 設定済みなら Webhook で送信する。`notifyDiscord` は送信が確定した後に Embed を遅延生成する
5. 送信失敗はログに記録するのみで、本体処理は成功させる
6. スケジュールの作成・変更、チームの参加・退出・ロール変更・Kick は通知しない

## `/risukerugg` AI 会話フロー

1. リンク済みサーバーでユーザーが `/risukerugg message:<テキスト>` を実行する
2. Interactions Endpoint が署名検証後、Deferred Response（通常投稿）を即時返却し、AI 処理をバックグラウンドで実行する
3. `message` が「リセット」の場合はセッションを削除して完了する
4. guildId から config を照合してチームを特定する。未連携なら連携手順の案内を返す
5. セッション（`discord_sessions/{guildId}`）を取得し、30 分超過またはチーム変更があればリセットする
6. チームデータ（所属者・スケジュール・タスク・コラボ・タスクの状態・カテゴリ）を Admin SDK で取得し、ai カテゴリ共通のシステムプロンプトで Claude haiku を呼び出す。タスクは、未完了の状態のタスクを読み、締切の早い順に 30 件までを渡す（子には最上位タスクのタイトルを添える。Web の AI 相談と同じ）
7. 応答に `%%PROPOSAL%%` があれば、提案を**全件** `pendingProposals` として発行者 ID とともにセッションへ保存し、確認ボタン（登録する / 修正する / キャンセル）付きメッセージを送信する。`task_update` の変更前の値は、手順 6 のタスク一覧から引く。なければテキストで返信しセッションを更新する

## 提案確定・修正・キャンセルフロー

1. ボタンクリックを Interactions Endpoint が受け取り、Deferred Update で応答してバックグラウンド処理する
2. 「登録する」「修正する」は発行者本人か検証する（本人以外は拒否メッセージ）
3. **登録する**: 保存済み提案を Zod で全件再検証し（1 件でも無効なら全件拒否）、種別に応じてスケジュール / タスク / コラボの登録またはタスクの部分更新（`task_update`）を**全件** Admin SDK で実行（表示名 → UID、状態名 → 状態 ID を解決）。全件分の完了メッセージを送りセッションを削除する。削除に失敗したら、ログに残し、完了メッセージに、もう一度押すと重複する旨とキャンセルの案内を添える（IN-020-3）
   - 提案に `task` か `task_update` があれば、先に押した人を所属者と照合する（IN-015-3）。照合できない、またはメンバーでなければ、理由を返して 1 件も登録せず、セッションを残す
   - `task` / `task_update` は、タスクの操作層を、照合した所属者の UID・`source: discord` で実行する（項目の対応は Web の AI 相談と同じ）
   - 途中の提案が失敗したら（操作層の失敗、またはそれ以外のエラー）、そこで止める。それより前に登録した提案は取り消さない。登録できた分の完了メッセージ・失敗の理由・残りの件数をまとめて返し、セッションの `pendingProposals` を失敗した提案とそれより後の提案だけにする。セッションの更新に失敗したら、再登録の代わりにキャンセルを案内する（IN-020-3）
4. **修正する**: `pendingProposals` のみ破棄して会話履歴を保持し、修正点を尋ねるメッセージを返す。ユーザーは次の `/risukerugg` で修正指示を送る
5. **キャンセル**: セッションを削除し、キャンセルした旨を返す

## タスクのスレッド・要約フロー

1. タスクの変更の記録（`taskItemEvents`）が作成される。Firestore トリガーは、`seq` が 0 の記録だけで動く（`opId` の無い記録は 0 として扱う）
2. 記録が `item.parent_changed` で、付け替え前の親が無い（`before.parentId` が `null`。最上位だったタスクを別の親の下へ付け替えた）とき: 付け替えたタスクを読み、`discord` が `null` でなければ `null` にする（スレッドは Discord に残し、要約メッセージは書き換えない。IN-024-7）。タスクが存在しなければ何もしない。手順 3 以降の Discord への送信の成否によらず行う
3. 記録の `rootId` の最上位タスクを読む。存在しなければ何もしない（スレッドは Discord に残す）
4. 記録が、進め方から生成した最上位タスク自身の `item.created` で、`TaskItem.discord` が `null` のとき: 連携の設定を読み、Bot 連携済みで `briefThreadsEnabled` が `false` でなく、親チャンネル（`briefChannelId`、無ければ `channelId`）があれば、公開スレッドを作り、要約メッセージを投稿して `TaskItem.discord` に記録し、直下の子を `order` 順に 1 件ずつ、子タスクの通知として投稿する。要約メッセージの投稿に失敗したときは、`summaryMessageId` を `null` にして記録し、失敗をログに残す
5. 最上位タスクが `discord` を持つとき: 要約メッセージを現在の内容で書き換える。`summaryMessageId` が `null` のときは、要約メッセージをスレッドへ投稿し、成功したら `summaryMessageId` を記録する（失敗したらログに残し、次の同期でまた試す）。投稿に成功した後は、タスクを読み直し、IN-024-5 の (1)〜(3) のどれに当たるかで分ける（条件は IN-024-5）。(1) 記録する場合・(2) 上書きしない場合は手順 6 へ進む。(3) そのどちらでもない場合は、その最上位の同期を終える（手順 6 の通知も投稿しない）。記録が `item.parent_changed` のときは、付け替え前の親の最上位についても同じ処理を行う
6. 記録が `item.created` で、対象が `discord` を持つ最上位の直下の子のとき: その子の通知を投稿する
7. 手順 4〜6 で Discord へ新しく投稿する（スレッドの作成、要約メッセージの投稿し直し、子タスクの通知）前に、1 回の同期で 1 度だけ、処理済みの記録 `teams/{teamId}/discordSyncedEvents/{記録の ID}` を、無いときだけ作る。すでにあれば（同じ記録の 2 回目）、投稿せずに終える。作れなかったときは投稿せず、ログに残す（IN-024-6）
8. Discord への送信の失敗はログに記録するのみで、タスクの処理は成功させる

## 完了ボタンフロー

1. 所属者が、子タスクの通知の「完了」を押す。Interactions Endpoint は署名検証後、無言の受け取り応答（Deferred Update）を返し、以降をバックグラウンドで処理する
2. `custom_id` の teamId の連携設定の `guildId` が、押されたサーバーと一致することを確認する。一致しなければ拒否する
3. タスクを読む。無ければ「タスクが見つかりません」を返す。すでに完了の状態なら、何もせずに終わる
4. 押した人を所属者と照合する（IN-015-3）。照合できなければ拒否する
5. 操作層を、照合した所属者の UID とロールで実行し、タスクを完了の状態（`order` が最小のもの）にする。権限が無ければ拒否し、元メッセージは変えない
6. 成功したら、元メッセージを「【タイトル】完了しました」に書き換えてボタンを外す。要約の更新は、記録された変更をきっかけに「タスクのスレッド・要約フロー」が行う

## 接続解除フロー

1. メンバーが設定画面の「登録を解除する」を押し、確認ダイアログで実行を承認する
2. `POST /api/discord/disconnect-guild`（メンバー認証）が Discord 側を一括クリーンアップする: ギルドコマンド削除 → Bot 退出 → `discord_sessions/{guildId}` 削除（いずれも best-effort。失敗しても続行）
3. 最後に `teams/{teamId}/discord/config` を削除する
4. 設定画面は未接続状態（Webhook 設定＋招待ボタン）に戻る
