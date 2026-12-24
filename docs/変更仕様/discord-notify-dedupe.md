# Discord のタスク通知・ダイジェストを重ねて送らず、要約の記録で外した discord を戻さない 変更仕様

**作成日**: 2026-12-25
**状態**: 仕様 PR（Issue #510・#549・#560）
**正本**: `docs/仕様・計画/integration/requirements.md`（IN-003-5・IN-024-5・IN-027-3）、`docs/仕様・計画/integration/flows.md`（通知配送フロー、タスクのスレッド・要約フロー）、`docs/仕様・計画/integration/model.md`

## 変更名

Discord のタスク通知・朝ダイジェストの重複送信の防止と、要約の `summaryMessageId` の記録の条件付け（discord-notify-dedupe）

## 目的

同じ変更の記録やスケジューラーの起動がまれに 2 回届くと、配信者の Discord に同じタスク通知・朝ダイジェスト・締切前リマインドが 2 通届く。また、要約の投稿し直しと付け替えが重なると、付け替えたタスクに外したはずの `discord` が戻る。どちらも起きないようにする。

## 決定事項

| 項目                                   | 決定                                                                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| タスク作成・変更の通知の重複           | 防ぐ。送信の前に処理済みの記録を作り、2 回目は送らない                                                                                                 |
| 処理済みの記録の置き場所               | トリガーごとに別のコレクション（`discordNotifiedEvents`）。同期の `discordSyncedEvents` は変えない                                                     |
| 処理済みの記録を作れなかったとき       | 送らず、ログに残す（IN-024-6 と同じ）                                                                                                                  |
| 記録を作った後の送信の失敗             | 同じ記録の 2 回目でも送り直さない（IN-024-6 と同じ）                                                                                                   |
| 朝ダイジェスト・締切前リマインドの重複 | 防ぐ。チームごと・起動の予定時刻ごとに処理済みの記録（`discordDigestRuns`）を作る                                                                      |
| 要約の投稿し直し後の記録               | トランザクションで読み直し、`discord` が同じスレッドで `summaryMessageId` が `null` のときだけ `summaryMessageId` を書く。`discord` 全体は上書きしない |

## 対象範囲

- 含む:
  - `notifyTaskItemEvent`（タスク作成通知・タスク変更通知。IN-003-1・IN-003-2）の、同じ変更の記録が 2 回届いたときの扱い
  - `taskItemDigest`（朝ダイジェスト・締切前リマインド。IN-027・IN-028）の、同じ予定時刻の起動が 2 回届いたときの扱い
  - `onTaskItemEventSyncDiscord` の、要約メッセージを投稿し直した後の `TaskItem.discord` への記録（IN-024-5）
  - `functions/src` に旧ロール名「オーナー」のコメントが残っていないことの確認（Issue #560。該当ファイル `functions/src/teams/dissolveTeam.ts` はチームの解散の削除で無くなっており、直す箇所は無い。AC-17 で確かめるだけ）
- 含まない:
  - コラボ調整の通知（`createCollabSessionDraft`・`respondToCollab`）。Callable の中で送るので、トリガーの重複配信は起きない
  - 開始前リマインダー（`scheduleReminders`。IN-003-3）の重複起動。別 Issue（#704）で扱う
  - 処理済みの記録の削除・保存期間。削除しない（`discordSyncedEvents` と同じ）
  - 別々の操作の記録がほぼ同時に届き、要約が 2 件投稿される件（Issue #511）。今回は、後から届いた記録で `summaryMessageId` を上書きしないことだけを決める
  - 進め方から生成した親の作成直後、スレッドの作成（`item.created` の同期）より先に付け替えが行われた場合の `discord` の記録（`docs/変更仕様/discord-reparent-clear-thread.md` の「含まない」のまま）
  - `notifyDiscord`（`functions/src/discord/notifyDiscord.ts`）の変更。引数も動きも変えない
  - `firestore.rules` の変更

## 仕様書変更箇所

- 仕様変更の有無: あり
- `integration/requirements.md`:
  - IN-003-5 を足した（タスク作成通知・タスク変更通知は、同じ変更の記録が 2 回届いても 1 通だけ送る）
  - IN-024-5 に、投稿し直した後に `summaryMessageId` を記録する条件を足した
  - IN-027-3 を足した（朝ダイジェスト・締切前リマインドは、同じ予定時刻の起動が 2 回届いても 1 回だけ送る）
- `integration/flows.md`:
  - 通知配送フロー: 手順 3（タスク作成・変更の通知の処理済みの記録）を足し、以降を 4〜6 に送った
  - タスクのスレッド・要約フロー: 手順 5 に、`summaryMessageId` を記録する条件を足した
- `integration/model.md`: 「タスク通知の処理済みの記録」（`teams/{teamId}/discordNotifiedEvents/{eventId}`）、「ダイジェストの処理済みの記録」（`teams/{teamId}/discordDigestRuns/{runId}`）と、そのアクセス制御を足した
- 共通用語: 変更なし

## 設計

- データモデル:
  - `teams/{teamId}/discordNotifiedEvents/{eventId}` を新設。ドキュメント ID は変更の記録（`taskItemEvents`）のドキュメント ID。項目は `createdAt`（サーバー時刻）だけ
  - `teams/{teamId}/discordDigestRuns/{runId}` を新設。ドキュメント ID は起動の予定時刻（`event.scheduleTime`）を JST の `yyyy-MM-ddTHH` にした文字列（例: `2026-12-10T09`）。項目は `createdAt`（サーバー時刻）だけ
  - どちらも Functions（Admin SDK）だけが書く。削除しない。既存データの移行は不要
  - `TaskItem.discord`: 項目の追加なし。型（`src/types/`）の変更なし
- アクセス制御: `firestore.rules` は変更なし（`teams/{teamId}` 配下に一致する規則が無いコレクションは、クライアントから読み書きできない。`discordSyncedEvents` と同じ）
- インデックス: 変更なし（どれもドキュメントのパスで読み書きする）
- 処理の流れ:
  - 共通（`functions/src/discord/claimOnce.ts` を新設）: `claimOnce(docPath: string): Promise<boolean>`。`db.doc(docPath).create({ createdAt: FieldValue.serverTimestamp() })` を行い、作れたら `true`、すでにある（エラーの `code` が 6）なら info ログを残して `false`、それ以外の失敗は例外を投げる。`functions/src/taskItems/discordSync.ts` の `claimEvent`（107-119 行）を移したもので、`discordSync.ts` は `claimOnce('teams/{teamId}/discordSyncedEvents/{eventId}')` を呼ぶ形に変える（動きは変えない）
  - タスク作成・変更の通知（`functions/src/notifications/taskItemNotifications.ts`）:
    1. トリガーは変更の記録のドキュメント ID（`event.params.eventId`）を `notifyTaskItemOperation(teamId, eventId, record)` に渡す
    2. `seq` が 0 でない記録、Discord からの作成（`source` が `discord`）は、今どおり何もせずに終える（処理済みの記録を作らない）
    3. `notifyDiscord` に渡す `buildEmbed` の中で、`buildNoticeEmbed` が Embed を返した後に `claimOnce('teams/{teamId}/discordNotifiedEvents/{eventId}')` を呼ぶ。`true` ならその Embed を返す（送る）。`false` なら `null` を返す（送らない）
    4. 手順 3 の位置により、送信先が無い・トグルが `false`・通知する変更が無い・対象のタスクが削除済み、のどれかで送らない記録では、処理済みの記録を作らない
    5. `claimOnce` が例外を投げたら、今ある `try`/`catch`（254-262 行）が warn ログに残し、送らない。トリガーは例外を投げない
    6. 処理済みの記録を作った後で送信に失敗しても、記録は消さない。同じ記録の 2 回目では送らない
  - 朝ダイジェスト・締切前リマインド（`functions/src/taskItems/taskItemDigest.ts` の `runTaskItemDigest`）:
    1. チームごとの判定（`guildId` あり、`digestEnabled` が `false` でない、`digestTime` の時が一致、送信先あり）は今どおり
    2. 判定を通ったチームについて、`sendTeamDigest` を呼ぶ前に、今ある `try` の中で `claimOnce('teams/{teamId}/discordDigestRuns/{runId}')` を呼ぶ。`runId` は `now`（予定時刻）から作る。`false` ならそのチームを飛ばす
    3. 処理済みの記録は、投稿する内容が無かった（ダイジェストもリマインドも 0 件）ときも作る（1 チーム 1 起動で 1 件）。判定を通らなかったチームでは作らない
    4. `claimOnce` が例外を投げたら、今ある `catch` が warn ログに残し、そのチームには送らず、ほかのチームの処理を続ける
    5. 処理済みの記録を作った後で送信に失敗しても、記録は消さない。同じ予定時刻の 2 回目では送らない
    6. `runId` を作る関数（`now` → JST の `yyyy-MM-ddTHH`）は `functions/src/discord/dates.ts` に足す
  - 要約の投稿し直し後の記録（`functions/src/taskItems/discordSync.ts` の `syncRoot`。今の 211-213 行）:
    1. `summaryMessageId` が `null` の最上位で、要約メッセージを投稿し、メッセージの ID を得る（今どおり。投稿の前の処理済みの記録も今どおり）
    2. 投稿に成功したら、`db.runTransaction` の中で最上位タスクを読み直し、今の `discord` で次のどれかに分ける
       - (a) `discord` があり、`threadId` が手順 1 で投稿したスレッドと同じで、`summaryMessageId` が `null`（未設定を含む）: `discord.summaryMessageId` だけを更新する（`threadId`・`channelId`・`updatedAt`・`updatedBy` は書かない）
       - (b) `discord` があり、`threadId` が同じで、`summaryMessageId` がすでにある: 書かない
       - (c) それ以外（タスクが無い、`discord` が `null`、`threadId` が違う）: 書かない。info ログに残す
    3. (a)・(b) のときは、今どおり子タスクの通知（記録が直下の子の `item.created` のとき）へ進む。(c) のときは、この最上位の同期を終える（子タスクの通知を投稿しない）
    4. 投稿済みの要約メッセージは、(b)・(c) でも削除しない
    5. トランザクションの失敗は、今ある `syncTaskItemEvent` の `catch` が warn ログに残す。例外は投げない
    6. タスクが今も最上位か（`parentId`）は見ない。付け替えで `discord` を外す処理（IN-024-7）は記録の内容で判定して `null` を書くので、`discord` が `null` かどうかだけで足りる
- 再利用: `claimEvent`（`discordSync.ts`）を `claimOnce` として `functions/src/discord/` へ移して 3 か所で使う。新しく作るのは `claimOnce.ts` と、`dates.ts` の `runId` を作る関数だけ
- 互換性:
  - 1 回だけ届いたときの通知・ダイジェスト・リマインド・要約の内容と送信先は変わらない
  - 送る通知 1 通ごとに `discordNotifiedEvents` へ 1 件、ダイジェストの対象チーム 1 つにつき 1 日 1 件 `discordDigestRuns` へ書き込みが増える。送らない記録・対象でないチームでは増えない
  - 同じ日に `digestTime` を変えて別の時にもう一度対象になったチームには、今どおり 2 回目も送る（`runId` が時まで含むため）
  - 段階リリースは不要。デプロイ前に届いた記録には処理済みの記録が無いが、重複の判定は「あるとき送らない」だけなので影響しない

## 受入条件

| ID    | 入力・操作                                                                                                                                                                                          | 期待結果                                                                                                                             |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| AC-1  | 通知チャンネルがあるチームで、Web からのタスク作成の記録（`item.created`、同じ記録の ID）を通知のトリガーに 2 回渡す                                                                                | 通知の送信は 1 回だけ。`discordNotifiedEvents/{記録の ID}` が 1 件ある                                                               |
| AC-2  | タイトルの変更の記録（`item.title_changed`、同じ記録の ID）を 2 回渡す                                                                                                                              | 「タスクが更新されました」の送信は 1 回だけ                                                                                          |
| AC-3  | 記録の ID が違う 2 件の作成の記録を 1 回ずつ渡す                                                                                                                                                    | 通知は 2 通送られる                                                                                                                  |
| AC-4  | 次の記録を 1 件ずつ渡す: (a) 送信先（`channelId`・`webhookUrl`）が無いチーム (b) トグルが `false` (c) `source` が `discord` の作成 (d) カテゴリだけの変更 (e) 対象のタスクが削除済み (f) `seq` が 1 | どれも送信は 0 回で、`discordNotifiedEvents` にドキュメントが作られない                                                              |
| AC-5  | `discordNotifiedEvents` への作成が、すでにある以外の理由で失敗する状態で、作成の記録を渡す                                                                                                          | 送信は 0 回。warn ログが 1 件残る。`notifyTaskItemOperation` は例外を投げない                                                        |
| AC-6  | 1 回目の送信が例外で失敗した後、同じ記録の ID をもう一度渡す                                                                                                                                        | 2 回目は送信を行わない（送信の呼び出しは合計 1 回）                                                                                  |
| AC-7  | `discordSyncedEvents/{記録の ID}` がすでにある状態で、同じ記録の ID の作成の記録を通知のトリガーに渡す                                                                                              | 通知は 1 通送られる（同期の処理済みの記録は通知を止めない）                                                                          |
| AC-8  | `discordNotifiedEvents/{記録の ID}` がすでにある状態で、進め方から生成した親の `item.created`（同じ記録の ID）を同期（`syncTaskItemEvent`）に渡す                                                   | スレッドが 1 本作られ、要約が投稿される（通知の処理済みの記録は同期を止めない）                                                      |
| AC-9  | `channelId` が無く `webhookUrl` があるチームで、作成の記録（同じ記録の ID）を 2 回渡す                                                                                                              | Webhook への送信は 1 回だけ                                                                                                          |
| AC-10 | ダイジェストの対象チーム（今日が締切のタスク 1 件、1 日前のリマインド対象 1 件）で、同じ `now`（12/10 09:00 JST）の `runTaskItemDigest` を 2 回呼ぶ                                                 | ダイジェストの投稿は 1 件、リマインドの投稿は 1 件だけ。`discordDigestRuns/2026-12-10T09` が 1 件ある                                |
| AC-11 | AC-10 の後、`now` を 12/11 09:00 JST にして呼ぶ                                                                                                                                                     | ダイジェストがもう一度投稿される。`discordDigestRuns/2026-12-11T09` が作られる                                                       |
| AC-12 | `digestTime` の時が `now` と一致しないチーム、`digestEnabled` が `false` のチームで呼ぶ                                                                                                             | `discordDigestRuns` にドキュメントが作られない。投稿は 0 件                                                                          |
| AC-13 | 対象チームが 2 つあり、片方の `discordDigestRuns` への作成が、すでにある以外の理由で失敗する                                                                                                        | 失敗したチームへの投稿は 0 件で、warn ログが残る。もう片方のチームにはダイジェストが投稿される。`runTaskItemDigest` は例外を投げない |
| AC-14 | `summaryMessageId` が `null` の最上位 A の直下の子の `item.created` を同期に渡し、要約の投稿（`sendMessage`）の間に A の `discord` を `null` にする                                                 | 同期の後も A の `discord` は `null`。子タスクの通知は投稿されない（投稿は要約の 1 件だけ）。例外を投げない                           |
| AC-15 | `summaryMessageId` が `null` の最上位 A の配下の記録を同期に渡す（競合なし）                                                                                                                        | A の `discord.summaryMessageId` に投稿した要約の ID が入る。`threadId`・`channelId`・`updatedAt`・`updatedBy` は同期の前と同じ       |
| AC-16 | AC-14 と同じ操作で、要約の投稿の間に A の `discord.summaryMessageId` を別の値（`sumX`）にする（`threadId` は同じ）                                                                                  | 同期の後も `summaryMessageId` は `sumX`。子タスクの通知は 1 件投稿される                                                             |
| AC-17 | `functions/src` を「オーナー」で検索する                                                                                                                                                            | 一致が 0 件。`functions/src/teams/dissolveTeam.ts` は存在しない                                                                      |

## 影響ファイル（想定）

- `functions/src/discord/claimOnce.ts`（新設）、`functions/src/discord/dates.ts`
- `functions/src/notifications/taskItemNotifications.ts`
- `functions/src/taskItems/taskItemDigest.ts`、`functions/src/taskItems/discordSync.ts`
- `tests/unit/taskItems/taskItemNotifications.test.ts`、`tests/unit/taskItems/taskItemDigest.test.ts`、`tests/unit/taskItems/discordSync.test.ts`（インメモリの `db` に `create`・`runTransaction` を足す）

## 制約・注意

- 外部サービス: Discord への送信の失敗はログに残すだけで、タスクの処理を失敗させない（IN-005・IN-029）。変わらない。処理済みの記録を作った後の送信の失敗は送り直さない（どのトリガーも再試行を設定していないので、今も届き直しで救われることを当てにしていない）
- JST: `discordDigestRuns` のドキュメント ID は JST の日付と時（NFR-010）
- 権限・プラン制限: 変更なし
- `firestore.rules` に `teams/{teamId}` 配下をまとめて許可する規則を足すと、処理済みの記録がクライアントから読み書きできるようになる。足さない

## 根拠・仮定

- Issue の根拠:
  - #510 本文「処理済みの記録の仕組みを、通知トリガーにも使うか決める（同じコレクションを共有するなら…トリガーごとに分ける必要がある）」、コメント「朝ダイジェスト・締切前リマインドも…この Issue の対応時に合わせて扱いを決める」
  - #549 本文「想定される対応」の 2 案
  - #560 本文。該当ファイルは `133550f`（チームの解散の削除）で削除済みで、`functions/src` を「オーナー」で検索して 0 件を確かめた
- 現行の挙動の根拠:
  - 通知のトリガーは記録の ID を使わず、処理済みの判定が無い: `functions/src/notifications/taskItemNotifications.ts:245-263`・`:266-276`
  - `notifyDiscord` は送信先・トグルを確かめた後に `buildEmbed` を呼び、`null` なら送らない: `functions/src/discord/notifyDiscord.ts:29-45`
  - ダイジェストは送信済みの判定が無い: `functions/src/taskItems/taskItemDigest.ts:116-138`・`:141-151`
  - 同期の処理済みの記録: `functions/src/taskItems/discordSync.ts:107-119`
  - 要約の投稿し直し後、先に読んだ `link` で `discord` 全体を書く: `functions/src/taskItems/discordSync.ts:211-213`。付け替えで `null` を書く: `:233-249`・`:272`
  - どのトリガーも `retry` を設定していない（`retry: true` は `functions/src/videoRequests/taskItemCleanup.ts:66` だけ）
  - `firestore.rules` の `teams/{teamId}` 配下は、コレクションごとの `match` だけ（`firestore.rules:147-296`）
- 比較した案と採用理由:
  - 通知の重複: 「受け入れる」は不採用。同じ記録を受ける同期は重複を防ぐと決めてあり（IN-024-6）、同じチャンネルに届く通知だけ重複を残す理由が無い。増えるのは送る通知 1 通につき書き込み 1 回
  - 置き場所: `discordSyncedEvents` を共有して ID に接頭辞を付ける案は不採用。既存のドキュメント ID の形（記録の ID そのまま）を変えずに済む別コレクションにした
  - 記録を作る位置: トリガーの先頭で作る案は不採用。Discord 未連携・通知 OFF のチームでも毎回書き込みが増える。`buildEmbed` の中なら送る通知だけに限れ、`notifyDiscord` も変えずに済む
  - ダイジェストの重複: 「受け入れる」は不採用。リマインドは担当者へのメンションを伴い、2 通届くと通知が 2 回鳴る。増えるのは 1 チーム 1 日 1 回の書き込み
  - ダイジェストの記録の ID: JST の日付だけにする案は不採用。同じ日に `digestTime` を変えたチームへ 2 回目を送らなくなり、今の動きが変わる。重複起動を防ぐ目的には予定時刻（時まで）で足りる
  - #549: フィールドパスの更新だけ（トランザクションなし）の案は不採用。`discord` が `null` のタスクに `discord.summaryMessageId` を更新すると `discord` が作り直され、条件を付けるには読み直しが要る。ドキュメントの更新時刻を前提条件にする案は、無関係な編集（タイトルの変更など）でも失敗して要約が記録されないので不採用
- 置いた仮定:
  - 処理済みの記録は削除しない。`discordNotifiedEvents` は送った通知の数だけ増えるが、変更の記録（`taskItemEvents`。削除しない）より少ない
  - Issue #560 は直す箇所が無いので、実装 PR では AC-17 の確認だけで閉じる

## 用語追加候補

なし。「タスク通知の処理済みの記録」「ダイジェストの処理済みの記録」は `integration/model.md` の節名で、画面にも会話にも出ない。既存の「Discord 同期の処理済みの記録」も共通用語に無い。
