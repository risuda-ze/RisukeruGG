# ブリーフ機能・旧タスク機能の新タスク構造への置き換え 変更仕様

**作成日**: 2026-12-06
**更新日**: 2026-12-10
**状態**: 人の決定（2026-12-10）を反映済み。仮決定 1〜37 は採用済み。仮決定 38〜44 と未決 4・6 は確認待ち。実装は未着手
**確認した develop**: `a44bda7`（#265 PR B・C のマージ後）。完了した新タスクの自動削除にかかわる部分は `c724027`
**Issue**: #266（v0.2.4 フェーズ 6。#318）

## 変更名

ブリーフ機能（ブリーフ・工程）と、旧タスク機能（`tasks`）につながる処理の、新タスク構造（`taskItems`）への置き換え（`briefs-to-task-items`）

## 目的

所属者が、動画 1 本の作業も単発の作業も、新タスク構造（親タスク・子タスク・単発タスク）だけで進められるようにする。そのために次の 2 つを行う。

- ブリーフ・工程だけが持っている機能（Discord のスレッド・完了ボタン・朝ダイジェスト・締切前リマインド、担当している作業の一覧、スタッフによる担当分の完了）を新タスクに付ける
- 旧タスク（`tasks`）に読み書きしている他機能（AI、ダッシュボード、Discord `/risukerugg`、動画依頼、作成・変更の通知）を、新タスクへ付け替える

旧機能と新機能を並行では動かさない。#266 の後に残るのは、既存データの移行と旧画面・旧コードの削除（#267）だけにする。#266 と #267 は同じリリース（v0.2.4）で出す。

前提は [task-items-gantt.md](./task-items-gantt.md)（ブリーフは親タスク、工程は子タスクになる。進め方からの一括生成 `generateTaskItemsFromPlaybook` は実装済み）。

## 対象範囲

- 含む
  - スタッフの権限: 自分が担当者で、子を持たないタスクの状態の変更（rules・操作層・タスク詳細ドロワー）
  - 全タスクの表形式の一覧画面（`/gantt/list`）と、`/team/{uid}` の「担当中の工程」の新タスクへの切り替え
  - ダッシュボード: タスク完了率・統計カード・タスクボードのプレビュー（`TaskBoardPreview`）を新タスクだけで出す
  - AI 相談（Web）: コンテキストと、提案 `task` / `task_update` の書き込み先を新タスクにする。プロンプトの版を上げる
  - Discord `/risukerugg`: コンテキストと、タスクの登録・更新の書き込み先を新タスクにする。操作した人を所属者と照合し、画面と同じ権限で判定する
  - 通知チャンネル向けのタスク作成・変更通知（IN-003-1 / IN-003-2）を新タスクに付け替える。1 操作で 1 通にまとめる
  - 動画依頼（`functions/src/videoRequests/*`、納品の受け口）が作る・動かすタスクを新タスクにする
  - Discord 連携: 進め方から生成した親タスクのスレッドと要約、子タスクの通知と完了ボタン、朝ダイジェスト、締切前リマインド、リマインドの日の設定。旧ブリーフの Discord 連携（スレッド・ボタン・ダイジェスト・リマインド）は同じ PR で止める
  - AI 能力レジストリの文言（「ブリーフ」「工程」）の修正
  - 完了した新タスクの自動削除（完了から 7 日。定期実行）
  - 上記に合わせた正本仕様・共通用語の同期
- 含まない
  - 既存データ（`tasks`、`briefs`、`steps`）の移行、旧画面（`/tasks`、`/briefs`）と旧コード・旧コレクションの rules・索引の削除（#267）
  - 進め方の型・リポジトリ・編集画面（`/briefs/playbooks`）の移設と、廃止する項目（先行工程・必要情報・見出し項目・リマインド日数など）の入力欄の削除（#267。仮決定 31）
  - LIGHT の月次のタスク作成数に新タスクを数えること（決定済み。#266 では対応しない）
  - 新タスクのコメント機能（#246 の結論で「付けない」。[comment-policy.md](./comment-policy.md) の決定 8）
  - 着手可能通知、着手ボタン、入力待ちの表示・催促、先行工程による自動遷移（廃止が決定済み。task-items-gantt.md の「廃止する機能」）
  - 進め方の対話による引き出し（C-2）、運用からの学習提案（C-3）の実装
  - Discord からのスケジュール・コラボの登録の権限（現行のまま。決定済み）

### 旧 `tasks`・旧ブリーフと共有している処理の線引き

| 処理                                                                                                                | 現状                                                                                                             | #266 での扱い                                                                                                                 | PR  |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --- |
| 朝ダイジェスト・締切前リマインド（`functions/src/briefs/briefDigest.ts`）                                           | ブリーフ・工程だけを読む                                                                                         | 新タスク用の定期実行に置き換える。旧の関数は export を外して止める                                                            | I   |
| ブリーフのスレッド・要約・着手可能通知（`functions/src/briefs/discordTriggers.ts`）                                 | ブリーフ・工程のトリガー                                                                                         | 新タスク用のトリガーに置き換える。旧のトリガーは export を外して止める                                                        | H   |
| Discord のボタンの受け口（`src/app/api/discord/interactions/route.ts`）                                             | `step_done` / `step_start`（工程）、提案の確定、動画の納品を `custom_id` で振り分ける                            | 新タスクの完了ボタン（`item_done`）を足す。`step_done` / `step_start` は、連携が終了した旨を返すだけにする（仮決定 22）       | H   |
| Discord の送信・メンション解決（`functions/src/discord/*`）                                                         | ブリーフ・動画依頼・通知が共有                                                                                   | そのまま使う                                                                                                                  | —   |
| 日付の表示・日数差、連携設定と所属者の読み込み（`functions/src/briefs/summary.ts`・`discordSync.ts` の関数）        | ブリーフ用のファイルにある                                                                                       | 新タスク用の関数が使う分を `functions/src/discord/` へ移す（仮決定 30）                                                       | H   |
| 退出・Kick・アカウント削除時の担当外し（`functions/src/lib/assignedTasks.ts`）                                      | `tasks` と `taskItems` の両方を処理済み                                                                          | 変更なし                                                                                                                      | —   |
| カテゴリ削除・状態削除（`src/lib/repositories/categories.ts`・`taskStatuses.ts`）                                   | `tasks` と `taskItems` の両方を処理済み                                                                          | 変更なし                                                                                                                      | —   |
| AI のコンテキスト・提案（`src/lib/ai/systemPrompt.ts`、`AIChatPage.tsx`）                                           | 旧 `tasks` を読み、`createTask`（Function）/ `updateTask` で旧 `tasks` に書く                                    | 新タスクを読み、操作層で新タスクに書く。旧 `tasks` は読まない                                                                 | D   |
| `/risukerugg`（`handleRisukerugg.ts`、`handleButtonClick.ts`、`register/registerTask.ts`・`registerTaskUpdate.ts`） | 旧 `tasks` を 50 件読み、Admin SDK で旧 `tasks` に直接書く。作成者・最終更新者は `'discord-bot'`。ロールは見ない | 新タスクを読み、操作層（Admin SDK のポート）で新タスクに書く。操作した人を所属者と照合する                                    | E   |
| タスク作成・変更の Discord 通知（`functions/src/notifications/taskDiscordNotifications.ts`）                        | 旧 `tasks` の作成・更新トリガー                                                                                  | 新タスクの変更の記録（`taskItemEvents`）のトリガーに置き換える。旧 `tasks` の作成・変更は通知しなくなる                       | F   |
| 動画依頼（`functions/src/videoRequests/*`、`handlers/handleVideoDelivery.ts`）                                      | 旧 `tasks` に動画のタスクとサムネのタスクを作り、状態・タイトル・説明・締切を更新する                            | 新タスク（単発タスク）を作り、同じ内容を更新する                                                                              | G   |
| タスクの削除に伴う動画依頼の片付け（`functions/src/tasks/deleteTask.ts`）                                           | 旧タスクの削除と同じトランザクションで、動画依頼・サムネのタスクを片付ける                                       | 新タスクの削除をきっかけにするトリガーを足す（仮決定 17）。旧の Function は変えない                                           | G   |
| 完了タスクの自動削除（`functions/src/tasks/deleteCompletedTasks.ts`）                                               | 完了から 7 日たった旧 `tasks` と、その動画依頼を削除する                                                         | 旧の Function は変えない（削除は #267）。新タスクには、同じ時刻・同じ保持期間（7 日）の定期実行を別に足す（「処理の流れ」13） | J   |
| LIGHT の月次のタスク作成数（`functions/src/tasks/createTask.ts`）                                                   | 旧 `tasks` を `createTask` で作るときだけ数える                                                                  | 変更なし。付け替え後は、旧タスク画面（`/tasks`）からの作成にしか効かない                                                      | —   |
| ダッシュボード（`dashboard/page.tsx`、`TaskBoardPreview.tsx`）                                                      | 旧 `tasks` を購読し、完了率・統計カード 2 枚・プレビューに使う                                                   | 新タスクだけを読む。旧 `tasks` は購読しない                                                                                   | C   |
| タスク詳細モーダルの「AIに相談」（`src/components/kanban/TaskDetailModal.tsx`）                                     | 旧タスクをピン留めして `/chat` へ移る                                                                            | 旧モーダルからボタンを外し、新タスクの詳細ドロワーに移す（仮決定 12）                                                         | D   |

## 置き換え対象の一覧

現行の機能と、新タスクでの扱い。「#267」は、#266 では変えず、#267 で削除するもの。

| 機能                                               | 現行のファイル                                                                                                                                                                     | 新タスクでの扱い                                                                                          | 実装 PR |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------- |
| ブリーフ一覧・1枚紙・工程パネル                    | `src/app/(protected)/briefs/page.tsx`・`[id]/page.tsx`、`src/components/briefs/*`（`PlaybookEditor.tsx` を除く）                                                                   | ガントチャートとタスク詳細ドロワー（実装済み）。旧画面は #267                                             | —       |
| タスク管理（カンバン）                             | `src/app/(protected)/tasks/page.tsx`、`src/components/kanban/*`                                                                                                                    | ガントチャートと一覧（`/gantt/list`）。旧画面は #267                                                      | C       |
| 自分の工程                                         | `src/app/(protected)/briefs/mine/page.tsx`、`src/lib/briefs/assignedSteps.ts`                                                                                                      | 専用の画面は作らない。一覧の担当者での絞り込みと、`/team/{uid}` で見る（仮決定 2）                        | C       |
| 所属者詳細の「担当中の工程」                       | `src/app/(protected)/team/[uid]/page.tsx`（`useBriefsStore`・`selectAssignedSteps`・`StepStatusBadge`）                                                                            | 「担当中のタスク」に切り替える                                                                            | C       |
| ブリーフの作成（進め方から工程を生成）             | `src/lib/briefs/generate.ts`、`operations/index.ts` の `createBrief`、`NewBriefModal.tsx`                                                                                          | 進め方からの生成（実装済み。`generateTaskItemsFromPlaybook`）                                             | —       |
| スタッフによる担当工程の完了・状態変更             | `src/lib/briefs/operations/index.ts`、`firestore.rules` の `steps`                                                                                                                 | 自分が担当者で子を持たないタスクの状態の変更                                                              | A       |
| スタッフによるブリーフの作成、自作ブリーフの編集   | 同上、`firestore.rules` の `briefs`                                                                                                                                                | 廃止（決定済み。作成・編集・削除はメンバーのみ）                                                          | —       |
| 操作層                                             | `src/lib/briefs/operations/*`、`src/lib/repositories/briefs.ts`・`briefsAdmin.ts`、`src/hooks/useBriefOps.ts`、`src/stores/briefs.ts`                                              | `src/lib/taskItems/operations`（実装済み）。Admin SDK 用のポートと、操作のまとまりの印（`opId`）を足す    | B       |
| スレッドの作成と要約メッセージ                     | `functions/src/briefs/discordTriggers.ts`（`onBriefCreatedSyncDiscord`・`onBriefUpdatedSyncDiscord`・`onStepWrittenSyncDiscord`）、`discordSync.ts`、`summary.ts`                  | 進め方から生成した親タスクに作る                                                                          | H       |
| 着手可能通知（完了・着手・Web で開く）             | `discordSync.ts` の `postStepReadyNotification`・`refreshStepMessage`、`summary.ts`                                                                                                | 着手可能通知と着手ボタンは廃止。完了ボタンは子タスクの通知と締切前リマインドに付ける                      | H・I    |
| 工程ボタンの処理                                   | `src/app/api/discord/interactions/route.ts`、`handlers/handleStepButton.ts`                                                                                                        | 完了ボタン `item_done`。押した人を所属者と照合し、画面と同じ権限で実行する                                | H       |
| 朝ダイジェスト                                     | `functions/src/briefs/briefDigest.ts`、`digest.ts`                                                                                                                                 | 新タスクのダイジェストに置き換える。「入力待ち」の節は廃止                                                | I       |
| 締切前リマインド                                   | 同上（`selectReminderTargets`・`buildReminderMessage`）。日数は工程ごとの `reminderDaysBefore`                                                                                     | チームの設定（当日・1 日前・3 日前。複数選択）で送る                                                      | I       |
| Discord 連携の設定                                 | `src/components/team/DiscordBriefSettings.tsx`、`src/app/api/discord/update-brief-settings/route.ts`、`get-config/route.ts`、`src/types/entities.ts` の `briefThreadsEnabled` ほか | 既存の項目は名前と保存先を変えない（仮決定 14）。リマインドの日（`taskReminderDays`）を足し、文言を改める | H・I    |
| 工程コメント                                       | `StepPanel.tsx`、`firestore.rules` の `comments`、`scripts/check-step-comment-rules.mjs`                                                                                           | 付けない（決定済み）。旧は #267                                                                           | —       |
| 差分（変更の記録）                                 | `briefEvents`                                                                                                                                                                      | `taskItemEvents`（実装済み）。`source` に `discord`・`ai`・`system` を使い始める                          | B       |
| ダッシュボードのタスク完了率・統計・プレビュー     | `src/app/(protected)/dashboard/page.tsx`、`src/components/dashboard/TaskBoardPreview.tsx`                                                                                          | 新タスクだけで出す                                                                                        | C       |
| AI 相談のタスクの登録・更新・照会                  | `src/lib/ai/systemPrompt.ts`、`src/components/ai/AIChatPage.tsx`、`src/lib/repositories/tasks.ts` の `createTask` / `updateTask`                                                   | 新タスクを読み、操作層で書く                                                                              | D       |
| Discord `/risukerugg` のタスクの登録・更新・照会   | `handlers/handleRisukerugg.ts`・`handleButtonClick.ts`、`register/registerTask.ts`・`registerTaskUpdate.ts`、`discordFollowUp.ts`                                                  | 新タスクを読み、操作層で書く。操作した人を照合する                                                        | E       |
| タスク作成・変更の通知                             | `functions/src/notifications/taskDiscordNotifications.ts`（`notifyTaskCreated`・`notifyTaskUpdated`）                                                                              | 新タスクの変更の記録をきっかけに、1 操作 1 通で送る                                                       | F       |
| 動画依頼のタスク                                   | `functions/src/videoRequests/videoRequests.ts`・`integratedDiscord.ts`、`handlers/handleVideoDelivery.ts`、`functions/src/tasks/deleteTask.ts`                                     | 新タスク（単発タスク）にする                                                                              | G       |
| 完了タスクの自動削除                               | `functions/src/tasks/deleteCompletedTasks.ts`                                                                                                                                      | 完了から 7 日たった新タスクを、最上位タスクと配下の単位で削除する定期実行を足す。旧の Function は #267    | J       |
| AI 能力レジストリの予定の能力                      | `src/lib/ai/capabilities/registry.ts`（`playbook_elicitation`・`playbook_learning`・`report_interpretation` の説明文）                                                             | 説明文の「ブリーフ」「工程」を「親タスク」「子タスク」に改める                                            | I       |
| 進め方の設定                                       | `src/app/(protected)/briefs/playbooks/page.tsx`、`PlaybookEditor.tsx`、`src/lib/repositories/playbooks.ts`、`src/types/briefs.ts`・`src/lib/validations/briefs.ts` の進め方の定義  | そのまま使う。移設は #267（仮決定 31）                                                                    | —       |
| ナビゲーション「タスク管理」「タスク管理 v2（β）」 | `src/components/layout/Sidebar.tsx`、`MobileToolbar.tsx`                                                                                                                           | #267                                                                                                      | —       |
| ルールの検査                                       | `scripts/check-role-rules.mjs`（ブリーフ・工程の部分）                                                                                                                             | 旧は #267。新タスクは `scripts/check-task-item-rules.mjs` に足す                                          | A       |

## 仕様書変更箇所

- 参照
  - `docs/仕様・計画/team/model.md` の「権限」の表・「共通フィールド」、`team/requirements.md` の TE-005・TE-012・TE-017-2・TE-021・TE-025
  - `docs/仕様・計画/task/*`（TA-024、TA-032〜TA-050、TaskItem、TaskItemEvent）
  - `docs/仕様・計画/integration/requirements.md` の IN-003、IN-013、IN-015、IN-018〜IN-020、IN-023〜IN-029
  - `docs/仕様・計画/ai/requirements.md` の AI-009、AI-013、AI-017〜AI-019、AI-021
  - `docs/仕様・計画/video-request/*`（VR-001〜VR-004）
  - `docs/仕様・計画/production/*`（ブリーフ・工程。#267 まで現行のまま残す）
  - `docs/仕様・計画/plan/requirements.md` の PL-002
- 仕様変更の有無: あり
- 仕様の PR で更新した正本（決定済みの分だけ。仮決定 32）。正本を実装より先に更新しているため、該当の実装 PR がマージされるまで実装と食い違う（スタッフの状態の変更は PR A、Discord からの操作の照合は PR E・H）
  - `team/requirements.md`: TE-005・TE-021（スタッフは、自分が担当者で子を持たない新タスクの状態を変更できる）、TE-025（Discord からの新タスクの操作は、所属者と照合して画面と同じ権限で判定する。「それ以外の Discord 由来の操作」に残していた旧ブリーフの工程ボタンは、PR H で外した）
  - `team/model.md`: 「ロール定義」のスタッフの行、「権限」の表の新タスク・新タスクの変更の記録の行と、その下の注記（Discord 由来の操作、スタッフの状態の変更を確認する場所）、「共通フィールド」の `createdBy` の行、`updatedBy` の表の `'discord-bot'` の行
  - `team/README.md`: 用語のスタッフの説明
  - `task/requirements.md`: TA-033（スタッフの状態の変更と、それを確認する場所）。`task/flows.md`: 新タスクのフローの前書きと「状態の変更」
  - `task/requirements.md`: TA-051（完了した新タスクは、完了から 7 日で自動削除する。人の決定 2026-12-10 を受けて追加。削除の単位と条件は仮決定 38〜44 に依るため、PR J で足す）
  - `画面遷移.md`: ガントチャート(β)の、スタッフに出す操作
  - `integration/requirements.md`: IN-015-3（Discord 側の操作をした人の照合）
  - `plan/requirements.md`: PL-002 のタスク作成の上限を「未検討」に改めた（プランは人が別途整備する。#266 では対応しない）
  - `docs/共通用語/共通用語.md`: 「スタッフ」
  - `docs/変更仕様/task-items-gantt.md`: 対象範囲の移行の時期（v0.2.5 → v0.2.4）、スタッフの権限の記述（「スタッフは閲覧のみ」を、本書の決定に合わせる）
- 実装 PR で更新する正本（仮決定に依る分。仮決定 1〜37 は採用済みだが、仮決定 32 のとおり、実装より先には書かず各実装 PR で更新する）
  - PR A: `task/requirements.md`（TA-049 にスタッフのドロワー）、`task/model.md`（TaskItemEvent の作成の条件）
  - PR B: `task/model.md`（`TaskItem.discord`・`videoRequestId`・`thumbnailRequestId`、`TaskItemEvent.opId`・`seq`、`source` の「β では `web` のみ」）、`task/flows.md`（まとめて更新する操作）
  - PR C: `task/requirements.md`（一覧画面を追加、TA-024）、`task/flows.md`（ダッシュボード完了率反映フロー）、`team/requirements.md`（TE-017-2）、`画面遷移.md`（`/gantt/list`、ダッシュボードと `/team/{uid}` からの遷移先）
  - PR D: `ai/requirements.md`（AI-009・AI-013・AI-014・AI-017・AI-018・AI-019）、`ai/model.md`・`flows.md` のタスクの記述、`task/requirements.md`（TA-049 のドロワーの「AIに相談」）、`画面遷移.md`（「AIに相談」の導線を旧タスク詳細モーダルから新タスクの詳細ドロワーへ、「確認する →」の遷移先を `/gantt/list` へ）
  - PR E: `integration/requirements.md`（IN-018、IN-020 に IN-020-1〜IN-020-3 を追加）、`integration/flows.md`（`/risukerugg` AI 会話フロー、提案確定・修正・キャンセルフロー）、`integration/model.md`（Discord から登録するタスクを TaskItem に）
  - PR F: `integration/requirements.md`（IN-003-1・IN-003-2）
  - PR G: `video-request/*`（タスク連携の対象を新タスクにする）、`task/model.md`
  - PR H: `integration/requirements.md`・`flows.md`・`model.md`（新タスクのスレッド・要約・子タスクの通知・完了ボタン。IN-023〜IN-026・IN-029）、`task/requirements.md` の TA-032（Discord に連携しない、の記述）、`task/model.md`（`discord.summaryMessageId` が null になる場合。IN-024-5）、`team/requirements.md` の TE-025 と `team/model.md`（「権限」の表の下の注記、`updatedBy` の表の `'discord-bot'` の行）から旧ブリーフの工程ボタンを外す（PR H で旧工程ボタンは工程を変えなくなるため。IN-025-4。人の決定）
  - PR I: `integration/requirements.md`（IN-023・IN-027・IN-028）、`integration/model.md`（`taskReminderDays` の行）、`task/requirements.md` の TA-032（リマインドを送らない、の記述）、`production/README.md`（置き換えが済み、残るのは #267 の削除だけであること）、`docs/共通用語/共通用語.md`（「ブリーフ」「工程」「差分」「入力待ち」「操作層」に旧機能の用語である注記。仮決定 33。用語追加候補の追加）
  - PR J: `task/requirements.md`（TA-051-1〜TA-051-3 に、削除の単位と条件）、`task/flows.md`（「完了した新タスクの自動削除」）、`task/model.md`（TaskItemEvent の注記に、自動削除でも `item.removed` を記録すること）、`video-request/flows.md`（「完了した依頼の削除」）
- #267 で更新する正本: `production/*` の削除、TE-005・TE-019・TE-022〜TE-024 と「権限」の表のブリーフ・工程・工程コメントの行の削除、共通用語から「ブリーフ」「工程」ほかを外す

### 決定済み

| 項目                                     | 決定                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 根拠                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| リリース                                 | #266 と #267 は同じリリース（v0.2.4）で出す。#266 で旧タスク機能と他機能の接続を切り、新タスクへ付け替える。#267 に残すのは、既存データ（`tasks`・`briefs`・`steps`）の移行と、旧画面・旧コード・旧コレクションの rules と索引の削除だけ                                                                                                                                                                                                                                                               | 人の決定（2026-12-06）                |
| 旧機能を並行で動かさない                 | 旧ブリーフの Discord 連携（スレッド・ボタン・ダイジェスト・リマインド）は新タスク用に置き換え、ダイジェストが 2 通届く状態を作らない。完了率は新タスクだけを数える（旧 `tasks` は数えない）                                                                                                                                                                                                                                                                                                            | 同上                                  |
| 旧タスク機能と他画面の接続               | 切る。AI とダッシュボードは新タスクだけと連携する。ダッシュボードのタスクボードのプレビューも新タスクに替える                                                                                                                                                                                                                                                                                                                                                                                          | 同上                                  |
| 旧 `tasks` に書く処理                    | すべて #266 で新タスクへ付け替える。AI 相談の `task` / `task_update`（書き込み先とコンテキスト）、Discord `/risukerugg` のタスク登録・更新、動画依頼、通知チャンネル向けのタスク作成・変更通知（IN-003-1 / IN-003-2）                                                                                                                                                                                                                                                                                  | 同上                                  |
| 作成・変更の通知                         | 新タスクでも続ける。進め方からの一括生成や、配下に及ぶ状態の変更で、通知が件数分届かないよう、1 操作で 1 通にまとめる                                                                                                                                                                                                                                                                                                                                                                                  | 同上                                  |
| 一覧画面                                 | 全タスクの表形式の一覧を作る。表示項目は現行のタスク画面（`/tasks` のカード）を踏襲する。`/team/{uid}` の「担当中のタスク」への切り替えは残す                                                                                                                                                                                                                                                                                                                                                          | 同上                                  |
| スタッフの権限                           | 自分が担当者で、子を持たないタスクの状態だけ変えられる。子を持つタスクは変えられない。作成・編集・削除はメンバーのみ                                                                                                                                                                                                                                                                                                                                                                                   | #266 のコメント、人の決定             |
| 完了ボタンの場所                         | 子タスクの通知と、締切前リマインド                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 人の決定                              |
| Discord からの操作の権限                 | 完了ボタンも、`/risukerugg` と Discord 上の AI 会話からのタスクの登録・更新も、操作した人を所属者と照合し、画面と同じ権限で判定する。照合は、操作した Discord ユーザーの ID が `TeamMember.discordUserId` と一致する所属者、無ければユーザー名が `discordUsername` と一致する所属者。0 人または 2 人以上なら拒否する。登録・更新はメンバーのみ、完了はメンバーと担当スタッフのみ。記録の作成者・操作者は、その所属者の UID。OAuth 連携は足さない。正本の「Discord 由来の操作はロールを見ない」は改める | 同上                                  |
| Discord ユーザー名が未登録の所属者       | Discord からは操作できず、登録を案内する。通知の文面ではアプリの表示名で出す（メンションなし）。Discord を使わないチームは、画面だけで運用できる（通知は Discord 専用のまま。既存のコラボ・タスク・動画依頼の通知と同じ扱い）                                                                                                                                                                                                                                                                          | 同上                                  |
| リマインドの日                           | Discord 連携の通知設定で、チームごとに決める。選択肢は「当日」「1 日前」「3 日前」で、複数選択できる。進め方の工程ごとの `reminderDaysBefore` は新タスクでは使わない（入力欄の削除は #267）                                                                                                                                                                                                                                                                                                            | 同上                                  |
| ダイジェスト・リマインドの対象           | 単発タスクにも送る                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 同上                                  |
| Web で完了にした後の完了ボタン           | 何も反応しない（メッセージを書き換えず、返信もしない）。Discord には無言の受け取り応答だけ返す。子タスクに通知メッセージの ID は持たせない                                                                                                                                                                                                                                                                                                                                                             | 同上                                  |
| LIGHT の月次のタスク作成数               | #266 では対応しない。新タスクは数えない。プランは人が後で整備する                                                                                                                                                                                                                                                                                                                                                                                                                                      | 同上                                  |
| コメント機能                             | 新タスクに付けない                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | #246、comment-policy.md の決定 8      |
| Discord スレッド                         | 残す。進め方から生成した親タスクだけに作り、単発タスクには作らない                                                                                                                                                                                                                                                                                                                                                                                                                                     | #211、task-items-gantt.md「残す機能」 |
| 廃止する機能                             | 5 値固定の状態と自動遷移、着手可能通知、入力待ち判定、スキップ専用の状態、先行工程、`requiredFields`、`ownerRoleLabel`、見出し項目、出演者、公開日変更時の再計算、締切の固定と解除                                                                                                                                                                                                                                                                                                                     | task-items-gantt.md「廃止する機能」   |
| 完了率                                   | 子を持たないタスクだけを数える                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | #211、task-items-gantt.md             |
| 親の日時の拡張                           | Discord・AI・システム由来の更新では、確認なしで親を広げる                                                                                                                                                                                                                                                                                                                                                                                                                                              | 同上                                  |
| 完了した新タスクの扱い                   | 旧タスクと同じく、完了から 7 日で自動削除する（未決 1 の (b)）。完了の時刻の持ち方、親子があるときの削除の単位などの細部は、仮決定 38〜44                                                                                                                                                                                                                                                                                                                                                              | 人の決定（2026-12-10）                |
| Discord からのスケジュール・コラボの登録 | 現行のまま、照合しない（未決 2 の (a)。仮決定 20）                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 同上                                  |
| 動画の納品の照合                         | 対象外。現行のまま、所属者でなくても納品できる（未決 3 の (a)。仮決定 19）                                                                                                                                                                                                                                                                                                                                                                                                                             | 同上                                  |
| スタッフによる rules への直接の書き込み  | 自分が担当者である「子を持つタスク」の状態を変えられることを、NFR-006 の例外として受け入れる（未決 5 の (a)）。変えられるのはそのタスク 1 件の状態だけで、配下には及ばない                                                                                                                                                                                                                                                                                                                             | 同上                                  |
| 仮決定 1〜37                             | すべて採用する                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 同上                                  |

### 仮決定一覧

Issue と決定からは決まらないため、本書で置いた案。番号は本文から参照する。

#### 採用済み（1〜37。人の決定 2026-12-10）

| #   | 論点                                       | 仮決定                                                                                                                                                                                                                                                                                                                                                                                                 | 代替案                                                                                                                                            |
| --- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 「完了」の状態が複数あるとき               | チームの完了の状態（`role: 'done'`）のうち `order` が最小のもの。完了の状態が 0 個のチームでは、完了ボタンを付けない。動画依頼の承認で移す完了の状態も、同じ決め方にそろえる（現行は読み出した順の先頭）                                                                                                                                                                                               | 完了の状態が複数あるとき、押した人に選ばせる                                                                                                      |
| 2   | 担当タスクだけの画面                       | 作らない（草案の `/gantt/assigned` は取りやめ）。自分や他の所属者の担当分は、一覧の担当者での絞り込みと `/team/{uid}` で見る                                                                                                                                                                                                                                                                           | `/gantt/assigned` を作る                                                                                                                          |
| 3   | 一覧画面の作り                             | ルートは `/gantt/list`。親子を区別しない 1 タスク 1 行の表で、列は「状態・カテゴリ・タイトル（子には最上位タスクのタイトルを添える）・締切・担当者・緊急度」。初期は未完了だけを出し、「完了を含める」で全件を出す。並びは締切の早い順（`dueAt` の値の昇順。終日の締切は、その日の終わりとして比べる）。絞り込みはガントの検索条件（担当者・タイトル・カテゴリ）と同じ。行からタスク詳細ドロワーを開く | 親の下に子を畳める表にする / 列の見出しで並び替えられるようにする / 全件を常に出す                                                                |
| 4   | ダッシュボードのプレビューに出すもの       | 見出しを「締切が近いタスク」とし、未完了で子を持たないタスクを締切の早い順に 6 件まで出す。カードは、最上位タスクのタイトル（子のとき）・タイトル・カテゴリ・締切・担当者。押すと `/gantt/list?item={id}` を開く。「すべて見る」は `/gantt/list`                                                                                                                                                       | 自分が担当者のタスクだけを出す / 状態ごとの件数を出す / プレビューを無くす                                                                        |
| 5   | ダッシュボードの統計カード                 | 「完了タスク数」は完了率の分子、「今月のタスク数」は完了率の分母を出す（現行も月で絞っておらず全件数を出している。ラベルは変えない）                                                                                                                                                                                                                                                                   | 「今月のタスク数」を、当月に作成した新タスクの件数にする                                                                                          |
| 6   | 完了率の読み込み                           | ダッシュボードを開いたときに、新タスクを全件 1 回読む（購読しない）。プレビューと統計カードも同じ結果を使う                                                                                                                                                                                                                                                                                            | 全件を購読する / 親に子の件数を持たせて集計クエリで数える                                                                                         |
| 7   | 1 操作の通知のまとめ方                     | 操作層が、1 回の commit で書く変更の記録すべてに同じ `opId` と、0 からの連番 `seq` を付ける。通知と要約の更新は `seq` が 0 の記録だけをきっかけに動き、同じ `opId` の記録を読んで 1 通にまとめる                                                                                                                                                                                                       | 記録 1 件ごとに送り、自動で広がった親の記録だけを印で除く（複数項目の更新は項目数分届く）/ 一定時間の変更をためて送る                             |
| 8   | 作成・変更の通知の内容                     | 作成の通知は、Discord からの作成（`source: 'discord'`）では送らない（Bot の返信と重なるため。現行と同じ）。変更の通知は、タイトル・状態・担当者・締切が変わったときだけ送る。自動で広がった親の日時、カテゴリ・説明・開始だけの変更、親の付け替え、削除は通知しない。動画依頼・完了ボタンによる状態の変更は通知する                                                                                    | 完了ボタン・システムによる変更は通知しない                                                                                                        |
| 9   | 複数の項目をまとめて変える操作             | 操作層に、タイトル・説明・カテゴリ・担当者・日時・状態を 1 回の commit で変える操作（`applyTaskItemUpdate`）を足す。AI の `task_update` 1 件は、この 1 操作で行う                                                                                                                                                                                                                                      | 既存の 3 つの操作を順に呼ぶ（通知が最大 3 通届き、途中で失敗すると一部だけ反映される）                                                            |
| 10  | AI から行える新タスクの操作                | 単発タスクの作成と、既存のタスク（親・子を含む）のタイトル・説明・締切・担当者・状態・カテゴリの変更。子タスクの作成、進め方からの生成、親の付け替え、削除、開始だけの変更は、AI からは行えず、画面を案内する                                                                                                                                                                                          | 子タスクの作成（親の指定）も AI から行える                                                                                                        |
| 11  | AI のコンテキストに入れるタスク            | 未完了のタスクを、締切の早い順（日時なしは末尾）に 30 件まで。各行に、最上位タスクのタイトル（子のとき）を入れる。ピン留めしたタスクは、完了していても入れる                                                                                                                                                                                                                                           | 完了を含める / 件数を増やす                                                                                                                       |
| 12  | 「AIに相談」（タスクのピン留め）           | 旧タスク詳細モーダルからボタンを外し、新タスクの詳細ドロワーに置く（メンバーにだけ出す）                                                                                                                                                                                                                                                                                                               | 新タスクには置かない（ピン留めの機能を止める）                                                                                                    |
| 13  | リマインドの日の初期値                     | 設定が無いチームは「1 日前」だけ（現行の工程の既定値と同じ）。すべて外すと、リマインドを送らない                                                                                                                                                                                                                                                                                                       | 初期値を「当日」と「1 日前」にする / 初期値を無し（送らない）にする                                                                               |
| 14  | 連携の設定の項目                           | 既存の項目（`briefThreadsEnabled`・`briefChannelId`・`digestEnabled`・`digestChannelId`・`digestTime`）は、名前と保存先を変えずに新タスク用として使う。リマインドの日は `taskReminderDays`（`0`・`1`・`3` の配列）を足す。保存 API（`update-brief-settings`）とコンポーネントの名前も変えない                                                                                                          | 項目を新しい名前に付け替え、既存の値を移す                                                                                                        |
| 15  | 動画依頼のタスクの表し方                   | 動画のタスクとサムネのタスクを、それぞれ単発タスクとして作る（親子にしない）。`TaskItem` に `videoRequestId`・`thumbnailRequestId` を足し、どの依頼のタスクかを持たせる。担当者は空（現行と同じ）。日時は終日で、開始は編集開始日（無ければ完パケ納期の日）、締切は完パケ納期の日                                                                                                                      | 動画のタスクを親、サムネのタスクを子にする / 担当編集者が所属者 1 人のときは担当者に入れる / 項目を足さず、依頼側の `taskId` だけでつなぐ         |
| 16  | 動画依頼のタスクに親か子が付いているとき   | 依頼の編集では、そのタスクのタイトルと説明だけを変え、日時は変えない（Functions 側に親を広げる・子より狭くしない処理を持たないため）。状態の変更は配下にも及ぶ                                                                                                                                                                                                                                         | Functions 側にも親を広げる処理を書く / 動画依頼のタスクには親子を付けられないようにする                                                           |
| 17  | 動画依頼のタスクを削除したとき             | 新タスクの削除をきっかけにするトリガーで、現行と同じ片付けを行う（動画のタスクなら依頼とサムネのタスクを削除、サムネのタスクなら依頼のサムネの項目を空にする）。サムネのタスクを削除するときは、その配下も削除する。トリガーは再試行を有効にし、失敗している間は、依頼が存在しないタスクを指したまま残る（「処理の流れ」9）                                                                            | 動画依頼のタスクは削除できないようにする / 削除を Callable にして、依頼の片付けと同じトランザクションで行う（操作層を通らない削除の経路が増える） |
| 18  | 動画依頼のタスクのダイジェスト・リマインド | 「今日が締切」「締切を過ぎています」とリマインドには出す。「担当が決まっていません」には出さず、リマインドに完了ボタンを付けない（担当者が空で、完了は依頼の承認で行うため）                                                                                                                                                                                                                           | ほかのタスクと同じに扱う（毎朝「担当が決まっていません」に出る）                                                                                  |
| 19  | 動画の納品の操作者                         | 照合しない（現行と同じ）。担当編集者は所属者でない Discord ユーザーのことがあるため。記録は `actorId: null`・`source: 'discord'`、最終更新者は `'discord-bot'`                                                                                                                                                                                                                                         | 納品も所属者と照合する（所属者でない編集者が納品できなくなる）                                                                                    |
| 20  | Discord からのスケジュール・コラボの登録   | 現行のまま（照合しない。作成者は `'discord-bot'`）。決定の対象はタスクの登録・更新と完了ボタンのため                                                                                                                                                                                                                                                                                                   | 同じ照合に広げる（不採用。未決 2 の決定）                                                                                                         |
| 21  | Discord で拒否したときの返信               | 通常の投稿で返す（IN-013 のとおり。本人だけに見える返信は使わない）                                                                                                                                                                                                                                                                                                                                    | 本人だけに見える返信にする                                                                                                                        |
| 22  | 投稿済みの旧工程ボタン                     | `step_done` / `step_start` を押すと、「ブリーフの Discord 連携は終了しました。Web で操作してください」と返す。工程は変えない                                                                                                                                                                                                                                                                           | 何も返さない（Discord 側に失敗と表示される）/ #267 まで動かす（決定と両立しない）                                                                 |
| 23  | 旧ブリーフ・旧タスク通知の Functions       | `functions/src/index.ts` の export を外して止める（`briefs/discordTriggers`・`briefs/briefDigest`、`notifications/taskDiscordNotifications` の旧トリガー）。ファイルの削除は #267                                                                                                                                                                                                                      | #266 でファイルも削除する                                                                                                                         |
| 24  | ダイジェスト・リマインドの対象の絞り方     | 単発タスクを含むすべての新タスクのうち、未完了で、未完了の子を持たないもの。子がすべて完了した未完了の親は対象になる                                                                                                                                                                                                                                                                                   | 子を持たないタスクだけ（子の有無を調べるため全タスクを読む必要がある）                                                                            |
| 25  | 要約の更新のきっかけ                       | 変更の記録（`taskItemEvents`）の作成のうち、`seq` が 0 のもの。1 操作で 1 回だけ更新する（配下 200 件に及ぶ状態の変更でも 1 回）                                                                                                                                                                                                                                                                       | `taskItems` の書き込みごと（配下に及ぶ操作で、件数分の編集が走る）                                                                                |
| 26  | 要約に出す子                               | 最上位の直下の子だけを `order` 順に出す。進捗の件数は、配下のうち子を持たないタスクで数える                                                                                                                                                                                                                                                                                                            | 配下をすべて階層順に出す                                                                                                                          |
| 27  | 子タスクの通知の対象                       | スレッドを持つ最上位の直下の子だけ。孫以下には投稿しない（リマインドは届く）                                                                                                                                                                                                                                                                                                                           | 配下すべて                                                                                                                                        |
| 28  | スレッド名                                 | 作成時の親タスクのタイトル。タイトルを変えてもスレッド名は変えない（現行と同じ）                                                                                                                                                                                                                                                                                                                       | タイトルの変更に合わせて改名する                                                                                                                  |
| 29  | 操作層を通らない変更                       | カテゴリ削除・状態削除・退出による新タスクの変更は記録を残さないため、通知は送らず、要約もすぐには更新されない。次の操作で更新される                                                                                                                                                                                                                                                                   | これらの処理にも記録を足す                                                                                                                        |
| 30  | 共有する関数の置き場所                     | 新タスク用の Functions が使う日付の表示・日数差、連携設定と所属者の読み込み、アプリの URL の関数を `functions/src/discord/` へ移す。旧ブリーフ側は import 先だけを変える                                                                                                                                                                                                                               | 新タスク用に同じ関数をもう 1 つ書く / 旧ブリーフのファイルから import する（#267 の削除で壊れる）                                                 |
| 31  | 進め方の移設                               | #266 では触らない。型・リポジトリ・編集画面（`/briefs/playbooks`）の移設と、廃止する項目（`reminderDaysBefore` を含む）の入力欄の削除は #267                                                                                                                                                                                                                                                           | #266 で移す                                                                                                                                       |
| 32  | 正本を更新する時期                         | 決定済みで仮決定に依らない分は、この仕様 PR で更新する。仮決定に依る分は、確認後に各実装 PR で更新する（task-items-gantt.md と同じ進め方）。旧ブリーフ・工程の記述は #267 まで残す（TE-025 と `team/model.md` の旧工程ボタンの記述だけは、PR H で外す）                                                                                                                                                | すべてを実装 PR で更新する / 置き換え後の姿をこの PR ですべて書く                                                                                 |
| 33  | 用語「ブリーフ」「工程」                   | PR I で、共通用語に「旧機能（`/briefs`）の用語。新タスクでは親タスク・子タスクと呼ぶ」の注記を付ける。用語から外すのは、旧画面と正本 `production/*` を削除する #267                                                                                                                                                                                                                                    | #266 で用語から外す                                                                                                                               |
| 34  | 担当でなくなった後                         | スタッフが状態を変えられるのは、操作の時点で担当者であるタスクだけ。担当を外れたタスクは変えられない                                                                                                                                                                                                                                                                                                   | —                                                                                                                                                 |
| 35  | `/team/{uid}` に出すタスク                 | その所属者が担当者の、未完了のタスクをすべて出す（子を持つタスクも出す）                                                                                                                                                                                                                                                                                                                               | 子を持たないタスクだけ                                                                                                                            |
| 36  | 操作者がいない操作の文脈                   | 操作層の文脈のロールに `'system'` を足し、権限の判定を通す。操作者（`actorId`）は null を許し、最終更新者は `source` が `discord` なら `'discord-bot'`、それ以外は `'system'` とする。使うのは動画の納品だけ                                                                                                                                                                                           | 納品では操作層を通さず、Admin SDK で直接書く                                                                                                      |
| 37  | 進行中の動画依頼                           | 付け替えの前に作った依頼の `taskId`・`thumbnailTaskId` は旧 `tasks` を指す。#267 の移行で、旧タスクのドキュメント ID をそのまま新タスクの ID にし、`videoRequestId`・`thumbnailRequestId` を引き継ぐ。移行が済むまで、その依頼の納品・修正・承認は「タスクが見つかりません」で失敗する（PR G と移行を同じ作業で本番に出す）                                                                            | PR G で、旧 `tasks` を指す依頼も動かせるようにする（旧と新を並行で動かすことになる）                                                              |

#### 確認待ち（38〜44）

未決 1 の決定（完了から 7 日で自動削除する）を受けて、現行の `functions/src/tasks/deleteCompletedTasks.ts` を踏襲し、新タスクに固有の点について置いた案。

| #   | 論点                           | 仮決定                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 代替案                                                                                                                                                                                                                                                                                                                                               |
| --- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 38  | 「完了から 7 日」を何で測るか  | `updatedAt`（最終更新）で測る。現行の `TaskItem` に完了の時刻の項目は無く、足さない（現行の旧タスクも `updatedAt` で測っている）。「完了から 7 日」は、「完了の状態にあり、最後の更新から 7 日」を指す。完了の後に、タイトルなどの編集、カテゴリ削除、退出による担当外しで `updatedAt` が進むと、そこから数え直す。Discord スレッドの記録（`discord`）は `updatedAt` を進めないため、数え直しにならない                                                                                                                                                                                                                                                                         | `completedAt` を足す（操作層、Functions の書き込み、状態削除のすべてで値を保つ必要があり、既存のタスクには値が無い）/ 変更の記録の最後の `item.status_changed` の時刻で測る（操作層を通らない変更には記録が無い）                                                                                                                                    |
| 39  | 親子があるときの削除の単位     | 最上位タスクと、その配下をまとめて削除する。条件は、最上位と配下の全員が完了の状態にあり、全員の最後の更新から 7 日たっていること。単発タスクは、配下が 0 件の最上位として同じ規則で扱う。最上位が未完了のうちは、完了した子だけを先に消さない。配下に未完了のタスクが 1 件でもあれば消さない                                                                                                                                                                                                                                                                                                                                                                                   | 完了したタスクを 1 件ずつ消す（進行中の親の要約・進捗・完了率から、完了した子が消える。子を残して親だけは消せないため、親には別の規則が要る）/ 最上位が完了の状態なら、配下の状態を見ずに配下ごと消す（個別に未完了へ戻した子が消える）                                                                                                              |
| 40  | 動画依頼のタスク               | 見送る条件は現行と同じ。削除しようとする最上位と配下の中に、動画依頼のタスク（`videoRequestId` か `thumbnailRequestId` を持つ）があり、その依頼が `thumbnailTaskId` を持ち、依頼の `status` と `thumbnailStatus` のどちらかが `completed` でなければ、その最上位ごと見送る。依頼がすでに無ければ、ほかのタスクと同じに扱う。定期実行は依頼を直接は消さず、依頼の片付けは、タスクの削除のトリガー（仮決定 17）に任せる。サムネのタスクが動画のタスクより先に消えると、トリガーが依頼のサムネの項目を空にする（現行は、依頼を変えない）。トリガーは、サムネのタスクがすでに無ければ、依頼だけを削除し、サムネのタスクの記録を重ねて書かない（「処理の流れ」9 の記録の件数の規則） | 定期実行が、依頼とサムネのタスクも同じトランザクションで消す（片付けの処理がトリガーと 2 か所になる）/ サムネのタスクは定期実行の対象から外し、動画のタスクの削除のトリガーだけで消す（動画のタスクとサムネのタスクが同じ最上位の配下にあるときの例外が要る）/ サムネの無い依頼でも、依頼の `status` が `completed` でなければ見送る（現行と変わる） |
| 41  | 変更の記録（`taskItemEvents`） | 消さない（正本の「タスクを削除しても残す」のとおり）。削除した最上位 1 件につき、`item.removed` を 1 件追記する（`actorId` null、`source: 'system'`、`after` に配下の件数。画面からの削除と同じ形）。この記録では、作成・変更の通知は送らず（仮決定 8）、要約も更新しない（最上位が無いため）                                                                                                                                                                                                                                                                                                                                                                                   | 削除したタスクの記録も消す（記録が増え続けるのを止められるが、正本と食い違う）/ `item.removed` を書かない（自動で消えたことが記録から分からない）                                                                                                                                                                                                    |
| 42  | Discord スレッドを持つ親       | Discord には何もしない。スレッド・要約・子タスクの通知は、削除も書き換えもせずに残す（画面からの削除と同じ。IN-024-1）。残ったメッセージの完了ボタンを押すと「タスクが見つかりません」と返る                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 削除の前に、スレッドへ「完了から 7 日たったため、タスクを削除しました」と投稿する / スレッドをアーカイブする                                                                                                                                                                                                                                         |
| 43  | 定期実行の作り                 | 現行の `deleteCompletedTasks` とは別の関数（`deleteCompletedTaskItems`）を、同じ時刻（毎日 0:30 JST）で足す。候補の最上位 1 件ごとに、トランザクションの中で最上位と配下を読み直し、条件を満たすときだけ削除する（候補を読んだ後に未完了へ戻されたタスクを消さないため）。削除に失敗したら、実行を失敗として終え、残りは次の日の実行で削除する（現行と同じ）。同じ最上位で毎日失敗が続くとき（例: 操作層を通さない書き込みで配下が 499 件を超え、1 回のトランザクションに収まらない最上位）は、その最上位より後ろの候補と、後ろに処理するチームすべてで、削除が止まり続ける。関数の失敗のログで気づき、人が原因のタスクを直すまで続く                                           | 現行の関数に新タスクの処理を足す（#267 で旧の部分だけを削ることになる）/ 読み直さずに一括で削除する（現行と同じ。実行中に未完了へ戻したタスクが消える）/ 失敗した最上位を飛ばして残りを続け、1 件でも失敗があれば最後に実行を失敗として終える（失敗が続いても、ほかの最上位とほかのチームの削除は止まらない）                                        |
| 44  | 画面での案内                   | 足さない（現行の旧タスク画面にも、7 日で削除される旨の表示は無い）。削除の予告と、削除したタスクの復元は無い                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 一覧の「完了を含める」の近くと、タスク詳細ドロワー（完了の状態のとき）に「完了から 7 日で自動的に削除されます」と出す                                                                                                                                                                                                                                |

### 未決（人が決める）

| #   | 決めること                                                                                                  | 選択肢                                                                                                                                                                                                                                                                                                                                             | 本書が置いた前提                                                                                                                                                                                                                                                                                                                              |
| --- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4   | 本番への出し方                                                                                              | (a) #266 の各 PR の本番作業（rules・Functions のデプロイ）を、#267 の移行と同じ作業でまとめて行う / (b) PR をマージするたびに本番へ出す                                                                                                                                                                                                            | (a)。(b) では、移行までの間、旧 `/tasks` のタスクが AI・ダッシュボード・通知から外れ、進行中の動画依頼が動かなくなる（仮決定 37）。デプロイの運用（マージごとか、リリースごとか）は確かめていない                                                                                                                                             |
| 6   | 移行で新タスクになる、完了済みの旧ブリーフ・旧タスクを、自動削除の対象にするか（#267 の移行の仕様で決める） | (a) 同じ規則で消し、移行で `updatedAt` を引き継ぐ（完了から 7 日以上たっている旧ブリーフ由来のタスクは、移行後の最初の定期実行でまとめて消える） / (b) 同じ規則で消すが、移行したタスクの `updatedAt` を移行の時刻にする（移行から 7 日は残り、その後に消える） / (c) 移行したタスクは自動削除の対象から外す（移行したタスクを見分ける項目が要る） | (b)。旧 `tasks` は現行も完了から 7 日で消えるが、旧ブリーフは完了しても自動では消えない。定期実行（PR J）は、移行したタスクを区別しない。移行で完了の状態になった旧ブリーフ由来のタスクは、(a) では利用者が気づく前に消え、(b) でも 7 日後に消える。残したい場合は (c)。#266 の実装は (a)(b) では変わらず、(c) のときだけ PR J の条件が増える |

未決 1・2・3・5 は決定済み（2026-12-10。「決定済み」の表）。番号は本文から参照しているため、欠番のまま残す。

## 設計

### データモデル

#### `teams/{teamId}/taskItems/{itemId}`（3 項目を追加）

| フィールド           | 型                                                                                  | 用途                                                                                                                                             |
| -------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `discord`            | `{ threadId: string; summaryMessageId: string \| null; channelId: string }` \| null | Discord スレッド。進め方から生成した最上位タスクだけが持つ。それ以外は null。`summaryMessageId` は、要約の投稿に失敗している間は null（設計 10） |
| `videoRequestId`     | string \| null                                                                      | 動画依頼の動画のタスクだけが持つ、依頼の ID（仮決定 15）                                                                                         |
| `thumbnailRequestId` | string \| null                                                                      | 動画依頼のサムネのタスクだけが持つ、依頼の ID                                                                                                    |

- 3 項目とも、書くのは Functions（Admin SDK）だけ。クライアントの操作層は書かない（`TaskItemDraft`・`TaskItemPatch` に入れない）
- `discord` の記録は最終更新に数えず、`updatedBy` / `updatedAt` を進めない（`Brief.discord` と同じ。`team/model.md` の「共通フィールド」）
- 既存の `taskItems` は書き換えない。項目が無いドキュメントは、読み取り時に null として扱う（`src/lib/repositories/taskItems.ts` の `toTaskItem`）
- 子タスクには、通知メッセージの ID を持たせない（決定済み）
- 完了の時刻の項目は足さない。自動削除は `updatedAt` で判定する（仮決定 38）

#### `teams/{teamId}/taskItemEvents/{eventId}`（2 項目を追加）

| フィールド | 型     | 用途                                                                                    |
| ---------- | ------ | --------------------------------------------------------------------------------------- |
| `opId`     | string | 1 回の commit で書いた記録に共通の ID（仮決定 7）。操作層が `port.newId()` で発行する   |
| `seq`      | number | 同じ `opId` の中での連番。0 から。操作の対象の記録が 0、自動で広がった親の記録が 1 以降 |

- `opId` の無い記録（PR B より前に書かれた記録、古い画面からの書き込み）は、その 1 件だけの操作（`seq` が 0）として扱う
- `source` に `discord`（完了ボタン、`/risukerugg`、動画の納品）、`ai`（Web の AI 相談からの登録・更新）、`system`（動画依頼の Functions による自動の変更）を使い始める
- `actorId` は、所属者と照合できた操作ではその UID、動画の納品と `system` の変更では null

#### 連携の設定（`teams/{teamId}/discord/config`）

| フィールド         | 型         | 用途                                                                                                                          |
| ------------------ | ---------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `taskReminderDays` | `number[]` | 締切前リマインドを送る日。`0`（当日）・`1`（1 日前）・`3`（3 日前）の組み合わせ。未設定は `[1]`、`[]` は送らない（仮決定 13） |

既存の項目は変えない（仮決定 14）。`briefThreadsEnabled` は「進め方から生成した親タスクにスレッドを立てるか」、`briefChannelId` はその親チャンネル、`digestEnabled`・`digestChannelId`・`digestTime` は新タスクのダイジェストに効く。型（`src/types/entities.ts` の `DiscordTeamConfig`）のコメントを改め、`taskReminderDays?: number[]` を足す。

#### 動画依頼（`teams/{teamId}/videoRequests/{requestId}`）

項目は変えない。`taskId`・`thumbnailTaskId` が指す先が `taskItems` になる。

#### 既存データの移行

#266 では行わない。#267 の移行に、次の 3 点を求める（仮決定 37、未決 6）。

- 旧 `tasks` を新タスクにするとき、ドキュメント ID を変えない（動画依頼の `taskId`・`thumbnailTaskId` が指すため）
- 旧 `tasks` の `videoRequestId`・`thumbnailRequestId` を、新タスクの同じ名前の項目に引き継ぐ
- 移行したタスクの `updatedAt` を、移行の時刻にする（自動削除の 7 日の起点になるため。未決 6 の前提 (b)）

本番に対する移行スクリプトの実行は、人の作業とする。

### アクセス制御

| 操作                                                                     | できる人                                                   |
| ------------------------------------------------------------------------ | ---------------------------------------------------------- |
| 閲覧（ガント、一覧、タスク詳細、変更の記録）                             | 所属者全員（変更なし）                                     |
| 作成・編集（タイトル・日時・担当者・カテゴリ・説明・親の付け替え）・削除 | メンバーのみ（変更なし）                                   |
| 状態の変更                                                               | メンバー。スタッフは、自分が担当者で子を持たないタスクだけ |

画面からの操作は、操作層と `firestore.rules` の両方で確認する。

- 操作層（`src/lib/taskItems/operations` の `changeTaskItemStatus`）: 操作者がスタッフのとき、対象の `assigneeId` が操作者の UID で、かつ直下の子が 0 件のときだけ通す。それ以外は `permission-denied`。ほかの操作の権限判定（`assertCanWriteTaskItems`）は、ロール `'system'` を通す点（仮決定 36）のほかは変えない
- rules

| パス                       | 操作 | 条件                                                                                                                                                                                                    |
| -------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `taskItems/{itemId}`       | 更新 | 現行の条件（`isMemberRole` かつ `createdByUnchanged`）、または「`isTeamMember`、かつ更新前の `assigneeId` が本人の UID、かつ変わるフィールドが `columnId` / `updatedAt` / `updatedBy` だけ」            |
| `taskItemEvents/{eventId}` | 作成 | 現行の条件（`isMemberRole`）、または「`isTeamMember`、かつ `actorId` が本人の UID、かつ `type` が `item.status_changed`、かつ記録の `itemId` が指すタスク（`get` で読む）の `assigneeId` が本人の UID」 |

- 作成・削除、`taskItemEvents` の更新・削除の条件は変えない
- 子を持つかどうかは、rules では確認しない（rules は親から子を引けない）。スタッフが操作層を通さずに、自分が担当者である子を持つタスクの `columnId` だけを書き換えることは rules 上できる。変えられるのは自分が担当者のタスク 1 件の状態だけで、配下には及ばない。これは NFR-006（ロールに応じた書き込みの権限はサーバー側で強制する）の例外で、例外として受け入れる（決定済み。未決 5 の (a)）
- スタッフが追記する記録は、`itemId` のタスクを rules の `get` で読み、担当者が本人であることを確認する。`get` は書き込み前の値を読むが、スタッフは担当者を変えられないため、同じ書き込みの後の値と一致する。`itemId` のタスクが存在しなければ拒否する。rules が 1 回の書き込みで読む文書は、所属者・ベータゲート・許可リストに 1 件増えて 4 件になる。残る危険は、自分が担当者のタスクについて、実際には変えていない状態の変更の記録（`before`・`after` が事実と違うもの）を追記できること。rules は、記録の内容がタスクの変更と一致するかまでは確認しない（メンバーの記録も同じ）
- Discord からの操作（完了ボタン、`/risukerugg` のタスクの登録・更新）は Admin SDK で書くため rules を通らない。受け口が、操作した Discord ユーザーを所属者と照合し（下記）、その所属者の UID とロールを操作層に渡す。権限は操作層が画面と同じ判定で確認する
- 動画依頼の Functions（Callable）は、現行どおり `requireMemberRole` で確認する。動画の納品は照合しない（仮決定 19）
- 完了した新タスクの自動削除（定期実行）は、Admin SDK で書くため rules を通らない。rules は変えない

#### Discord の操作者の照合（`resolveDiscordActor`。PR B）

`src/lib/discord/resolveActor.ts` に置く。入力は `teamId` と、操作した Discord ユーザーの ID・ユーザー名。

1. `members` を `discordUserId ==` ID で探す。1 人ならその所属者。2 人以上なら `ambiguous`
2. 0 人なら、ユーザー名を小文字にして（TE-012-1 の保存形式）`discordUsername ==` で探す。1 人ならその所属者、0 人なら `unregistered`、2 人以上なら `ambiguous`
3. 返すのは、所属者の UID とロール、または拒否の理由。`discordUserId` への書き戻しは行わない

`route.ts` の `InteractionSchema` の `member.user`・`user` に `username`（任意の文字列）を足す。

### インデックス

`firestore.indexes.json` への追加は無い。使うクエリは、単一フィールドの自動索引で足りる（Emulator での確認は各 PR で行う）。

- 一覧・ダイジェスト・AI のコンテキスト: `taskItems` の `columnId in`（未完了の状態の ID。状態は最大 10 個）
- `/team/{uid}`: `taskItems` の `assigneeId ==`
- 通知・要約: `taskItemEvents` の `opId ==`
- ダイジェストの「昨日からの変更」: `taskItemEvents` の `createdAt >=`
- 照合: `members` の `discordUserId ==`、`discordUsername ==`
- 動画依頼のタスクの状態の変更: `taskItems` の `ancestorIds array-contains`（既存）
- 自動削除: `taskItems` の `columnId in`（完了の状態の ID）と、`ancestorIds array-contains`（既存。トランザクションの中で読む）

### 処理の流れ

#### 1. スタッフによる状態の変更（PR A）

1. タスク詳細ドロワーで、スタッフが状態を選ぶ。状態の入力欄は、自分が担当者で、直下の子が 0 件のタスクにだけ出す。ほかの入力欄・子タスクの追加・付け替え・削除は、これまでどおり出さない
2. 操作層 `changeTaskItemStatus` が権限を確認し、`columnId` を更新して `item.status_changed` を 1 件記録する（1 つの `writeBatch`）
3. commit が失敗したら何も保存せず、画面にエラーを表示する（現行と同じ）

#### 2. 操作層の土台（PR B）

- **`opId`・`seq`**: `commit` に渡す前に、操作層が 1 操作分の記録に同じ `opId` と `seq` を付ける。`seq` が 0 の記録は、操作の対象のタスクの記録にする（`updateTaskItemDates` では対象の `item.dates_changed` が 0、広がった親が 1 以降）
- **作成時の状態**: `createTaskItemInputSchema` に `columnId`（任意）を足す。指定があり、チームの状態に存在すればその状態で作る。無ければ先頭の状態（現行と同じ）
- **まとめて変える操作 `applyTaskItemUpdate(port, ctx, id, input, confirm?)`**（仮決定 9）: `input` は `{ title?, description?, categoryId?, assigneeId?, dates?, columnId? }`。既存の 3 操作（`updateTaskItem`・`updateTaskItemDates`・`changeTaskItemStatus`）と同じ検証・権限・計画を 1 つのトランザクションに積み、1 回 commit する。どれか 1 つでも検証に失敗したら、何も保存しない。記録は項目ごとに 1 件ずつで、同じ `opId` を持つ。既存の 3 操作の挙動は変えない
- **操作の文脈**（仮決定 36）: `TaskItemContext` の `role` に `'system'` を足し、`actorId` を `string | null` にする。`'system'` はすべての権限判定を通る。`commit` に渡す最終更新者は、`actorId` があればその値、無ければ `source` が `discord` なら `'discord-bot'`、それ以外は `'system'`
- **Admin SDK のポート `AdminTaskItemsPort`**（`src/lib/repositories/taskItemsAdmin.ts`）: `TaskItemsPort` を Admin SDK で実装する。Firestore のトランザクションを渡して作ると、読み込みと書き込みをそのトランザクションに載せる（動画の納品が、受付の記録と同じトランザクションで状態を変えるため）
- **型**: `TaskItem` に `discord`・`videoRequestId`・`thumbnailRequestId`、`TaskItemEvent` に `opId`・`seq` を足し、変換（`toTaskItem`・`toTaskItemEvent`）で欠けている値を null・未設定として読む
- **照合**: `resolveDiscordActor` と、`InteractionSchema` の `username`

#### 3. 一覧画面（PR C）

- ルートは `/gantt/list`（仮決定 3）。`/gantt` と `/gantt/list` の上部に「ガント」「一覧」の切り替えを置く。サイドバーの項目は足さない
- 読み込み: 初期は、完了でない状態の ID で `columnId in` を購読する。「完了を含める」を入れると、`taskItems` 全件の購読に替える。完了でない状態が 0 個のチームでは、初期は何も出さない
- 1 タスク 1 行。列は、現行のカード（`src/components/kanban/TaskCard.tsx`）の表示項目に、カンバンの列が表していた状態と、親子のための最上位タスクを足したもの

| 列       | 内容                                                                                                                                              | 現行のカードでの表示                         |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| 状態     | 状態名。色（`TaskStatus.color`）とアイコンを添える（TA-010）                                                                                      | カードが入っている列と、左端の色             |
| カテゴリ | カテゴリ名のチップ（色とアイコン付き）。無ければ空                                                                                                | カテゴリチップ                               |
| タイトル | タスクのタイトル。子タスクには、上に最上位タスクのタイトルを小さく出す                                                                            | タイトル                                     |
| 締切     | 終日なら締切の日を `M/d`、時刻ありなら `M/d HH:mm`。日時がなければ空                                                                              | 締切（終日は `M/d`、時刻ありは `M/d HH:mm`） |
| 担当者   | アバターと表示名。所属者でなくなっていれば「元メンバー」、無ければ空                                                                              | 担当者のアバターと名前                       |
| 緊急度   | 完了の状態なら「完了」。未完了で締切の日が今日より前なら「N日超過」、今日なら「今日まで」、2 日以内なら「もうすぐ」。それ以外と日時なしは出さない | 緊急度チップ（`UrgencyChip`）                |

- 締切の日は、終日なら `dueAt` の前日、時刻ありなら `dueAt` の日（`src/lib/taskItems/dates.ts` の `lastDayOf`）
- 並びは締切の早い順。比べるのは `dueAt` の値（昇順）で、締切の日ではない。終日の `dueAt` は締切の日の翌日 00:00 のため、同じ日が締切なら、時刻ありのタスクが先、終日のタスクが後になる（終日の 12/10 は、12/10 15:00 より後、12/11 09:00 より前）。`dueAt` が同じ値なら `startAt` の早い順、それも同じならタイトルの順。日時がないタスクは末尾
- 絞り込みは、ガントの検索条件と同じ（担当者・タイトルの部分一致・カテゴリ。条件同士は AND。`src/lib/taskItems/gantt.ts` の `GanttSearch`）。`/gantt/list?assignee={uid}` で、担当者を指定して開ける
- 行を選ぶと、同じ画面でタスク詳細ドロワー（`TaskItemDrawer`）を開く。URL は `/gantt/list?item={id}`。状態の変更・編集はドロワーで行う
- 子タスクに添える最上位タスクのタイトルは、読み込み済みのタスクから引き、無ければ `ancestorIds[0]` を重複を除いて ID で取得する
- 現行のカードにある編集・削除のボタンと、列の間のドラッグは、一覧には置かない（ドロワーで行う）
- 0 件のときは「タスクはありません」を出す。`md`（768px）未満では、表の代わりに 1 タスク 1 行のリスト（タイトル・状態名・締切・担当者・緊急度）にする
- 並びと絞り込みは、副作用のない関数（`src/lib/taskItems/list.ts`）にまとめ、`/team/{uid}` とダッシュボードのプレビューが並びの部分を共用する
- アクセシビリティ（NFR-009）
  - 「ガント」「一覧」の切り替え、絞り込み、「完了を含める」、行の移動、タスク詳細を開く操作を、キーボードだけで行える。行（`md` 未満ではリストの項目）はフォーカスでき、Enter で開く
  - 状態と緊急度は色だけで伝えない。状態は状態名、緊急度は文言（「N日超過」「今日まで」「もうすぐ」「完了」）を文字で出す。行には「タイトル、状態名、締切」を読み上げ用の名前として付ける
  - 「ガント」「一覧」の切り替えは、今いる画面を読み上げで判別できるようにする（`aria-current`）

#### 4. `/team/{uid}` の「担当中のタスク」（PR C）

- 「担当中の工程」を「担当中のタスク」に替える。その所属者が担当者のタスクを `assigneeId ==` で購読し、完了でない状態のものを出す（仮決定 35）。並びは一覧と同じ
- 各行に、最上位タスクのタイトル（子のとき）、タイトル、状態（名前とアイコン）、締切を出す。行から `/gantt/list?item={id}` へ移る
- 0 件のときは「担当しているタスクはありません」を出す
- ブリーフ・工程の購読（`useBriefsStore`）は、この画面では行わない

#### 5. ダッシュボード（PR C）

- 旧 `tasks` の購読（`useTasksStore`）をやめ、開いたときに新タスクを全件 1 回読む（仮決定 6）。状態は `src/stores/taskStatuses.ts` で購読する
- **タスク完了率**
  - 分母: 子を持たない新タスクの件数。「子を持たない」は、どのタスクの `parentId` にもなっていないこと
  - 分子: そのうち、完了の状態（`role: 'done'` の状態すべて）にある件数
  - 分母が 0、または完了の状態が 0 個のときは 0%
  - 自動削除されたタスク（下記 13）は、分母にも分子にも入らない。率は、今あるタスクについての値になる（現行の旧タスクと同じ）。完了した子は、最上位タスクが削除されるまで数える
  - 現行の実装は、完了の状態のうち先頭の 1 つだけを見ている（`columns.find`）。正本 TA-024 は「完了カラム群」としているため、完了の状態すべてを見るようにそろえる
- **統計カード**（仮決定 5）: 「完了タスク数」は分子、「今月のタスク数」は分母を出す
- **プレビュー**（仮決定 4）: カードの見出しを「締切が近いタスク」にする。未完了で子を持たないタスクを、一覧と同じ並びで 6 件まで出す。カードには、最上位タスクのタイトル（子のとき）、タイトル、カテゴリのチップ、締切（`M月d日（E）`）、担当者を出す。カードを押すと `/gantt/list?item={id}` へ移る（現行の詳細モーダルは無くす）。「すべて見る」は `/gantt/list` へ移る。0 件のときは「タスクはありません」
- 新タスクの読み込みに失敗したときは、率・統計・プレビューを出さず、エラーを表示する（0 件や 0% で代えない）

#### 6. AI 相談（Web。PR D）

- **コンテキスト**（仮決定 11）: `/chat` を開いたときに、完了でない状態の ID で新タスクを `columnId in` で 1 回読み、締切の早い順（一覧と同じ並び）に 30 件までを `tasks` に入れる。各タスクは `id`・`title`・`parentTitle`（最上位タスクのタイトル。子のときだけ）・`columnName`・`assigneeName`・`dueDate`（締切の日。`yyyy/MM/dd`）・`description`・`categoryName`。提案の登録が成功したら読み直す。旧 `tasks`（`useTasksStore`）は読まない
- **プロンプト**（`src/lib/ai/systemPrompt.ts`）
  - 【タスク一覧】の各行に「親: {最上位タスクのタイトル}」を足す（子のときだけ）
  - `task` の説明に、次を足す。タイトルは 100 文字以内。作るのは親も子も持たないタスク。`dueDate` は締切の日で、終日のタスクになる
  - `task_update` の説明に、次を足す。`dueDate` は締切の日を変える（null で日時を外す）。子を持つタスクの状態を変えると、配下も同じ状態になる
  - 「編集できないもの」に、子タスクの作成、進め方からの生成、親の付け替え、開始日だけの変更を足す（仮決定 10）
  - 文言が変わるため、版（`src/lib/ai/prompts/manifest.ts`。AI-021）を上げ、`changelog` に 1 行足し、スナップショット（`tests/unit/ai/systemPrompt.test.ts`）を更新する
- **提案の検証**（`src/lib/ai/parseProposal.ts`）: `task` の `title` と、`task_update` の `changes.title` の上限を 100 文字にする（新タスクのタイトルの上限）
- **登録**（`AIChatPage.tsx`）: 操作層を、クライアントのポート（`firestoreTaskItemsPort`）と、文脈 `{ teamId, actorId: 本人の UID, role, source: 'ai' }` で呼ぶ
  - `task`: `createTaskItem`。`title`、`description`、`assigneeId`（`assigneeName` から解決。見つからなければ空）、`columnId`（`columnName` から解決。見つからなければ先頭の状態）、`dates`（`dueDate` があれば、その日の終日。無ければ日時なし）、`parentId` は null
  - `task_update`: `applyTaskItemUpdate`。`title`・`description`・`assigneeName`・`categoryName`・`columnName` は現行と同じ解決（名前が見つからない項目は変えない）。`dueDate` は、締切の日を変える。開始は変えず、開始が新しい締切より後になるときは開始も同じ日にする。日時がなかったタスクは、その日の終日にする。null のときは日時を外す。親からはみ出すときは、確認なしで親を広げる（決定済み）
  - 操作層が失敗したとき（子の日時より狭くなる、権限が無い、タスクが無い、など）は、何も保存せず、現行と同じく提案カードをエラーの表示にする
  - 権限は現行と同じ（`canRegisterProposals`。スタッフはスケジュールだけの提案を登録できる）。操作層と rules も、メンバー以外の作成・編集を拒否する
- **ピン留め**（仮決定 12）: 旧タスク詳細モーダル（`TaskDetailModal.tsx`）の「AIに相談」を外す。新タスクの詳細ドロワーに「AIに相談」を置き（メンバーにだけ出す）、押すとそのタスクをピン留めして `/chat` へ移る。ピン留めしたタスクは ID で 1 件読み、完了していてもコンテキストの「対象タスク」に入れる
- 提案カードと完了メッセージのリンク先（`AIChatPage.tsx` の `/tasks`）を `/gantt/list` に替える
- LIGHT の月次のタスク作成数は数えなくなる（`createTask` Function を通らないため。決定済み）

#### 7. Discord `/risukerugg`（PR E）

- **コンテキスト**（`handleRisukerugg.ts`）: 旧 `tasks` の代わりに、新タスクを Web と同じ条件（未完了、締切の早い順、30 件まで、最上位タスクのタイトル付き）で読む。`task_update` の差分の表示（`sendProposalMessage` の `tasksForDiff`）にも同じ一覧を渡す
- **登録**（`handleButtonClick.ts` の `confirm`）
  1. 現行の確認（セッション、提案を出した本人であること、Zod での再検証）を行う
  2. 提案に `task` か `task_update` が 1 件でもあるときは、`resolveDiscordActor` で押した人を照合する。`unregistered` なら「Discord ユーザー名が登録されていないため、タスクを登録・更新できません。RisukeruGG の個人設定で登録してください」、`ambiguous` なら「同じ Discord ユーザー名が複数の所属者に登録されているため、操作できません」、照合できたがメンバーでなければ「タスクの登録・更新はメンバーのみ行えます」を返す。いずれも、同じ確定に含まれるスケジュール・コラボを含めて 1 件も登録せず、セッションは残す
  3. `task` は `createTaskItem`、`task_update` は `applyTaskItemUpdate` を、Admin SDK のポートと、文脈 `{ teamId, actorId: 照合した UID, role: 'member', source: 'discord' }` で呼ぶ。項目の対応は Web（上記 6）と同じ。`register/registerTask.ts`・`registerTaskUpdate.ts` を、この呼び出しに書き換える
  4. 作成者・最終更新者・記録の操作者は、照合した所属者の UID になる（`'discord-bot'` ではなくなる）
  5. 操作層が失敗したときは、その理由（操作層のメッセージ）を返す。それより前に登録できた提案は取り消さない（現行と同じ）
- スケジュール・コラボだけの提案は、現行のまま照合せずに登録する（仮決定 20）
- 提案メッセージの注記（「確認して登録してね（誰でも操作できます）」）を、「登録できるのは、提案を出した本人です（タスクはメンバーのみ）」に改める
- Web と同じプロンプト（`generateSystemPrompt`）を使うため、プロンプトの変更は PR D で済んでいる

#### 8. タスク作成・変更の通知（PR F）

きっかけは、変更の記録（`taskItemEvents`）の作成（Firestore トリガー）。旧 `tasks` のトリガー（`notifyTaskCreated`・`notifyTaskUpdated`）は export を外す（仮決定 23）。

1. `seq` が 0 でなければ何もしない（`opId` が無ければ 0 として扱う）
2. 同じ `opId` の記録を読み、対象のタスク（`seq` 0 の `itemId`）の記録だけを使う（仮決定 7・8）
3. **作成**（`item.created`）: `source` が `discord` なら送らない。それ以外は、通知の設定 `notifyOnTaskCreate` で「📝 タスクが追加されました」を送る。項目は、タイトル、ステータス（状態名）、担当（あれば）、親タスク（最上位タスクのタイトル。子のとき）、子タスク（進め方から生成したとき「N 件」）
4. **変更**: 対象のタスクの `item.title_changed`・`item.status_changed`（対象のタスク自身の状態が変わったものだけ。変更前と変更後の状態が同じで、配下だけが変わった記録は使わない）・`item.assignee_changed`・`item.dates_changed`（締切が変わったものだけ）が 1 件でもあれば、`notifyOnTaskUpdate` で「✏️ タスクが更新されました」を 1 通送る。項目は、タスク（現在のタイトル）と、変わった項目ごとの「変更前 → 変更後」。状態の変更が配下に及んだときは、ステータスの行に「（配下 N 件も同じ状態）」を添える
5. 送信先・送信の方法・設定の読み方は現行と同じ（`functions/src/discord/notifyDiscord.ts`。設定が無いチーム、送信先が無いチーム、トグルが `false` のチームには送らない）
6. 送信の失敗はログに残すだけで、タスクの処理は失敗させない（IN-005）

#### 9. 動画依頼（PR G）

Functions は、アプリ側の操作層（`src/lib/taskItems/operations`）を import できない（`functions/` は別のパッケージ）。動画依頼の Functions が使う書き込みを `functions/src/taskItems/write.ts` にまとめ、依頼の更新と同じトランザクション・バッチで書く。動画の納品（Next.js 側）は、操作層を Admin SDK のポートで呼ぶ。

現行の書き込みと、新タスクでの対応。

| 処理（現行のファイル）                                        | 旧 `tasks` への書き込み                                                                                                                                                                                       | 新タスクでの書き込み                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 依頼の作成（`createVideoRequest`）: 動画のタスク              | `title`「動画依頼: {タイトル}」、`columnId` 送信待ちの列、`categoryId` null、`description` 編集内容、`assigneeId` null、`dueDate` 完パケ納期、`dueDateAllDay` true、`linkedScheduleId` null、`videoRequestId` | 単発タスクを作る。左と同じ値に加え、`startAt` 編集開始日（無ければ完パケ納期の日）の 00:00、`dueAt` 完パケ納期の日の翌日 00:00、`allDay` true、`videoRequestId`。記録は `item.created`（操作者は依頼した人、`source: 'web'`）                                                                                                                                                |
| 依頼の作成: サムネのタスク（設定が有効なとき）                | `title`「サムネイル制作: {タイトル}」、`columnId` 送信待ちの列、`dueDate` 完パケ納期、`thumbnailRequestId`（ほかの項目は書いていない）                                                                        | 単発タスクを作る。`description`・`categoryId`・`assigneeId` は null、日時は動画のタスクと同じ、`thumbnailRequestId`。記録は `item.created`                                                                                                                                                                                                                                   |
| Discord への送信の完了（`integratedDiscord.ts`）              | 両方のタスクの `columnId` を制作中の列へ。最終更新者は `'system'`                                                                                                                                             | 両方のタスクの状態を制作中へ。記録は `item.status_changed`（`actorId` null、`source: 'system'`）                                                                                                                                                                                                                                                                             |
| 依頼の編集（`updateVideoRequest`）                            | 動画のタスクの `title`・`description`・`dueDate`、サムネのタスクの `title`・`dueDate`                                                                                                                         | 同じ項目を変える。日時は、タスクが親も子も持たないときだけ変える（仮決定 16）。記録は、変わった項目ごと（`item.title_changed`・`item.dates_changed`。説明は記録しない）                                                                                                                                                                                                      |
| サムネの確認（`reviewThumbnail`）                             | サムネのタスクの `columnId` を、承認なら完了の列、修正なら制作中の列へ                                                                                                                                        | サムネのタスクの状態を同じ先へ                                                                                                                                                                                                                                                                                                                                               |
| 修正の依頼（`requestVideoRevision`）                          | 動画のタスクの `columnId` を制作中の列へ                                                                                                                                                                      | 動画のタスクの状態を制作中へ                                                                                                                                                                                                                                                                                                                                                 |
| 承認（`approveVideoRequest`）                                 | 動画のタスクの `columnId` を完了の列へ                                                                                                                                                                        | 動画のタスクの状態を完了へ（仮決定 1 の決め方）                                                                                                                                                                                                                                                                                                                              |
| 納品（`handlers/handleVideoDelivery.ts` の `handleDelivery`） | 動画またはサムネのタスクの `columnId` を納品確認待ちの列へ。最終更新者は `'discord-bot'`。受付の記録・依頼の更新と同じトランザクション                                                                        | 操作層 `changeTaskItemStatus` を、同じトランザクションに載せた Admin SDK のポートと、文脈 `{ actorId: null, role: 'system', source: 'discord' }` で呼ぶ（仮決定 19・36）                                                                                                                                                                                                     |
| タスクの削除（`functions/src/tasks/deleteTask.ts`）           | 動画のタスクなら依頼とサムネのタスクも削除。サムネのタスクなら依頼の `thumbnailTaskId`・`thumbnailStatus` を null に                                                                                          | 新タスクの削除のトリガー（`onDocumentDeleted`）で同じ片付けを行う（仮決定 17）。動画のタスクなら、依頼と、サムネのタスクと、サムネのタスクの配下（`ancestorIds array-contains`）を削除する。サムネのタスクがすでに無ければ、依頼だけを削除する（下の「削除のトリガーの書き込み」）。削除されたタスクに `videoRequestId`・`thumbnailRequestId` が無ければ、何も読まずに終わる |

- 新タスクで表せない項目は無い。旧タスクに無く、新タスクで要る値（`startAt`、`allDay`、`parentId` null、`ancestorIds` 空、`order` 0、`playbookId` null）は、上の表と単発タスクの既定値で埋める
- 状態の変更は、対象と配下（`ancestorIds array-contains`）を同じ状態にし、記録は対象の 1 件だけにする（操作層と同じ）。動画依頼のタスクは作成時は単発だが、作成後に利用者が子を足せるため
- Functions が書く記録にも、`opId`・`seq` を付ける（1 つのタスクへの 1 回の変更が 1 つの `opId`）。作成・変更の通知（上記 8）は、現行と同じく届く
- 対象のタスクが存在しないとき（利用者が削除した直後、または移行前の依頼。仮決定 37）は、依頼の処理ごと失敗させ、「対応するタスクが見つかりません」を返す（現行も、存在しないタスクの更新でトランザクションが失敗する）
- 削除のトリガーの書き込み
  - 動画のタスクの配下は、タスクを削除した側（操作層の削除、完了した新タスクの自動削除）が同じ書き込みで削除済みのため、トリガーは扱わない。サムネのタスクは別の単発タスクで、作成後に利用者が子を足せるため、トリガーがサムネのタスクとその配下を削除する（操作層の削除と同じ範囲）
  - 動画のタスクが削除されたときは、1 つのトランザクションで、依頼とサムネのタスク（依頼の `thumbnailTaskId`）を読み直してから書く。一部だけが消えた状態は作らない
    - サムネのタスクが残っているとき: 依頼の削除、サムネのタスクとその配下の削除、サムネのタスクの `item.removed` の記録 1 件（`actorId` null、`source: 'system'`）を書く
    - サムネのタスクがすでに無いとき（依頼の `thumbnailTaskId` が null のとき、または指す先のタスクが無いとき）: 依頼の削除だけを書く。サムネのタスクの削除も、`item.removed` の記録も書かない
  - 記録の件数の規則: トリガーが `item.removed` を書くのは、トリガー自身がサムネのタスクを削除したときだけ。サムネのタスクを先に削除した側（画面からの削除、完了した新タスクの自動削除）は、その削除の記録を自分で書いているため、トリガーは重ねて書かない。これにより、サムネのタスクの `item.removed` は、削除の経路と、トリガーが動く順序に依らず、次の件数になる
    - サムネのタスクが、自分を対象（自動削除では最上位）として削除されたとき: 削除した側が書く 1 件
    - サムネのタスクが、トリガーにより削除されたとき: トリガーが書く 1 件
    - サムネのタスクが、ほかのタスクの配下として一緒に削除されたとき（動画のタスクとサムネのタスクが同じ最上位の配下にあるとき、サムネのタスクが動画のタスクの配下にあるとき、など）: 0 件。記録は、削除の対象（自動削除では最上位）の 1 件だけ（配下の記録は書かない規則のとおり）
  - 依頼がすでに無いとき、依頼の `taskId`（サムネのタスクなら `thumbnailTaskId`）が削除されたタスクの ID と違うときは、何も書かずに終わる。トリガーが削除したサムネのタスクについて、もう一度トリガーが動いたときも、ここで終わる
  - 失敗したとき: エラーを投げて失敗として記録し（成功扱いにしない）、ログにチームの ID と依頼の ID を出す。トリガーは再試行を有効にする（`retry: true`）。何度実行しても結果は同じになる
  - 失敗している間の状態: タスクの削除は取り消されないため、依頼は、存在しないタスクを指す `taskId` を持ったまま残る（現行は同じトランザクションのため、この状態にならない）。サムネのタスクとその配下も残る。その依頼は `/video-requests` に出続け、納品・修正の依頼・承認は「対応するタスクが見つかりません」で失敗する（上記）。再試行が成功した時点で、依頼とサムネのタスクが消える
  - 再試行の期間が過ぎても失敗したままのとき: 依頼を画面から削除する手段は無い（依頼の削除は、タスクの削除だけが入口）。ログを見て、人が依頼とサムネのタスクを削除する
- 動画依頼のタスクには、スレッドを作らない（進め方から生成した親ではないため）
- 画面（`/video-requests`）とカテゴリ設定の「動画依頼の列」は変えない。列は新旧のタスクが同じ `taskStatuses` を使っている

#### 10. スレッドと要約（PR H）

きっかけは、変更の記録（`taskItemEvents`）の作成のうち、`seq` が 0 のもの（Firestore トリガー。仮決定 25）。旧ブリーフのトリガー（`functions/src/briefs/discordTriggers.ts`）は export を外す。

1. 記録の `rootId` の最上位タスクを読む。存在しなければ何もしない（削除済み。スレッドは Discord に残す。IN-024-1 と同じ）
2. **スレッドの作成**: 記録が `item.created` で、対象が最上位自身（`itemId == rootId`）、最上位の `playbookId` が null でなく、`discord` が null のとき
   1. 連携の設定を読む。Bot 連携済み（`guildId` あり）で、`briefThreadsEnabled` が `false` でなく、親チャンネル（`briefChannelId`、無ければ `channelId`）があるときだけ進む
   2. 親チャンネルに公開スレッド（名前 = 親タスクのタイトル、7 日で自動アーカイブ）を作り、先頭に要約メッセージを投稿して、最上位タスクの `discord` に記録する
   3. 直下の子を `order` 順に読み、1 件ずつ「子タスクの通知」（下記 11）を投稿する
3. **要約の更新**: 最上位が `discord` を持つとき、要約メッセージを現在の内容で書き換える。記録が `item.parent_changed` のときは、付け替え前の親（`before.parentId`）の最上位についても同じ処理を行う
4. **子タスクの追加**: 記録が `item.created` で、対象の `parentId` が `discord` を持つ最上位のとき、その子の「子タスクの通知」を投稿する（仮決定 27）
5. Discord への送信の失敗はログに残すだけで、タスクの処理は失敗させない（IN-029 と同じ）
6. **要約の投稿の失敗**（人の決定。PR H のレビューで決めた）: スレッドは作れたが要約メッセージの投稿に失敗したときは、`discord` に `threadId`・`channelId` を記録し、`summaryMessageId` は null にする（空文字にしない）。子タスクの通知の投稿は続ける。`summaryMessageId` が null の親は、次の同期（上記 3）のときに、書き換えの代わりに要約をスレッドへ投稿し、成功したら ID を記録する。失敗するたびにログに残し、次の同期でまた試す。旧ブリーフ（`functions/src/briefs/discordSync.ts`）の同じ箇所は変えない（#267 で削除する）

要約メッセージの内容

- 1 行目: 親タスクのタイトルと状態名
- 2 行目: 親の締切（終日なら日付、時刻ありなら日時。日時がなければ「未設定」）と進捗（配下のうち子を持たないタスクの「完了の件数 / 全件数」）
- 直下の子を `order` 順に 1 行ずつ: 状態名、タイトル、担当者、締切。未完了で締切を過ぎていれば「N日超過」、当日なら「今日」を添える
- 最終行: Web の URL（`/gantt?item={最上位の ID}`）
- 2,000 文字を超える分は切り捨てる（現行と同じ）。メンションの通知は飛ばさない（`allowed_mentions` を空にする。現行と同じ）

担当者の表記（要約・子タスクの通知・ダイジェスト・リマインドに共通）

- Discord ユーザー名が登録済みで、サーバー内で解決できた所属者: メンション（IN-015-1・IN-015-2）
- 未登録、または解決できなかった所属者: アプリの表示名（メンションなし。登録の案内は添えない）
- 担当者なし: 「担当未定」。所属者でなくなっている: 「元メンバー」

#### 11. 子タスクの通知と完了ボタン（PR H）

子タスクの通知の内容

- 本文: 「【タイトル】{担当者} 開始 M/D 〜 締切 M/D」。日時がなければ日付の部分を出さない
- ボタン: **完了**（`custom_id` は `item_done:{teamId}:{itemId}`）と **Web で開く**（`/gantt?item={itemId}` へのリンク）。チームに完了の状態が 0 個のときは、完了ボタンを付けない（仮決定 1）
- 「着手」ボタンは無い

完了ボタンの処理（`src/app/api/discord/interactions/handlers/handleTaskItemButton.ts`）。`route.ts` は、`item_done:` を受けたら無言の受け取り応答（`type: 6`）を返し、以降をバックグラウンドで行う。

1. `custom_id` の `teamId` の連携設定の `guildId` が、押されたサーバーと一致することを確認する。一致しなければ「このサーバーはチームに連携されていません」を返す（現行と同じ）
2. タスクを読む。無ければ「タスクが見つかりません」を返す
3. タスクがすでに完了の状態（`role: 'done'` の状態のどれか）なら、何もせずに終わる（メッセージを書き換えず、返信もしない。決定済み）
4. `resolveDiscordActor` で押した人を照合する。`unregistered` なら「Discord ユーザー名が登録されていないため、操作できません。RisukeruGG の個人設定で登録してください」、`ambiguous` なら「同じ Discord ユーザー名が複数の所属者に登録されているため、操作できません」を返す
5. チームの完了の状態（`role: 'done'` のうち `order` が最小）を読む。無ければ「完了の状態が設定されていません」を返す
6. 操作層 `changeTaskItemStatus` を、Admin SDK のポートと、文脈 `{ teamId, actorId: 照合した UID, role: その所属者のロール, source: 'discord' }` で実行する。権限は画面と同じ判定を通る（メンバー、または自分が担当者で子を持たないタスクのスタッフ）
7. 権限が無ければ「完了にできるのは、メンバーと、このタスクを担当しているスタッフだけです」を返す。元のメッセージは変えない
8. 成功したら、元のメッセージを「【タイトル】完了しました」に書き換えてボタンを外す
9. メンバーが子を持つタスクを完了にしたときは、画面と同じく配下も完了になる
10. 要約の更新と変更の通知は、6 で記録された `item.status_changed` をきっかけに、トリガーが行う

- 返信はすべて通常の投稿にする（仮決定 21）
- Web で状態を変えたときは、通知メッセージを書き換えない。同じタスクのボタンが、子タスクの通知とリマインドに複数残ることがあり、1 つで完了にした後に別のボタンを押しても、3 のとおり何も起きない
- 投稿済みの旧工程ボタン（`step_done:` / `step_start:`）を押したときは、「ブリーフの Discord 連携は終了しました。Web で操作してください」を返し、工程は変えない（仮決定 22）。`handlers/handleStepButton.ts` は呼ばなくなる（ファイルの削除は #267）

連携の設定画面（`DiscordBriefSettings.tsx`）の文言: 節の見出し「タスク管理 v2（ブリーフ）」を「タスクのスレッドとダイジェスト」に、説明を「進め方から作った親タスクごとにスレッドを立て、子タスクの完了をボタンで報告できます。毎朝、締切・遅延のダイジェストを送ります。」（Bot の権限の案内は現行のまま続ける）に、トグル「ブリーフごとにスレッドを立てる」を「進め方から作ったタスクにスレッドを立てる」に改める。

#### 12. 朝ダイジェストと締切前リマインド（PR I）

新しい定期実行（毎時 0 分、JST。現行の `briefDigest` と同じ起動条件）に置き換える。連携の設定の `digestEnabled` が `false` でなく、`digestTime` の時と一致するチームだけを処理する。送信先は `digestChannelId`、無ければ `channelId`。現行の `briefDigest` は export を外す（同じ PR で行い、2 通届く状態を作らない）。

対象のタスク（仮決定 24）

1. チームの状態（`TaskStatus`）を読み、完了でない状態の ID を集める。0 個なら何もしない
2. `columnId in` で未完了のタスクを読む
3. そのうち、未完了の子を持たないもの（読んだタスクのどれの `parentId` にもなっていないもの）を対象にする。単発タスクも対象になる（決定済み）

ダイジェストの内容（見出しは「今日のタスク」と日付）

- 今日が締切: 締切の日が今日の対象
- 締切を過ぎています: 締切の日が今日より前の対象。超過日数を添え、締切の早い順
- 担当が決まっていません: 担当者が無い対象。動画依頼のタスク（`videoRequestId`・`thumbnailRequestId` を持つ）は出さない（仮決定 18）
- 昨日からの変更: 直近 24 時間の `taskItemEvents` から、新しい最上位タスク（`item.created` で `itemId == rootId`。5 件までタイトルを出し、6 件以上は「新しいタスク N 件」）、最上位タスクごとの完了の件数（`item.status_changed` で変更後が完了の状態）、担当の変更の件数（`item.assignee_changed`）
- 「入力待ち」の節は無い（廃止）
- 各行は「最上位タスクのタイトル › タイトル — 担当者」。最上位自身は「タイトル — 担当者」
- 該当なしの節は省き、すべて該当なしなら投稿しない。2,000 文字を超える分は切り捨てる（現行と同じ）
- 締切の日は、終日なら `dueAt` の前日、時刻ありなら `dueAt` の日（JST）

締切前リマインド

- 連携の設定の `taskReminderDays`（未設定は `[1]`）の各日数について、対象のうち「締切の日 − 今日」がその日数に一致するものへ、1 件ずつ送る。`[]` のチームには送らない
- 本文は「{担当者} 【タイトル】の締切は M/D（今日 / 明日 / 3日後）です」と Web の URL（`/gantt?item={id}`）。担当者の表記は上記 10 と同じ
- 完了ボタン（上記 11 と同じ `custom_id`）を付ける。チームに完了の状態が 0 個のとき、または動画依頼のタスクには付けない（仮決定 1・18）
- 送信先は、最上位タスクが `discord` を持てばそのスレッド、無ければダイジェストの送信先
- 進め方の工程の `reminderDaysBefore` は読まない（決定済み）
- 1 チームの送信の失敗はログに残し、ほかのチームの処理を続ける（現行と同じ）

リマインドの日の設定

- 連携の設定画面（`DiscordBriefSettings.tsx`）の「朝のダイジェストを送る」の下に、「締切前リマインドを送る日」として「当日」「1 日前」「3 日前」のチェックボックスを置く（複数選択）。初期の表示は、設定が無ければ「1 日前」だけにチェック
- 保存 API（`src/app/api/discord/update-brief-settings/route.ts`）の本文に `taskReminderDays`（`0`・`1`・`3` だけを含む配列。重複は除く）を足し、`teams/{teamId}/discord/config` に保存する。それ以外の値を含むときは 400 を返す。メンバーのみ（現行と同じ）

AI 能力レジストリ: `src/lib/ai/capabilities/registry.ts` の `playbook_elicitation`・`playbook_learning`・`report_interpretation` の説明文の「ブリーフ」を「親タスク」、「工程」を「子タスク」に改める。`/settings/ai` の「AI にできること」に出る文言で、システムプロンプトには入らないため、プロンプトの版は上げない。段階（`planned` / `deferred`）は変えない。

#### 13. 完了した新タスクの自動削除（PR J）

新しい定期実行 `deleteCompletedTaskItems`（`functions/src/taskItems/deleteCompletedTaskItems.ts`）を足す。起動は現行の `deleteCompletedTasks` と同じ（毎日 0:30 JST、`asia-northeast1`）で、保持期間も同じ 7 日。基準時刻は「実行の時刻 − 7 日」。現行の `deleteCompletedTasks`（旧 `tasks`）は変えない（仮決定 43）。

チームごとに、次を行う。

1. チームの状態を読み、完了の状態（`role: 'done'` のすべて）の ID を集める。0 個なら、そのチームでは何もしない（現行と同じ）
2. `taskItems` を `columnId in`（完了の状態の ID）で読み、最上位（`parentId` が null）で、`updatedAt` が基準時刻より前のものを候補にする（仮決定 38・39）
3. 候補の最上位 1 件ごとに、1 つのトランザクションで次を行う
   1. 最上位と配下（`ancestorIds array-contains`）を読み直す。最上位が無ければ終わる
   2. 最上位と配下の全員が完了の状態にあり、全員の `updatedAt` が基準時刻より前のときだけ進む。1 件でも満たさなければ、何も書かずに終わる（仮決定 39）
   3. 最上位と配下の中に、`videoRequestId` か `thumbnailRequestId` を持つタスクがあれば、その依頼を読む。依頼が `thumbnailTaskId` を持ち、`status` と `thumbnailStatus` のどちらかが `completed` でなければ、何も書かずに終わる（現行と同じ条件。仮決定 40）。依頼が無ければ、そのまま進む
   4. 最上位と配下を削除し、最上位の `item.removed` を 1 件追記する（`before` にタイトル、`after` に配下の件数、`actorId` null、`source: 'system'`、`opId` と `seq: 0`。仮決定 41）。配下の記録は書かない（画面からの削除と同じ）
4. 削除した最上位の件数とタスクの件数を、ログに出す

- 1 つの最上位の書き込みは、最上位と配下（200 件まで）の削除と記録 1 件で、1 回のトランザクション（500 書き込み）に収まる。一部だけが消えた状態は作らない
- 依頼（`videoRequests`）は、定期実行では消さない。動画のタスクが消えると、タスクの削除のトリガー（上記 9。仮決定 17）が、依頼と、サムネのタスクと、その配下を削除する。サムネのタスクが先に消えると、同じトリガーが依頼の `thumbnailTaskId`・`thumbnailStatus` を null にする（`/video-requests` の依頼のカードから、サムネイル制作の表示が消える）。定期実行がサムネのタスクを先に削除していたときは、トリガーは依頼だけを削除し、サムネのタスクの `item.removed` を重ねて書かない（上記 9 の記録の件数の規則）。定期実行とトリガーのどちらが先に動いても、タスク 1 件の削除につき記録は 1 件を超えない
- 変更の記録（`taskItemEvents`）は消さない。追記した `item.removed` では、作成・変更の通知（上記 8）は送られず、要約（上記 10）も更新されない（最上位が無いため、何もせずに終わる）。朝ダイジェストの「昨日からの変更」にも出ない
- Discord のスレッド・要約・子タスクの通知には、何もしない（仮決定 42）
- 失敗したとき: エラーを投げ、実行を失敗として終える（成功扱いにしない）。それまでに削除した最上位は、取り消さない。残りは、次の日の実行で削除する。何度実行しても結果は同じになる
- 削除は取り消せない。画面に予告は出さず、復元の手段も無い（仮決定 44）
- 画面への影響
  - 一覧（`/gantt/list`）の「完了を含める」、ガント、`/team/{uid}`、AI のコンテキストは、削除されたタスクを出さなくなる。処理は変えない
  - 開いたままのタスク詳細ドロワーは、対象が消えると「タスクが見つかりません」になる（TA-049 の現行の挙動）
  - ダッシュボードの完了率と統計カードは、削除されたタスクを数えない（上記 5）

### 再利用

- 操作層 `createTaskItem`・`updateTaskItem`・`updateTaskItemDates`・`changeTaskItemStatus`、`TaskItemsPort`（`src/lib/taskItems/operations`）。Admin SDK 用の実装（`AdminTaskItemsPort`）を足す。`briefsAdmin.ts` と同じ作り
- 締切の日の計算: `src/lib/taskItems/dates.ts` の `lastDayOf`（画面側）。Functions 側は `functions/src/discord/` へ移した日数差の関数を使う
- 緊急度: `src/lib/urgency.ts` の `getUrgencyLevel` と `src/components/kanban/UrgencyChip.tsx`（一覧で使う。#267 で旧カンバンを削除するときに、置き場所を `src/components/gantt/` か `ui/` へ移す）
- 絞り込み: `src/lib/taskItems/gantt.ts` の `GanttSearch`
- Discord: `functions/src/discord/rest.ts`（`createPublicThread`・`sendMessage`・`editMessage`）、`resolveMention.ts`、`mentionFormat.ts`、`notifyDiscord.ts`、`src/app/api/discord/interactions/discordFollowUp.ts`
- AI: `canRegisterProposals`（`src/lib/ai/proposalPermission.ts`）、`generateSystemPrompt`、`parseProposal.ts`
- 自動削除: 現行の `functions/src/tasks/deleteCompletedTasks.ts` の起動の時刻・保持期間・動画依頼を見送る条件を踏襲する。記録（`opId`・`seq`）の書き方は、`functions/src/taskItems/write.ts`（PR G）のものを使う
- 画面: タスク詳細ドロワー（`TaskItemDrawer`）、`useTaskItemContext`、状態の購読（`src/stores/taskStatuses.ts`）、共通コンポーネント（`src/components/ui/`）
- 新規に作るもの: 一覧の並び・絞り込みの関数と画面、まとめて変える操作、Admin SDK のポート、Discord の操作者の照合、Functions 側の新タスクの書き込み（動画依頼用。操作層を import できないため）、新タスクの要約・通知・ダイジェストの本文を作る関数（I/O なし）と、それを呼ぶ Functions、完了ボタンの受け口
- 旧ブリーフ・旧タスクのコード（`src/lib/briefs/`、`functions/src/briefs/`、`src/lib/repositories/tasks.ts`、`src/stores/tasks.ts`）は、新しいコードから import しない。共有する関数は `functions/src/discord/` へ移す（仮決定 30）

### 互換性

- **旧タスク画面（`/tasks`）**: #267 まで表示と操作は変わらない。ただし、旧タスクは AI のコンテキスト・ダッシュボード・Discord `/risukerugg`・作成と変更の通知・動画依頼から外れる。旧タスクの作成・変更では通知が届かなくなる
- **旧ブリーフ画面（`/briefs`）**: #267 まで表示と操作は変わらない。Discord 連携（スレッドの作成、要約の更新、着手可能通知、ボタン、ダイジェスト、リマインド）は止まる。投稿済みのボタンを押すと、終了の案内が返る
- **`/team/{uid}`**: 旧工程を出さなくなる。旧工程は `/briefs/mine` で見られる（#267 まで）
- **スタッフ**: 新タスクでは作成と編集ができない。旧ブリーフでは #267 まで従来どおりできる
- **LIGHT の上限が効かなくなる**: LIGHT の「タスク作成は当月 5 件」は、`createTask` Function が旧 `tasks` を作るときだけ数えている。AI 相談・`/risukerugg`・ガント・一覧からの作成は新タスクになり、数えない。付け替えの後、上限が効くのは旧タスク画面（`/tasks`）からの作成だけになり、#267 で旧画面を削除すると、どこにも効かなくなる。プランの整備は、人が後で行う（決定済み）
- **Discord からのタスクの登録・更新**: Discord ユーザー名を登録していない所属者と、スタッフは、`/risukerugg` からタスクを登録・更新できなくなる（現行は、サーバーにいる誰でもできる）。登録・更新したタスクの作成者・最終更新者は、`'discord-bot'` ではなく本人の UID になる
- **完了ボタン**: 現行の工程ボタンは、サーバーの誰でも押せる（IN-025-1）。新タスクの完了ボタンは、Discord ユーザー名を登録したメンバーと、自分が担当者で子を持たないタスクのスタッフだけが押せる
- **当日のリマインドとダイジェストの重なり**: リマインドの日に「当日」を選んだチームでは、今日が締切のタスクが、同じ時刻に、ダイジェストの「今日が締切」とリマインドの両方に出る。リマインドは担当者へのメンションと完了ボタンを持ち、スレッドがあればスレッドに届く点が違う
- **単発タスクへのリマインド**: 現行の旧タスクにはリマインドが無い。新タスクでは、単発タスク（AI・`/risukerugg`・動画依頼から作ったものを含む）にも、ダイジェストとリマインドが届く
- **リマインドの日数**: 進め方の工程ごとの「リマインド日数」は新タスクに効かない。入力欄は #267 まで残るが、値は使われない
- **動画依頼**: 新しく作る依頼のタスクは、ガントと一覧に出る（旧カンバンには出ない）。付け替えの前に作った進行中の依頼は、#267 の移行が済むまで、納品・修正・承認が失敗する（仮決定 37）。完了した依頼は、現行と同じく、動画のタスクの自動削除に伴って削除される（「処理の流れ」13）
- **完了したタスクの自動削除**: 新タスクも、完了から 7 日で自動削除される。旧タスクとの違いは 3 つ。(1) 親子があるときは、最上位タスクと配下の全員が完了して 7 日たつまで、完了した子も残る。(2) 削除の記録（`item.removed`）が、変更の記録に残る。(3) サムネのタスクが動画のタスクより先に削除されると、依頼のカードからサムネイル制作の表示が消える。旧タスク（`tasks`）は、#267 まで現行どおり削除される
- **Discord を使わないチーム**: 連携の設定が無いチームでは、通知・スレッド・ダイジェスト・リマインドは何も送られず、タスクの作成・編集・完了・一覧・ダッシュボード・AI 相談は画面だけで行える。動画依頼は、現行どおり Discord 連携が要る
- **段階リリース**: ガントチャート(β)の表記は変えない。#266 の各 PR は develop に順に入れ、本番へは #267 と同じリリースで出す（未決 4）

## PR 分割

| PR   | 内容                                                                                                                                                                                 | 依存                                                                                                                                         | 本番作業                                                                                                     |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 仕様 | 本書と、決定済みの分の正本・共通用語                                                                                                                                                 | なし                                                                                                                                         | なし                                                                                                         |
| A    | スタッフの権限（rules、操作層の `changeTaskItemStatus`、タスク詳細ドロワー、`check-task-item-rules.mjs`）                                                                            | なし                                                                                                                                         | rules のデプロイ                                                                                             |
| B    | 操作層の土台（`opId`・`seq`、作成時の状態、まとめて変える操作、操作の文脈、Admin SDK のポート、型の 5 項目、Discord の操作者の照合）                                                 | なし                                                                                                                                         | なし                                                                                                         |
| C    | 一覧（`/gantt/list`）、`/team/{uid}` の「担当中のタスク」、ダッシュボード（完了率・統計カード・プレビュー）                                                                          | A（ドロワーでスタッフが状態を変えるため）                                                                                                    | なし                                                                                                         |
| D    | AI 相談（Web）: コンテキスト、プロンプトと版、提案の検証、登録、ピン留め                                                                                                             | B、C（一覧の並びの関数 `list.ts` と、リンク先の `/gantt/list` を使うため）                                                                   | なし                                                                                                         |
| E    | Discord `/risukerugg`: コンテキスト、照合、登録・更新                                                                                                                                | B、D（プロンプトとコンテキストの形を共有するため。D を経て C にも依る）                                                                      | なし                                                                                                         |
| F    | タスク作成・変更の通知の付け替え                                                                                                                                                     | B                                                                                                                                            | Functions のデプロイ（新しいトリガーの追加、旧 `notifyTaskCreated`・`notifyTaskUpdated` の削除）             |
| G    | 動画依頼の付け替え（Functions の書き込み、納品、削除のトリガー）                                                                                                                     | B                                                                                                                                            | Functions のデプロイ。#267 の移行と同じ作業で行う（仮決定 37）                                               |
| H    | `TaskItem.discord` の記録、スレッド・要約・子タスクの通知（Functions）、完了ボタンの受け口、旧工程ボタンの案内、旧ブリーフのトリガーの停止、連携の設定画面の文言、共有する関数の移動 | A（ボタンが同じ権限判定を使うため）、B                                                                                                       | Functions のデプロイ（新しいトリガーの追加、旧ブリーフのトリガー 3 本の削除）                                |
| I    | 新タスクのダイジェストと締切前リマインド、リマインドの日の設定、旧 `briefDigest` の停止、AI 能力レジストリの文言、正本・共通用語の仕上げ                                             | H（スレッドへの送信、完了ボタン、移した関数を使うため）                                                                                      | Functions のデプロイ（新しい定期実行の追加、旧 `briefDigest` の削除）                                        |
| J    | 完了した新タスクの自動削除（定期実行 `deleteCompletedTaskItems`）                                                                                                                    | B（記録の `opId`・`seq`、型の `videoRequestId`・`thumbnailRequestId`）、G（依頼の片付けのトリガーと、Functions 側の記録の書き方 `write.ts`） | Functions のデプロイ（新しい定期実行の追加）。本番での最初の実行で、条件を満たす新タスクがまとめて削除される |

- 並行できる組: A と B。その後は、C → D → E、F、G → J、H → I の 4 本の流れを並行できる（C は A、F・G は B、H は A と B の後に始められる。D は B と C の両方の後、J は G の後）
- 触るファイルの重なり: `src/lib/taskItems/operations/index.ts` を A（`changeTaskItemStatus` のスタッフの判定）と B（`opId`・`seq`、作成時の状態、`applyTaskItemUpdate`、操作の文脈）が両方変える。`tests/unit/taskItems/operations.test.ts` も同じ。A と B を並行するときは、後からマージする側が develop でリベースして重なりを解く。`functions/src/index.ts` を F・G・H・I・J が 1〜2 行ずつ変える。`src/app/api/discord/interactions/route.ts` は B（`username`）と H（`item_done` と旧工程ボタン）が変える。E は `route.ts` を変えず、`handleButtonClick.ts` へ渡す引数（ユーザー名）は B で通しておく
- Functions のデプロイで、export を外した関数の削除の確認が出る。本番のデプロイと、削除の確認は人の作業とする
- 本番作業をいつ行うかは未決 4。本書は、#267 の移行と同じ作業でまとめて行う前提で書いている
- 受入条件との対応は「受入条件」の各節の見出しに書く

## 受入条件

日時は JST。操作者を書いていない条件は、メンバーが操作する。「完了の状態」は `role: 'done'` の状態、「担当スタッフ」はそのタスクの担当者であるスタッフ、「未完了」は完了の状態でないことを指す。例のチームの状態は、順に「未着手」「作業中」「確認待ち」「完了」（完了だけが `role: 'done'`）とする。AC-119 以降は、既存の番号を変えないよう、該当する節の表の末尾に置いている。AC-124〜133 と AC-135 は、完了した新タスクの自動削除（PR J）の節にまとめ、AC-134 は動画依頼（PR G）の節の末尾に置いている。「（PR X・Y のうち後にマージされる PR で確認する）」と書いた条件は、その PR の受入条件として扱う。

### スタッフの権限（PR A）

| ID     | 入力・操作                                                                                                                                                                                                       | 期待結果                                                                                                                                                                                             |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-1   | 担当スタッフが、子を持たないタスクの詳細ドロワーを開き、状態を「未着手」から「作業中」に変える                                                                                                                   | 状態の入力欄だけが出ている。変更が保存され、`taskItemEvents` に `item.status_changed`（`actorId` がそのスタッフの UID、`source` が `web`）が 1 件追記される。`updatedBy` がそのスタッフの UID になる |
| AC-2   | スタッフが、自分が担当者でないタスクの詳細ドロワーを開く                                                                                                                                                         | 状態を含め、編集の入力欄・子タスクの追加・付け替え・削除のボタンが出ない                                                                                                                             |
| AC-3   | 担当スタッフが、子を 1 件持つタスクの詳細ドロワーを開く。操作層 `changeTaskItemStatus` を直接呼ぶ                                                                                                                | 状態の入力欄が出ない。操作層は `permission-denied` を返し、何も保存されない                                                                                                                          |
| AC-4   | 担当スタッフが、`taskItems` へ `columnId`・`updatedAt`・`updatedBy` だけの更新を直接送る                                                                                                                         | rules で許可される                                                                                                                                                                                   |
| AC-5   | 担当スタッフが、`taskItems` へ `title`、`assigneeId`、`dueAt`、`parentId` のいずれかを含む更新を直接送る。作成・削除を直接送る                                                                                   | すべて rules で拒否される                                                                                                                                                                            |
| AC-6   | スタッフが、自分が担当者でないタスクへ `columnId` だけの更新を直接送る                                                                                                                                           | rules で拒否される                                                                                                                                                                                   |
| AC-7   | スタッフが、`taskItemEvents` へ、自分が担当者のタスクの `itemId` で、`actorId` が本人・`type` が `item.status_changed` の記録を追記する。`actorId` が他人の記録、`type` が `item.title_changed` の記録を追記する | 前者は許可され、後の 2 つは拒否される                                                                                                                                                                |
| AC-8   | メンバーが担当者を別の所属者に変えた後、元の担当スタッフが状態を変える                                                                                                                                           | 操作層と rules の両方で拒否される                                                                                                                                                                    |
| AC-9   | スタッフがガントを開く                                                                                                                                                                                           | 「タスクを追加」は出ない（変更なし）                                                                                                                                                                 |
| AC-10  | メンバーが、子を 3 件持つ親の状態を「完了」に変える                                                                                                                                                              | 親と子 3 件の状態が「完了」になる（変更なし。task-items-gantt.md の AC-13）                                                                                                                          |
| AC-119 | 担当スタッフが、子を 2 件持つタスク（親と子は「未着手」）へ、`columnId` を「作業中」にする `columnId`・`updatedAt`・`updatedBy` だけの更新を直接送る                                                             | rules で許可される（未決 5 の決定 (a)。NFR-006 の例外）。そのタスクの状態だけが「作業中」になり、子 2 件の状態は「未着手」のまま変わらない                                                           |
| AC-120 | スタッフが、`taskItemEvents` へ、自分が担当者でないタスクの `itemId` で、`actorId` が本人・`type` が `item.status_changed` の記録を追記する。存在しないタスクの `itemId` で同じ記録を追記する                    | どちらも rules で拒否される                                                                                                                                                                          |

### 操作層の土台（PR B）

ユニットテスト（メモリのポート）と、Emulator での Admin SDK のポートのテストで確認する。

| ID    | 入力・操作                                                                                                                                                                                                                         | 期待結果                                                                                                                                                |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-11 | 親（12/1〜12/10）の子の日時を 12/5〜12/15 に変える（`updateTaskItemDates`）                                                                                                                                                        | 記録が 2 件できる。子の `item.dates_changed` が `seq: 0`、親の `item.dates_changed` が `seq: 1` で、2 件の `opId` が同じ値になる                        |
| AC-12 | 単発タスクを 2 回続けて作る                                                                                                                                                                                                        | それぞれの `item.created` が `seq: 0` で、`opId` は 2 件で異なる                                                                                        |
| AC-13 | `createTaskItem` に `columnId` として「作業中」の ID を渡す。存在しない ID を渡す。渡さない                                                                                                                                        | 順に、「作業中」、先頭の「未着手」、「未着手」で作られる                                                                                                |
| AC-14 | `applyTaskItemUpdate` に、タイトル「A」→「B」、担当者なし → 所属者 X、状態「未着手」→「完了」を渡す                                                                                                                                | 1 回の commit で 3 項目が変わる。記録は `item.title_changed`・`item.assignee_changed`・`item.status_changed` の 3 件で、`opId` が同じ、`seq` が 0・1・2 |
| AC-15 | 子（12/8〜12/10）を持つタスクに、`applyTaskItemUpdate` でタイトルの変更と、締切 12/5 への変更を渡す                                                                                                                                | `invalid-dates` で失敗し、タイトルも変わらない。記録は 1 件もできない                                                                                   |
| AC-16 | `applyTaskItemUpdate` に、現在と同じ値だけを渡す                                                                                                                                                                                   | commit されず、記録もできない                                                                                                                           |
| AC-17 | 文脈 `{ actorId: null, role: 'system', source: 'discord' }` で `changeTaskItemStatus` を呼ぶ。`role: null` で呼ぶ                                                                                                                  | 前者は保存され、タスクの `updatedBy` が `'discord-bot'`、記録の `actorId` が null、`source` が `discord` になる。後者は `permission-denied`             |
| AC-18 | `AdminTaskItemsPort` に Firestore のトランザクションを渡して `changeTaskItemStatus` を呼び、その後でトランザクションを失敗させる                                                                                                   | タスクも記録も変わらない                                                                                                                                |
| AC-19 | `discord`・`videoRequestId`・`thumbnailRequestId`・`opId`・`seq` を持たない既存のドキュメントを読む                                                                                                                                | タスクの 3 項目は null、記録の `opId` は未設定、`seq` は 0 として読める                                                                                 |
| AC-20 | `resolveDiscordActor` を、(1) ID が所属者 1 人の `discordUserId` と一致、(2) ID は不一致でユーザー名 `Taro_01` が所属者 1 人の `discordUsername`（`taro_01`）と一致、(3) どちらも不一致、(4) ユーザー名が所属者 2 人と一致、で呼ぶ | (1)(2) はその所属者の UID とロールを返す。(3) は `unregistered`、(4) は `ambiguous` を返す                                                              |

### 一覧・所属者詳細・ダッシュボード（PR C）

| ID     | 入力・操作                                                                                                                                         | 期待結果                                                                                                                                                                                                  |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-21  | `/gantt` を開き、「一覧」を選ぶ                                                                                                                    | `/gantt/list` へ移り、未完了のタスクが 1 件 1 行で出る。完了の状態のタスクは出ない。列は、状態・カテゴリ・タイトル・締切・担当者・緊急度                                                                  |
| AC-22  | 「完了を含める」を入れる                                                                                                                           | 完了の状態のタスクも出て、緊急度に「完了」が出る                                                                                                                                                          |
| AC-23  | 今日が 12/10 で、締切 12/8（終日）、12/10 15:00、12/10（終日）、12/12（終日）、12/20（終日）、日時なしの未完了のタスクがある                       | この順に並ぶ（同じ 12/10 では、時刻ありの 15:00 が先、終日が後）。締切の列は `12/8`、`12/10 15:00`、`12/10`、`12/12`、`12/20`、空。緊急度は「2日超過」「今日まで」「今日まで」「もうすぐ」、空、空        |
| AC-24  | 親「動画A」の子「編集」と、単発タスク「備品購入」がある                                                                                            | 「編集」の行には「動画A」が小さく添えられる。「備品購入」には添えられない。親「動画A」自身も 1 行として出る                                                                                               |
| AC-25  | 担当者に所属者 X を選ぶ。さらにタイトルに「編集」と入れる                                                                                          | X が担当者のタスクだけが出る。続けて、そのうちタイトルに「編集」を含むものだけが出る                                                                                                                      |
| AC-26  | `/gantt/list?assignee={X の UID}` を開く                                                                                                           | 担当者の絞り込みに X が入った状態で開く                                                                                                                                                                   |
| AC-27  | 行を選ぶ。ドロワーで状態を「完了」に変える                                                                                                         | URL が `/gantt/list?item={id}` になり、タスク詳細ドロワーが開く。変更後、「完了を含める」を入れていなければ、その行が一覧から消える                                                                       |
| AC-28  | 担当スタッフが、一覧から自分の担当タスク（子なし）を開いて状態を変える                                                                             | AC-1 と同じ結果になる                                                                                                                                                                                     |
| AC-29  | 未完了のタスクが無い状態で開く。画面幅 767px で開く                                                                                                | 前者は「タスクはありません」と出る。後者は表ではなく 1 タスク 1 行のリストで、タイトル・状態名・締切・担当者・緊急度が出る                                                                                |
| AC-30  | `/team/{X の UID}` を開く。X は、未完了の子タスク 1 件と、完了の単発タスク 1 件を担当している                                                      | 「担当中のタスク 1」と出て、子タスクの行に最上位タスクのタイトル・タイトル・状態名・締切が出る。完了のタスクと「担当中の工程」は出ない。行から `/gantt/list?item={id}` へ移る                             |
| AC-31  | 旧 `tasks` が 4 件（うち完了の列に 1 件）、新タスクが「親 1 件 + 子 3 件（うち完了に 2 件）」と単発 1 件（未完了）ある状態で、ダッシュボードを開く | タスク完了率が 50% になる（分子 2、分母 3 + 1 = 4。親と旧 `tasks` は数えない）。「完了タスク数」は 2、「今月のタスク数」は 4                                                                              |
| AC-32  | 完了の状態が 2 つあり、それぞれに子を持たないタスクが 1 件ずつ、未完了に 2 件ある                                                                  | 完了率が 50% になる（両方の完了の状態が数えられる）                                                                                                                                                       |
| AC-33  | 完了の状態が 0 個。または新タスクが 0 件                                                                                                           | どちらも 0% と出る                                                                                                                                                                                        |
| AC-34  | 未完了で子を持たないタスクが 8 件ある状態で、ダッシュボードを開く                                                                                  | 「締切が近いタスク」に、締切の早い順に 6 件のカードが出る。旧 `tasks` のタスクは出ない。カードを押すと `/gantt/list?item={id}` へ、「すべて見る」を押すと `/gantt/list` へ移る                            |
| AC-35  | 新タスクの読み込みが失敗する（リポジトリ関数が reject する。ユニットテストで確認）                                                                 | 率・統計・プレビューは出ず、エラーが表示される                                                                                                                                                            |
| AC-121 | `/gantt` から、キーボードだけで「一覧」へ切り替え、担当者で絞り込み、行を移動し、タスク詳細を開く。一覧の行を読み上げ用の名前で確認する            | マウスを使わずに 4 つの操作ができる。行の読み上げ用の名前に、タイトル・状態名・締切が入っている。状態の列には状態名、緊急度の列には文言が文字で出ている。「一覧」の切り替えに `aria-current` が付いている |

### AI 相談（PR D）

| ID    | 入力・操作                                                                                                                                                 | 期待結果                                                                                                                                                                                                                      |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-36 | 新タスクに未完了 35 件・完了 3 件、旧 `tasks` に 2 件ある状態で `/chat` からメッセージを送る（API へ渡すコンテキストをユニットテストで確認）               | `tasks` に、未完了の新タスクが締切の早い順に 30 件入る。完了の新タスクと旧 `tasks` は入らない。子タスクには `parentTitle` が入る                                                                                              |
| AC-37 | 提案 `{"type":"task","title":"サムネ作成","dueDate":"2026-12-20","assigneeName":"田中","columnName":"作業中"}` を登録する                                  | 新タスクに、単発タスク「サムネ作成」（終日 12/20〜12/20、担当者 田中、状態「作業中」）ができる。記録は `item.created`（`actorId` が本人の UID、`source` が `ai`）。旧 `tasks` には何もできず、`monthlyTaskCount` は変わらない |
| AC-38 | `dueDate` と `columnName` の無い `task` の提案を登録する                                                                                                   | 日時なし、状態「未着手」の単発タスクができる                                                                                                                                                                                  |
| AC-39 | 終日 12/10〜12/15 のタスクへの提案 `{"type":"task_update","taskId":"{id}","changes":{"title":"新","dueDate":"2026-12-08","columnName":"完了"}}` を登録する | 1 回の保存で、タイトルが「新」、日時が終日 12/8〜12/8、状態が「完了」になる。記録 3 件の `opId` が同じ値になる                                                                                                                |
| AC-40 | `changes` が `{"dueDate":null}` の提案を、日時のあるタスク（子なし）に登録する。日時を持つ子がいるタスクに登録する                                         | 前者は日時が外れる。後者は何も保存されず、提案カードがエラーの表示になる                                                                                                                                                      |
| AC-41 | スタッフが、`task` を含む提案を受け取る                                                                                                                    | 登録できない（現行と同じ表示）。スケジュールだけの提案は登録できる                                                                                                                                                            |
| AC-42 | メンバーが新タスクの詳細ドロワーで「AIに相談」を押す。スタッフがドロワーを開く。旧タスク詳細モーダルを開く                                                 | メンバーは、そのタスクをピン留めした `/chat` へ移り、コンテキストの「対象タスク」にそのタスクが入る。スタッフのドロワーと、旧モーダルには「AIに相談」が出ない                                                                 |
| AC-43 | `pnpm vitest run tests/unit/ai` を実行する                                                                                                                 | 成功する。プロンプトの版が上がり、`changelog` の先頭にこの変更の 1 行があり、スナップショットが新しい文言になっている                                                                                                         |

### Discord `/risukerugg`（PR E）

| ID    | 入力・操作                                                                                                                  | 期待結果                                                                                                                                                                                        |
| ----- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-44 | Discord ユーザー名を登録済みのメンバーが、`/risukerugg message:サムネ作成をタスクにして` を実行し、提案の「登録する」を押す | 新タスクに単発タスク「サムネ作成」ができる。`createdBy`・`updatedBy` と記録の `actorId` がそのメンバーの UID、`source` が `discord` になる。旧 `tasks` には何もできない。完了のメッセージが返る |
| AC-45 | 同じメンバーが、既存の新タスクの締切と担当者を変える `task_update` の提案を確定する                                         | 1 回の保存で両方が変わり、記録 2 件の `opId` が同じ値になる。提案メッセージには、変更前 → 変更後が新タスクの値で出ている                                                                        |
| AC-46 | Discord ユーザー名を登録済みのスタッフが、`task` の提案を確定する                                                           | タスクはできない。「タスクの登録・更新はメンバーのみ行えます」と返る                                                                                                                            |
| AC-47 | Discord ユーザー名を登録していない所属者、所属者でない Discord ユーザーが、`task` の提案を確定する                          | タスクはできない。登録を案内するメッセージが返る                                                                                                                                                |
| AC-48 | 同じ Discord ユーザー名を 2 人の所属者が登録している状態で、その Discord ユーザーが `task` の提案を確定する                 | タスクはできない。複数の所属者に登録されている旨が返る                                                                                                                                          |
| AC-49 | スタッフが、スケジュール 1 件とタスク 1 件を含む提案を確定する                                                              | スケジュールもタスクも登録されない。セッションは残る                                                                                                                                            |
| AC-50 | Discord ユーザー名を登録していない所属者が、スケジュールだけの提案を確定する                                                | スケジュールが登録される（変更なし）                                                                                                                                                            |
| AC-51 | `/risukerugg message:今のタスクを教えて` を実行する（コンテキストをユニットテストで確認）                                   | AI に渡す【タスク一覧】に、未完了の新タスクだけが入る。旧 `tasks` は入らない                                                                                                                    |
| AC-52 | `/risukerugg` で作成したタスクについて、通知チャンネルを確認する（PR E・F のうち後にマージされる PR で確認する）            | 「タスクが追加されました」は届かない                                                                                                                                                            |

### タスク作成・変更の通知（PR F）

通知の設定は、`notifyOnTaskCreate`・`notifyOnTaskUpdate` とも有効とする。

| ID    | 入力・操作                                                                       | 期待結果                                                                                                                 |
| ----- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| AC-53 | 画面から、単発タスク「備品購入」（担当者 田中）を作る                            | 通知チャンネルに「📝 タスクが追加されました」が 1 通届き、タイトル「備品購入」、ステータス「未着手」、担当「田中」が出る |
| AC-54 | 進め方（工程 5 件）から親「動画A」を生成する                                     | 「タスクが追加されました」が 1 通だけ届き、タイトル「動画A」と「子タスク 5 件」が出る。子の分は届かない                  |
| AC-55 | 子を 3 件持つ親「動画A」の状態を「完了」に変える                                 | 「✏️ タスクが更新されました」が 1 通だけ届き、ステータス「未着手 → 完了（配下 3 件も同じ状態）」が出る                   |
| AC-56 | 親（12/1〜12/10）の子の締切を 12/15 に変え、親が 12/15 まで広がる                | 「タスクが更新されました」が 1 通だけ届き、子の締切の変更だけが出る。親の日時の変更は出ない                              |
| AC-57 | AI から、1 つのタスクのタイトル・担当者・状態を同時に変える                      | 「タスクが更新されました」が 1 通だけ届き、3 項目の変更前 → 変更後が出る                                                 |
| AC-58 | タスクのカテゴリだけ、説明だけ、開始だけを変える。親を付け替える。削除する       | どれも通知は届かない                                                                                                     |
| AC-59 | `notifyOnTaskCreate` を `false` にして作成する。連携の設定が無いチームで作成する | どちらも通知は届かず、タスクは作られる                                                                                   |
| AC-60 | 旧タスク画面（`/tasks`）でタスクを作成・変更する                                 | 通知は届かない                                                                                                           |
| AC-61 | Discord への送信が失敗する（送信の関数が失敗を返す。ユニットテストで確認）       | タスクの作成・変更は保存されたままで、失敗がログに残る                                                                   |

### 動画依頼（PR G）

カテゴリ設定の動画依頼の列は、送信待ち「未着手」、制作中「作業中」、納品確認待ち「確認待ち」とする。

| ID     | 入力・操作                                                                                                                                                                                                                                                                                   | 期待結果                                                                                                                                                                                                                                                                                                                                  |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-62  | サムネ制作が有効なチームで、タイトル「新作」、編集内容「カット編集」、編集開始日 12/10、初稿納期 12/15、完パケ納期 12/20 の動画依頼を作る                                                                                                                                                    | 新タスクに、単発タスク「動画依頼: 新作」（説明「カット編集」、終日 12/10〜12/20、担当者なし、`videoRequestId` あり）と「サムネイル制作: 新作」（終日 12/10〜12/20、`thumbnailRequestId` あり）ができる。旧 `tasks` には何もできない。依頼の `taskId`・`thumbnailTaskId` が新タスクの ID になる                                            |
| AC-63  | 編集開始日を入れずに、完パケ納期 12/20 の動画依頼を作る                                                                                                                                                                                                                                      | 動画のタスクの日時が、終日 12/20〜12/20 になる                                                                                                                                                                                                                                                                                            |
| AC-64  | AC-62 の依頼の Discord への送信が完了する                                                                                                                                                                                                                                                    | 2 つのタスクの状態が「作業中」になる。記録は各 1 件の `item.status_changed`（`actorId` null、`source` が `system`）                                                                                                                                                                                                                       |
| AC-65  | 依頼のタイトルを「新作2」、完パケ納期を 12/25 に変える                                                                                                                                                                                                                                       | 2 つのタスクのタイトルが「動画依頼: 新作2」「サムネイル制作: 新作2」、締切が 12/25 になる                                                                                                                                                                                                                                                 |
| AC-66  | 動画のタスクに子タスクを 1 件足した後、依頼の完パケ納期を 12/25 に変える                                                                                                                                                                                                                     | 依頼は保存される。動画のタスクのタイトル・説明は依頼に合わせて変わり、日時は変わらない                                                                                                                                                                                                                                                    |
| AC-67  | 担当編集者（所属者でない Discord ユーザー）が、スレッドの「納品URLを追加・再納品」から URL を送る                                                                                                                                                                                            | 動画のタスクの状態が「確認待ち」になる。記録は `actorId` null、`source` が `discord`、タスクの `updatedBy` は `'discord-bot'`。依頼は納品確認待ちになる                                                                                                                                                                                   |
| AC-68  | 同じ納品の操作が 2 回届く（同じ interaction の ID）                                                                                                                                                                                                                                          | 2 回目は何も変わらない（現行と同じ）                                                                                                                                                                                                                                                                                                      |
| AC-69  | メンバーが、修正を依頼する。その後の納品を承認する                                                                                                                                                                                                                                           | 動画のタスクの状態が、順に「作業中」「完了」になる                                                                                                                                                                                                                                                                                        |
| AC-70  | サムネを修正に戻す。その後、承認する                                                                                                                                                                                                                                                         | サムネのタスクの状態が、順に「作業中」「完了」になる                                                                                                                                                                                                                                                                                      |
| AC-71  | 完了の状態が 2 つ（`order` 3 と 4）あるチームで、依頼を承認する                                                                                                                                                                                                                              | 動画のタスクが、`order` が 3 の完了の状態になる                                                                                                                                                                                                                                                                                           |
| AC-72  | サムネのタスクに子タスクを 1 件足した後、ガントから、動画のタスクを削除する                                                                                                                                                                                                                  | トリガーにより、依頼と、サムネのタスクと、サムネのタスクの子が削除される。サムネのタスクの `item.removed`（`actorId` null、`source` が `system`）が 1 件追記される                                                                                                                                                                        |
| AC-73  | ガントから、サムネのタスクを削除する                                                                                                                                                                                                                                                         | 依頼の `thumbnailTaskId`・`thumbnailStatus` が null になる。依頼と動画のタスクは残る                                                                                                                                                                                                                                                      |
| AC-74  | 依頼の `taskId` が指す新タスクが無い状態で、納品・修正の依頼・承認を行う                                                                                                                                                                                                                     | どれも失敗し、依頼は変わらない。修正の依頼・承認には「対応するタスクが見つかりません」が返る                                                                                                                                                                                                                                              |
| AC-75  | AC-62 の作成と AC-64 の変更について、通知チャンネルを確認する（PR F・G のうち後にマージされる PR で確認する）                                                                                                                                                                                | 「タスクが追加されました」が 2 通、「タスクが更新されました」が 2 通届く（現行と同じ件数）                                                                                                                                                                                                                                                |
| AC-122 | 動画のタスクの削除のトリガーで、書き込みを失敗させる（ユニットテストで確認）。その状態で、依頼の承認を行う。同じ削除のイベントで、トリガーをもう一度実行する（書き込みは成功させる）。さらにもう一度実行する                                                                                 | 1 回目は、トリガーがエラーを投げ（成功扱いにならない）、ログにチームの ID と依頼の ID が出る。依頼・サムネのタスク・その子は 1 件も消えずに残り、依頼の `taskId` は存在しないタスクを指す。承認は「対応するタスクが見つかりません」で失敗する。2 回目で、依頼・サムネのタスク・その子が削除される。3 回目は、何も書かずに終わる           |
| AC-134 | サムネ付きの動画依頼について、(1) ガントから、サムネのタスクを削除し、続けて動画のタスクを削除する、(2) 動画のタスクとサムネのタスクを同じ親タスクの子に付け替えた後、ガントからその親タスクを削除する、(3) サムネのタスクを動画のタスクの子に付け替えた後、ガントから動画のタスクを削除する | どれも、2 つのタスクと依頼が削除される。`item.removed` は、(1) はサムネのタスクが 1 件・動画のタスクが 1 件（どちらも `actorId` が操作したメンバーの UID、`source` が `web`）、(2) は親タスクの 1 件だけ（動画のタスク・サムネのタスクは 0 件）、(3) は動画のタスクの 1 件だけ（サムネのタスクは 0 件）。どれも、トリガーは記録を書かない |

### スレッド・要約・完了ボタン（PR H）

| ID     | 入力・操作                                                                                                        | 期待結果                                                                                                                                                                                                                                                                                                          |
| ------ | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-76  | Bot 連携済みのチームで、進め方（工程 3 件）から親タスクを生成する                                                 | 親チャンネルに、親タスクのタイトルの公開スレッドが 1 本できる。先頭に要約（タイトル・状態名・締切・進捗 0/3・子 3 行・URL）が投稿され、続けて子タスクの通知が `order` 順に 3 件投稿される。親タスクの `discord` に `threadId`・`summaryMessageId`・`channelId` が入り、親の `updatedAt`・`updatedBy` は変わらない |
| AC-77  | 単発タスクを作成する。進め方を使わずに作った親に子を追加する。動画依頼を作る                                      | どれもスレッドは作られない                                                                                                                                                                                                                                                                                        |
| AC-78  | `briefThreadsEnabled` が `false` のチーム、Bot 未連携のチームで、進め方から生成する                               | スレッドは作られず、親と子は通常どおりできる                                                                                                                                                                                                                                                                      |
| AC-79  | スレッドを持つ親の子の、タイトル・状態・担当者・日時を 1 つずつ変える                                             | 変更のたびに、要約メッセージが変更後の内容に書き換わる                                                                                                                                                                                                                                                            |
| AC-80  | スレッドを持つ親（子 3 件）の状態を変える                                                                         | 子 3 件も同じ状態になり、要約メッセージの書き換えは 1 回だけ行われる                                                                                                                                                                                                                                              |
| AC-81  | スレッドを持つ親に、子を追加する。その子に、さらに子を追加する                                                    | 前者は、その子の通知が 1 件投稿され、要約に行が増える。後者は、通知は投稿されず、要約の進捗の件数だけが変わる                                                                                                                                                                                                     |
| AC-82  | スレッドを持つ親の子を、別の親へ付け替える                                                                        | 付け替え前の親の要約から、その子の行が消える。付け替え先がスレッドを持てば、その要約に行が増える                                                                                                                                                                                                                  |
| AC-83  | スレッドを持つ親を削除する                                                                                        | Discord のスレッド・要約・通知は、削除も書き換えもされない。その後に通知の完了ボタンを押すと、「タスクが見つかりません」と返る                                                                                                                                                                                    |
| AC-84  | 子タスクの通知を確認する（担当者が Discord ユーザー名を登録済みで解決できる場合、未登録の場合、担当者なしの場合） | それぞれ、メンション、アプリの表示名（メンションなし。登録の案内は無い）、「担当未定」が出る。ボタンは「完了」と「Web で開く」で、「着手」は無い                                                                                                                                                                  |
| AC-85  | メンバー（Discord ユーザー名を登録済み）が、子タスクの通知の「完了」を押す                                        | タスクが「完了」になる。`taskItemEvents` に `item.status_changed`（`actorId` がそのメンバーの UID、`source` が `discord`）が追記され、`updatedBy` がその UID になる。元のメッセージが「完了しました」に変わり、ボタンが消える。要約の進捗が 1 件進む                                                              |
| AC-86  | 担当スタッフ（登録済み）が、子を持たない担当タスクの「完了」を押す                                                | AC-85 と同じ結果になる                                                                                                                                                                                                                                                                                            |
| AC-87  | 担当者でないスタッフ（登録済み）が「完了」を押す                                                                  | タスクは変わらない。「完了にできるのは、メンバーと、このタスクを担当しているスタッフだけです」と返り、元のメッセージとボタンは残る                                                                                                                                                                                |
| AC-88  | Discord ユーザー名を登録していない所属者、チームに所属していない Discord ユーザーが「完了」を押す                 | タスクは変わらない。登録を案内するメッセージが返り、元のメッセージとボタンは残る                                                                                                                                                                                                                                  |
| AC-89  | 同じ Discord ユーザー名を 2 人の所属者が登録している状態で、その Discord ユーザーが「完了」を押す                 | タスクは変わらない。複数の所属者に登録されている旨が返る                                                                                                                                                                                                                                                          |
| AC-90  | Web で完了にしたタスクの通知の「完了」を、メンバーが押す。登録していない所属者が押す                              | どちらも、タスクは変わらず、元のメッセージは書き換わらず、返信も投稿されない。受け口は Discord に `type: 6` を返している（Discord 側に失敗の表示が出ない）                                                                                                                                                        |
| AC-91  | 完了の状態が 2 つ（`order` 3 と 4）あるチームで、「完了」を押す                                                   | タスクが、`order` が 3 の完了の状態になる                                                                                                                                                                                                                                                                         |
| AC-92  | 連携していない別のサーバーから、`custom_id` を同じにしたボタンの操作を送る                                        | タスクは変わらない。「このサーバーはチームに連携されていません」と返る                                                                                                                                                                                                                                            |
| AC-93  | 完了の状態が 0 個のチームで、進め方から生成する                                                                   | 子タスクの通知に「完了」ボタンが付かない（「Web で開く」だけ）                                                                                                                                                                                                                                                    |
| AC-94  | Discord への送信が失敗する（送信の関数が失敗を返す。ユニットテストで確認）                                        | タスクの作成・変更は保存されたままで、失敗がログに残る                                                                                                                                                                                                                                                            |
| AC-95  | 旧ブリーフを作成する。旧工程の状態を Web で変える                                                                 | Discord にスレッド・要約・着手可能通知は投稿されない。ブリーフと工程は、画面では変更前と同じに作成・変更できる                                                                                                                                                                                                    |
| AC-96  | PR H より前に投稿された旧工程の通知の「完了」「着手」を押す                                                       | 工程は変わらない。「ブリーフの Discord 連携は終了しました。Web で操作してください」と返る                                                                                                                                                                                                                         |
| AC-97  | `/integrations/discord` を開く                                                                                    | 節の見出しが「タスクのスレッドとダイジェスト」になり、「ブリーフ」「工程」「着手」の語が無い。設定の保存は従来どおりできる                                                                                                                                                                                        |
| AC-123 | 担当スタッフ（登録済み）が、子を 1 件持つ担当タスクの通知の「完了」を押す                                         | タスクと子は変わらない。「完了にできるのは、メンバーと、このタスクを担当しているスタッフだけです」と返り、元のメッセージとボタンは残る                                                                                                                                                                            |
| AC-136 | スレッドは作れたが、要約の投稿が失敗する。その後、子タスクを変更する（ユニットテストで確認）                      | 親タスクの `discord` に `threadId`・`channelId` が入り、`summaryMessageId` は null。失敗がログに残る。次の変更で要約がスレッドへ投稿され、`summaryMessageId` が入る。投稿し直しも失敗したときは null のままで、ログに残る                                                                                         |

### ダイジェスト・リマインド（PR I）

`digestTime` は `09:00`、今日は 12/10 とする。

| ID     | 入力・操作                                                                                                                                   | 期待結果                                                                                                                                                                            |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-98  | 9:00 の定期実行が走る。未完了で子を持たないタスクが、締切 12/10、12/9、12/11、担当者なし（日時なし）、の 4 件ある                            | ダイジェストの送信先に「今日のタスク」が 1 通届く。「今日が締切」に 1 件、「締切を過ぎています」に 1 件（1日超過）、「担当が決まっていません」に 1 件が出る。「入力待ち」の節は無い |
| AC-99  | 終日で締切 12/10（`dueAt` は 12/11 00:00:00）のタスクがある。時刻ありで締切 12/11 00:00 のタスクがある                                       | 前者は「今日が締切」に出る。後者は出ない（12/11 に出る）                                                                                                                            |
| AC-100 | 未完了の親に、未完了の子 1 件と完了の子 1 件がある。別の未完了の親は、子がすべて完了している                                                 | 前者は未完了の子だけが対象になり、親と完了の子は出ない。後者は親が対象になる                                                                                                        |
| AC-101 | 締切 12/10 の単発タスク（担当者 田中）がある                                                                                                 | 「今日が締切」に「タイトル — 田中（またはメンション）」が出る                                                                                                                       |
| AC-102 | 完了の状態のタスクだけがある。該当する節が 1 つも無い                                                                                        | どちらも投稿されない                                                                                                                                                                |
| AC-103 | 前日の定期実行より後に、進め方から親を 1 件生成し、ある親の配下で 2 件を完了にし、担当者を 1 件変えた                                        | 「昨日からの変更」に、新しい最上位タスクのタイトル、その親での完了 2 件、担当の変更 1 件が出る                                                                                      |
| AC-104 | `taskReminderDays` が未設定のチームで、締切 12/11 の未完了で子を持たないタスク（担当者あり、最上位がスレッドを持つ）がある                   | そのスレッドに、担当者の表記と「（明日）」と「完了」ボタン付きのリマインドが 1 件届く。ボタンを押した結果は AC-85〜90 と同じになる                                                  |
| AC-105 | `taskReminderDays` が `[0, 3]` のチームで、締切が 12/10、12/11、12/13 のタスクが 1 件ずつある                                                | 12/10 のタスクに「（今日）」、12/13 のタスクに「（3日後）」のリマインドが届く。12/11 のタスクには届かない。12/10 のタスクは、ダイジェストの「今日が締切」にも出る                   |
| AC-106 | `taskReminderDays` が `[]` のチームで、締切 12/11 のタスクがある                                                                             | リマインドは届かない。ダイジェストは届く                                                                                                                                            |
| AC-107 | 締切 12/11 の単発タスク（担当者なし）がある（`taskReminderDays` は `[1]`）                                                                   | ダイジェストの送信先に、「担当未定」と出たリマインドが届く。メンションは付かない                                                                                                    |
| AC-108 | 締切 12/11 の動画依頼のタスク（担当者なし）がある                                                                                            | リマインドは届くが、「完了」ボタンは付かない。ダイジェストの「担当が決まっていません」には出ない                                                                                    |
| AC-109 | 進め方の工程の `reminderDaysBefore` を 5 にして生成した子（締切 12/15）がある（`taskReminderDays` は `[1]`）                                 | 12/10 にはリマインドが届かない。12/14 に届く                                                                                                                                        |
| AC-110 | `digestEnabled` が `false` のチーム、`digestTime` が現在の時と違うチーム、連携の設定が無いチーム                                             | ダイジェストもリマインドも届かない                                                                                                                                                  |
| AC-111 | 旧ブリーフに未完了の工程があり、新タスクにも対象があるチームで、定期実行が走る                                                               | 「今日のタスク」が 1 通だけ届く。「今日のブリーフ」は届かず、旧工程のリマインドも届かない                                                                                           |
| AC-112 | `/integrations/discord` で「当日」と「3 日前」にチェックを入れて保存する。API へ `taskReminderDays: [2]` を送る。スタッフが保存の API を呼ぶ | 順に、`taskReminderDays` が `[0, 3]` で保存され、開き直すと同じチェックが入っている。400 が返り、保存されない。403 が返る                                                           |
| AC-113 | 設定の無いチームで `/integrations/discord` を開く                                                                                            | 「1 日前」だけにチェックが入っている                                                                                                                                                |
| AC-114 | `/settings/ai` の「AI にできること」を開く                                                                                                   | 予定・見送りの能力の説明に「ブリーフ」「工程」の語が無く、「親タスク」「子タスク」になっている。AI チャットのシステムプロンプトのスナップショットは変わらない                       |

### 完了した新タスクの自動削除（PR J）

定期実行は 12/10 0:30 に走る（基準時刻は 12/3 0:30）。「更新」は `updatedAt` を指す。Emulator と、条件を判定する関数のユニットテストで確認する。

| ID     | 入力・操作                                                                                                                                                                                                                  | 期待結果                                                                                                                                                                                                                                                                                                                                   |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AC-124 | 完了の状態にある単発タスク X（更新 12/2 23:00）と Y（更新 12/3 9:00）、「作業中」の単発タスク Z（更新 11/1）がある状態で、定期実行が走る                                                                                    | X だけが削除される。`taskItemEvents` に X の `item.removed`（`actorId` null、`source` が `system`、`before` に X のタイトル、`after` の配下の件数が 0、`seq` が 0）が 1 件追記される。Y と Z は残る。X の過去の記録は残る                                                                                                                  |
| AC-125 | 親と子 3 件について、(1) 親が「作業中」で、子 2 件が完了（更新 11/20）、(2) 4 件とも完了で、子 1 件だけ更新 12/5（ほかは 11/20）、(3) 4 件とも完了で、4 件とも更新 12/2 以前、のそれぞれで定期実行が走る                    | (1)(2) は 1 件も削除されず、記録も追記されない。(3) は 4 件とも削除され、記録は親の `item.removed` が 1 件だけ（`after` の配下の件数が 3）追記される                                                                                                                                                                                       |
| AC-126 | 親（完了、更新 11/20）の子 2 件のうち、1 件を後から「作業中」に戻してある（もう 1 件は完了、更新 11/20）状態で、定期実行が走る                                                                                              | 親も子も削除されない                                                                                                                                                                                                                                                                                                                       |
| AC-127 | 完了の状態が 2 つあり、それぞれに更新 12/2 以前の単発タスクが 1 件ずつあるチーム、完了の状態が 0 個のチームで、定期実行が走る                                                                                               | 前者は 2 件とも削除される。後者は 1 件も削除されない                                                                                                                                                                                                                                                                                       |
| AC-128 | サムネ付きの動画依頼で、動画のタスクとサムネのタスクが完了の状態（どちらも更新 11/20）にある。(1) 依頼の `status` が `completed`、`thumbnailStatus` が `review_requested`、(2) 両方 `completed`、のそれぞれで定期実行が走る | (1) は 2 つのタスクも依頼も残る。(2) は 2 つのタスクが削除され、タスクの削除のトリガーにより依頼も削除される。(2) の後の `item.removed` は、動画のタスクが 1 件、サムネのタスクが 1 件（どちらも `actorId` null、`source` が `system`）。定期実行とトリガーのどちらが先にサムネのタスクを削除しても、サムネのタスクの記録は 2 件にならない |
| AC-129 | サムネの無い動画依頼の動画のタスクが、完了の状態（更新 11/20）にある状態で、定期実行が走る                                                                                                                                  | 動画のタスクが削除され、タスクの削除のトリガーにより依頼も削除される                                                                                                                                                                                                                                                                       |
| AC-130 | Discord スレッドを持つ親（子 3 件）が AC-125 の (3) の条件を満たす状態で、定期実行が走る（PR F・H・J のうち最後にマージされる PR で確認する）                                                                               | 親と子が削除される。Discord のスレッド・要約・子タスクの通知は、削除も書き換えもされない。通知チャンネルには何も届かない。残った通知の「完了」を押すと「タスクが見つかりません」と返る                                                                                                                                                     |
| AC-131 | 単発タスク（親も子も持たない）だけが、完了 2 件（うち 1 件は更新 11/20、もう 1 件は更新 12/9）と未完了 2 件ある。定期実行の前と後に、ダッシュボードと、一覧の「完了を含める」を開く                                         | 定期実行の前は、完了率 50%、「完了タスク数」2、「今月のタスク数」4、一覧に 4 件。後は、完了率 33%、「完了タスク数」1、「今月のタスク数」3、一覧に 3 件                                                                                                                                                                                     |
| AC-132 | 候補を読んだ後、削除のトランザクションの前に、配下の 1 件が「作業中」に変わる。別の最上位の削除で、書き込みを失敗させる（どちらもテストで再現する）。その後、もう一度定期実行を走らせる（書き込みは成功させる）             | 前者の最上位と配下は削除されない。後者は、関数がエラーで終わり（成功扱いにならない）、その最上位と配下は 1 件も消えずに残る。もう一度の実行で、後者の最上位と配下が削除される                                                                                                                                                              |
| AC-133 | 旧 `tasks` の完了の列に、更新 11/20 のタスクがある状態で、0:30 の定期実行が走る                                                                                                                                             | 現行の `deleteCompletedTasks` により、変更前と同じに削除される                                                                                                                                                                                                                                                                             |
| AC-135 | サムネ付きの動画依頼（`status`・`thumbnailStatus` とも `completed`）の動画のタスクとサムネのタスクが、同じ親タスクの子になっており、親と子 2 件が完了の状態（3 件とも更新 11/20）にある状態で、定期実行が走る               | 3 件と依頼が削除される。`item.removed` は親タスクの 1 件だけ（`after` の配下の件数が 2）で、動画のタスク・サムネのタスクの記録は 0 件                                                                                                                                                                                                      |

### 全体

| ID     | 入力・操作                                                                                                                                                                                                   | 期待結果                                                                                                                                                                                                                                                        |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-115 | 各 PR で `pnpm verify` を実行する。A では Emulator で `scripts/check-task-item-rules.mjs` を、A・C・D では `pnpm test:e2e:emulator` を実行する                                                               | すべて成功する。`check-task-item-rules.mjs` には AC-4〜8・AC-119・AC-120 の検査が、E2E（`tests/e2e/gantt/`）には AC-1・AC-21・AC-27・AC-30・AC-42・AC-121 の確認が入っている                                                                                    |
| AC-116 | 連携の設定（`teams/{teamId}/discord/config`）が無いチームで、タスクの作成、進め方からの生成、状態の変更、一覧、ダッシュボード、AI 相談からの登録を行う                                                       | すべて画面だけで完了する。Functions のログに、Discord への送信の失敗は出ない                                                                                                                                                                                    |
| AC-117 | すべての PR の後、新しいコード（`src/lib/taskItems/`、`src/components/gantt/`、`functions/src/taskItems/`、`src/components/ai/`、`dashboard/`、`team/[uid]/`）から、旧 `tasks`・旧ブリーフへの参照を検索する | `useTasksStore`、`src/lib/repositories/tasks`、`src/lib/briefs/`、`functions/src/briefs/` の import が無い。`teams/{teamId}/tasks` に書く処理は、旧タスク画面のもの（`src/components/kanban/*`、`functions/src/tasks/*`、状態・カテゴリの削除）だけになっている |
| AC-118 | 新タスクを操作した後に、`/tasks` と `/briefs` を開いて操作する                                                                                                                                               | 表示と、画面での作成・変更・削除が、変更前と同じにできる                                                                                                                                                                                                        |

## 影響ファイル（想定）

- PR A
  - `firestore.rules`、`scripts/check-task-item-rules.mjs`
  - `src/lib/taskItems/operations/index.ts`、`src/hooks/useTaskItemContext.ts`、`src/components/gantt/TaskItemDrawer.tsx`
  - `tests/unit/taskItems/operations.test.ts`、`tests/e2e/gantt/gantt.spec.ts`、`scripts/seed.mjs`（スタッフが担当するタスク）
- PR B
  - `src/lib/taskItems/operations/index.ts`・`port.ts`、`src/lib/validations/taskItems.ts`、`src/types/taskItems.ts`
  - `src/lib/repositories/taskItems.ts`（読み取りの変換、`opId`・`seq` の書き込み）、`src/lib/repositories/taskItemsAdmin.ts`（新規）
  - `src/lib/discord/resolveActor.ts`（新規）、`src/app/api/discord/interactions/route.ts`（`username`）、`handlers/handleButtonClick.ts`（ユーザー名を受け取る引数の追加だけ）
  - `tests/unit/taskItems/*`、`tests/unit/discord/resolveActor.test.ts`（新規）
- PR C
  - `src/app/(protected)/gantt/list/page.tsx`（新規）、`src/app/(protected)/gantt/page.tsx`（切り替え）、`src/lib/taskItems/list.ts`（新規）、`src/lib/repositories/taskItems.ts`（未完了・全件・担当者での読み取り）
  - `src/app/(protected)/team/[uid]/page.tsx`、`src/app/(protected)/dashboard/page.tsx`、`src/components/dashboard/TaskBoardPreview.tsx`
  - `tests/unit/taskItems/list.test.ts`（新規）、ダッシュボードの率のユニットテスト、`tests/e2e/gantt/*`、`playwright.config.ts`
- PR D
  - `src/lib/ai/systemPrompt.ts`、`src/lib/ai/prompts/manifest.ts`、`src/lib/ai/parseProposal.ts`
  - `src/components/ai/AIChatPage.tsx`、`src/stores/aiChat.ts`（ピン留め）、`src/components/gantt/TaskItemDrawer.tsx`、`src/components/kanban/TaskDetailModal.tsx`（ボタンを外すだけ）
  - `tests/unit/ai/*`（スナップショットを含む）
- PR E
  - `src/app/api/discord/interactions/handlers/handleRisukerugg.ts`・`handleButtonClick.ts`、`register/registerTask.ts`・`registerTaskUpdate.ts`、`discordFollowUp.ts`
  - `tests/unit/discord/*`
- PR F
  - `functions/src/notifications/taskItemNotifications.ts`（新規）、`functions/src/index.ts`
  - `tests/unit/` の通知の本文のテスト
- PR G
  - `functions/src/taskItems/write.ts`（新規）、`functions/src/videoRequests/videoRequests.ts`・`integratedDiscord.ts`・削除のトリガー（新規）、`functions/src/index.ts`
  - `src/app/api/discord/interactions/handlers/handleVideoDelivery.ts`
  - 動画依頼の Functions のユニットテスト
- PR H
  - `functions/src/taskItems/discordTriggers.ts`・`discordSync.ts`・`summary.ts`（新規）、`functions/src/index.ts`
  - `functions/src/discord/*`（移した関数）、`functions/src/briefs/*`（import 先だけ）
  - `src/app/api/discord/interactions/route.ts`、`handlers/handleTaskItemButton.ts`（新規）
  - `src/components/team/DiscordBriefSettings.tsx`
  - `tests/unit/taskItems/*`（要約・通知の本文、完了ボタンの権限）
- PR I
  - `functions/src/taskItems/taskItemDigest.ts`・`digest.ts`（新規）、`functions/src/index.ts`
  - `src/components/team/DiscordBriefSettings.tsx`、`src/app/api/discord/update-brief-settings/route.ts`、`src/types/entities.ts`
  - `src/lib/ai/capabilities/registry.ts`
  - `tests/unit/taskItems/*`（ダイジェスト・リマインドの対象と本文）

- PR J
  - `functions/src/taskItems/deleteCompletedTaskItems.ts`（新規）、`functions/src/index.ts`
  - `tests/unit/taskItems/*`（削除の条件の判定）、Emulator でのテスト

## 制約・注意

- **権限**: スタッフが変えられるのは、自分が担当者で子を持たないタスクの状態だけ。Discord の完了ボタンも同じ判定を通す。Discord からのタスクの登録・更新はメンバーのみ
- **NFR-006 の例外**: 「子を持たない」の条件は、画面と操作層だけが確認する。rules への直接の書き込みでは、スタッフは自分が担当者である子を持つタスクの状態を変えられる（そのタスク 1 件だけで、配下には及ばない）。例外として受け入れる（決定済み）
- **動画依頼のタスクの削除**: 依頼の片付けはトリガーで行うため、タスクの削除と同時ではない。トリガーが失敗している間、依頼は存在しないタスクを指したまま残る（「処理の流れ」9）
- **操作者の照合**: Discord のユーザー名は、所属者が自分で登録する値で、Discord 側で本人確認はしていない（TE-012）。ある所属者が他人の Discord ユーザー名を登録すると、その Discord ユーザーは、登録した所属者の権限で操作できる。得られるのは登録した所属者自身の権限までで、それを超えない。同じ名前が複数の所属者に登録されているときは拒否する
- **照合しない操作**: スケジュール・コラボの登録（仮決定 20）と、動画の納品（仮決定 19）は、現行どおり照合しない（決定済み）
- **プラン**: 新タスクは LIGHT の月次のタスク作成数に数えない。付け替えにより、上限は旧タスク画面からの作成にしか効かなくなる（「互換性」）
- **JST**: 締切の日・今日・N 日前の判定は JST（NFR-010）。Functions 側は現行の日数差の関数、画面側は `date-fns` を使う
- **Discord の失敗**: 送信の失敗はログに残すだけで、タスクの処理を失敗させない（IN-005・IN-029 と同じ）。動画依頼の Discord への送信の失敗の扱いは変えない（依頼に失敗を記録する）
- **Functions と操作層**: Functions（`functions/`）はアプリ側の操作層を import できない。動画依頼の Functions は `functions/src/taskItems/write.ts` で新タスクを書く。親を広げる処理は持たず、親か子が付いたタスクの日時は変えない（仮決定 16）。操作層と同じ規則（状態は配下にも及ぶ、記録は対象の 1 件、`opId`・`seq`）を、このファイルでも守る
- **要約・通知の遅れ**: カテゴリ削除・状態削除・退出による変更は記録を残さないため、通知は届かず、要約には次の操作まで反映されない（仮決定 29）
- **読み込みの件数**: ダッシュボードは開くたびに新タスクを全件読み、一覧の「完了を含める」は全件を購読する。完了から 7 日たった新タスクは自動削除されるため、読む件数は、未完了のタスクと、削除を待っている完了のタスクに収まる。ただし、最上位が未完了の親の配下では、完了した子が残り続ける（1 つの最上位につき 200 件まで）。遅くなった場合は、親に子の件数を持たせて集計クエリで数える方法に替える（仮決定 6 の代替案）
- **自動削除**: 削除は取り消せず、復元の手段は無い。画面に予告は出さない（仮決定 44）。「完了から 7 日」は最終更新から数えるため、完了の後に編集すると数え直しになる（仮決定 38）。最上位と配下の全員が完了するまでは、完了した子も消えない（仮決定 39）。変更の記録（`taskItemEvents`）は消さないため、記録は増え続ける（仮決定 41）
- **ダイジェストの対象**: 未完了のタスクを全件読む。完了の状態を 1 つも設定していないチームでは、すべてのタスクが未完了として読まれる
- **本番反映**: PR A は rules のデプロイ、PR F・G・H・I・J は Functions のデプロイが要る。PR J を本番に出した後の最初の定期実行で、条件を満たす新タスクがまとめて削除される（移行したタスクの扱いは未決 6）。export を外した旧 Functions は、デプロイのときに削除する。PR G は、#267 の移行と同じ作業で出す（仮決定 37）。本番のデプロイと移行スクリプトの実行は、人の作業とする
- **Bot の権限**: スレッドの作成に要る権限は現行（IN-026）と同じ。追加の再招待は要らない
- **範囲外のリファクタを混ぜない**: 旧ブリーフ・旧タスクのコードは、仮決定 30 の import 先の変更と、「AIに相談」のボタンを外すこと、export を外すことにとどめる。ファイルの削除は #267

## 用語追加候補

| 用語                 | 意味                                                                                    |
| -------------------- | --------------------------------------------------------------------------------------- |
| 一覧（タスクの一覧） | 新タスクを 1 件 1 行の表で出す画面（`/gantt/list`）                                     |
| 子タスクの通知       | スレッドに投稿する、子タスク 1 件ごとのメッセージ。担当者の表記と完了ボタンを持つ       |
| 完了ボタン           | Discord のメッセージに付く、新タスクを完了の状態にするボタン                            |
| 締切前リマインド     | 締切の当日・1 日前・3 日前（チームの設定）に、タスクの担当者へ送る Discord のメッセージ |
| 操作者の照合         | Discord で操作した人を、Discord ユーザーの ID・ユーザー名で所属者に結び付けること       |

「ブリーフ」「工程」「差分（変更の記録）」「入力待ち」「操作層」は、PR I で旧機能の用語である注記を付け、#267 で用語から外す（仮決定 33）。「差分（変更の記録）」と「操作層」は、新タスクの変更の記録（`taskItemEvents`）と新タスクの操作層を指す定義に書き換えるかを、#267 で決める。

## ユーザーへの質問

### 根拠

- 範囲と決定: Issue #266 の本文、#266 のコメント（#318 フェーズ 0）、人の決定（2026-12-06 と 2026-12-10。「決定済み」の表）
- 前提: task-items-gantt.md の「決定済み」と、#211 のコメント（Discord スレッドは進め方から生成した親タスクだけ、完了率は子を持たないタスクだけ、Discord 由来の更新は確認なしで親を広げる）、#246 と comment-policy.md の決定 8
- 現状の把握: `develop`（`a44bda7`）のコード。新たに範囲へ入った処理は、次のファイルを読んで書いた。`functions/src/videoRequests/*`、`handlers/handleVideoDelivery.ts`、`functions/src/tasks/*`、`route.ts`、`handlers/handleRisukerugg.ts`・`handleButtonClick.ts`、`register/*`、`discordFollowUp.ts`、`src/lib/ai/*`、`src/app/api/ai/chat/route.ts`、`src/components/ai/AIChatPage.tsx`、`functions/src/notifications/taskDiscordNotifications.ts`、`functions/src/discord/notifyDiscord.ts`、`dashboard/page.tsx`、`TaskBoardPreview.tsx`、`tasks/page.tsx`、`src/components/kanban/TaskCard.tsx`・`UrgencyChip.tsx`、`DiscordBriefSettings.tsx`、`update-brief-settings/route.ts`、`src/types/entities.ts`
- 自動削除の設計: `develop`（`c724027`）の `functions/src/tasks/deleteCompletedTasks.ts`（踏襲した起動の時刻・保持期間・動画依頼を見送る条件）、`src/types/taskItems.ts`（完了の時刻の項目が無いこと）、`src/lib/taskItems/operations/index.ts`（状態の変更と削除が配下に及ぶこと、配下の上限 200 件）、`src/lib/repositories/categories.ts`・`taskStatuses.ts`・`functions/src/teams/leaveTeam.ts`（操作層を通らない変更も `updatedAt` を進めること）、`src/app/(protected)/video-requests/page.tsx`（`thumbnailStatus` が無い依頼はサムネイル制作の表示を出さないこと）

### 比較した案

- **通知のまとめ方**（実現層の軸）: (a) 記録に `opId`・`seq` を付け、先頭の記録だけが動く（採用。仮決定 7） / (b) 記録 1 件ごとに送り、自動で広がった親だけ除く / (c) 一定時間ためて送る。(b) は、複数の項目を変える操作（AI の `task_update`）で項目数分届く。(c) は、ためる場所と定期実行が要り、届くのが遅れる。(a) は、記録の項目 2 つと、同じ `opId` を読むクエリ 1 つで済む
- **動画依頼のつなぎ方**（既存との関係の軸）: (a) `TaskItem` に `videoRequestId`・`thumbnailRequestId` を足す（採用。仮決定 15） / (b) 依頼側の `taskId` だけでつなぐ。(b) は、タスクの削除のたびに依頼を検索する必要があり、ダイジェストで動画依頼のタスクを見分けられない。(a) は旧 `tasks` と同じ項目名で、移行でそのまま引き継げる
- **Functions からの書き込み**（実現層の軸）: (a) Functions 側に動画依頼用の書き込みを置く（採用） / (b) 動画依頼の Callable を Next.js の API へ移し、操作層を使う / (c) 操作層を Functions と共有できるパッケージに切り出す。(b)(c) は変更が大きく、#266 の範囲を超える。(a) は規則の重複が 1 ファイルに収まる

- **完了の時刻の持ち方**（既存との関係の軸）: (a) `updatedAt` で測る（採用。仮決定 38） / (b) `completedAt` を足す / (c) 変更の記録から求める。(b) は、状態を書くすべての経路（操作層、動画依頼の Functions、状態削除）で値を保つ必要があり、既存のタスクには値が無い。(c) は、操作層を通らない変更に記録が無い。(a) は項目もコードも増えず、現行の旧タスクと同じ測り方になる。完了の後の編集で数え直しになる点が弱い
- **削除の単位**（影響範囲の軸）: (a) 最上位と配下をまとめて、全員が完了して 7 日たってから（採用。仮決定 39） / (b) 完了したタスクを 1 件ずつ / (c) 最上位が完了なら配下ごと。(b) は、進行中の親の要約・進捗・完了率から完了した子が消え、子を残したまま親を消せないため、親にだけ別の規則が要る。(c) は、未完了へ戻した子が消える。(a) は、画面からの削除（配下ごと、記録は最上位の 1 件）と同じ単位で、単発タスクは現行の旧タスクと同じ結果になる
- **自動削除を入れる PR**（PR 分割の軸）: (a) 新しい PR J（採用） / (b) PR G に入れる / (c) PR C に入れる。自動削除は、依頼の片付けのトリガーと Functions 側の記録の書き方（どちらも PR G）に依る。(b) は、動画依頼の付け替えで大きい PR G に、動画依頼と関係の無い定期実行が混ざる。(c) は、PR G より先に本番へ出ると依頼が片付かない

### 確認が必要な点

「未決（人が決める）」の 2 件（4・6）。6（移行した完了済みのタスクの扱い）は、旧ブリーフ由来のタスクが自動で消えるかどうかを決める。#267 の移行の仕様までに決まればよい。

確認待ちの仮決定（38〜44）のうち、利用者から見える挙動が変わるもの。

1. **仮決定 38（7 日の起点）**: 完了の後にタスクを編集すると、そこから 7 日に数え直す（現行の旧タスクと同じ）
2. **仮決定 39（削除の単位）**: 子タスクを完了にしても、最上位タスクと配下の全員が完了して 7 日たつまでは消えない。完了率は、その間の完了した子を数え続ける
3. **仮決定 40（動画依頼）**: サムネのタスクが動画のタスクより先に消えると、依頼のカードからサムネイル制作の表示が消える
4. **仮決定 41（変更の記録）**: 削除したタスクの記録は残り、増え続ける
5. **仮決定 44（案内）**: 7 日で削除される旨は、画面に出さない
6. **仮決定 43（失敗が続くとき）**: 同じ最上位で毎日失敗が続くと、その後ろの候補と、後ろに処理するチームすべてで、削除が止まり続ける（現行の旧タスクと同じ作り）。止めたくなければ、代替案の「失敗した最上位を飛ばして残りを続ける」を選ぶ
7. **最初の実行**: PR J を本番に出した後の最初の定期実行で、ガントチャート(β)で作られた既存の新タスクのうち条件を満たすもの（最上位と配下の全員が完了の状態で、最後の更新から 7 日以上たっているもの）が、予告なしにまとめて削除される。移行によらない既存の新タスクの話で、未決 6（移行したタスク）とは別。削除は取り消せない

採用済みの仮決定（1〜37）のうち、利用者から見える挙動が変わるもの（確認済み。記録として残す）。

1. **仮決定 3・4・5（一覧とダッシュボード）**: 一覧は親子を区別しない表で、初期は未完了だけを出す。ダッシュボードのプレビューは「締切が近いタスク」6 件になる
2. **仮決定 8（通知）**: 完了ボタンや動画依頼による状態の変更でも、通知チャンネルに「タスクが更新されました」が届く。Discord から作ったタスクの作成通知は届かない
3. **仮決定 10（AI）**: AI からは単発タスクしか作れず、子タスクの作成や進め方からの生成はできない
4. **仮決定 13（リマインドの初期値）**: 設定していないチームには、1 日前にだけリマインドが届く
5. **仮決定 15・18（動画依頼）**: 動画依頼のタスクは担当者が空のままで、ダイジェストの「担当が決まっていません」には出さない。リマインドは届くが、完了ボタンは付かない
6. **仮決定 16（動画依頼の日時）**: 動画依頼のタスクに子や親を付けると、依頼の納期を変えてもタスクの日時は変わらない
7. **仮決定 22（旧工程ボタン）**: 投稿済みの旧工程ボタンは、押すと終了の案内が返る
8. **仮決定 37（進行中の動画依頼）**: 付け替えの前に作った依頼は、移行が済むまで納品・修正・承認ができない
9. **仮決定 17（動画依頼のタスクの削除）**: 依頼の片付けが、タスクの削除と同じトランザクションではなくなる。トリガーが失敗している間は、依頼が残り、納品・修正・承認が失敗する。再試行でも直らなければ、人が依頼を削除する

### 確かめていないこと

- Discord の実機での動作（スレッドの作成、ボタン、メッセージの書き換え、無言の受け取り応答）。本書の Discord の挙動は、現行のコードと正本からの設計で、実行して確かめたものではない
- ボタンやコマンドの操作で Discord から届く内容に、操作した人のユーザー名（`member.user.username`）が含まれること。現行のコードは ID（`member.user.id`）だけを取り出している。PR B で確認する
- rules の `diff().affectedKeys()` によるフィールドの制限が、操作層の書き込み（`updatedAt` がサーバー時刻）で通ること。PR A で Emulator を使って確認する
- スタッフの記録の追記で、rules の `get` が `itemId` のタスクを読めること（同じ `writeBatch` でそのタスクを更新する場合を含む）と、読む文書の数が上限に収まること。PR A で Emulator を使って確認する
- 削除のトリガーの再試行（`retry: true`）が続く期間と、期間が過ぎた後の通知の有無。PR G で確認する
- `taskItemEvents` の `opId ==`・`createdAt >=` と、`taskItems` の `columnId in` が、追加の索引なしで動くこと。各 PR で Emulator を使って確認する
- 動画依頼の画面が送る納期の値（時刻を含むか）。Functions は受け取った文字列を `new Date()` で読んでいる。PR G で、JST の日付に丸める位置を確認する
- Firestore のトランザクションに載せた Admin SDK のポートで、操作層の読み込み（クエリを含む）と書き込みの順序が成り立つこと。PR B で確認する
- Admin SDK のトランザクションの中で、`ancestorIds array-contains` のクエリを読めることと、最上位と配下 201 件の削除が 1 回に収まること。PR J で Emulator を使って確認する
- 配下の上限（200 件）は操作層だけが確認している。操作層を通さない書き込みで配下が 499 件を超えた最上位は、削除が 1 回のトランザクションに収まらず失敗する。そのようなタスクが実在するかは確かめていない
- 現行の旧タスクの自動削除（7 日）は、正本 `task/*` に記述が見つからなかった。TA-051 は新タスクについてだけ足した
- 本番のデプロイの運用（PR のマージごとか、リリースごとか）。`docs/開発手順書.md` にデプロイの記述は見つからなかった（未決 4）
- LIGHT のプランの整備を扱う Issue（#319 のままか）。決定は「人が後で整備する」

## 関連

- #266（本 Issue）、#318（対応順序）
- #267（データ移行と旧画面の削除）、#319（LIGHT のタスク作成数）、#246（コメント機能）
- #211・#265（新タスク構造とガントチャート(β)）
- [task-items-gantt.md](./task-items-gantt.md)、[production-v2-ai-discord.md](./production-v2-ai-discord.md)、[comment-policy.md](./comment-policy.md)、[two-roles.md](./two-roles.md)、[video-request.md](./video-request.md)
