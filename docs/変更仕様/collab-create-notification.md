# コラボ調整の作成通知をトリガーで送る

## 目的

AI 相談から登録したコラボ調整だけ Discord に通知が届かず、チームメンバーが新しいコラボに気づけない。作成の入口によらず、コラボの作成をきっかけに通知する。

## 対象範囲

- 含む:
  - コラボ調整の作成通知を送る Firestore トリガーの新設
  - `createCollabSessionDraft` 内の通知の呼び出しの削除
- 含まない:
  - `createCollabSession` と `createCollabSessionDraft` の一本化
  - コラボ調整への回答の通知、タスクの通知、開始前リマインダー
  - 送信先の選び方と送信処理（`notifyDiscord`・`sendEmbed`・Webhook）
  - 設定画面のトグルと文言

## 仕様書変更箇所

- 参照: `docs/仕様・計画/integration/requirements.md` の IN-003〜IN-005
- 仕様変更の有無: あり。この PR で次を更新した
  - `docs/仕様・計画/integration/requirements.md`: IN-003-5 の対象にコラボ調整の作成通知を足した。IN-003-7（作成通知のきっかけ・送らない条件・項目）を足した
  - `docs/仕様・計画/integration/flows.md`「通知配送フロー」の 1・3
  - `docs/仕様・計画/integration/model.md`: `notifyOnCollabCreate?` の意味、「通知の処理済みの記録」（節名と、ドキュメント ID の説明）
  - `docs/仕様・計画/collab/flows.md`「コラボセッション作成フロー」の 7

## 設計

- データモデル: フィールドの追加・変更と移行は無い。既存のコレクション `teams/{teamId}/discordNotifiedEvents` に、コラボの ID をドキュメント ID とする記録が増える
- アクセス制御: 変更なし。`discordNotifiedEvents` はルールに規則が無く、クライアントは読み書きできない。`collabSessions` のクライアントからの作成は `firestore.rules` で禁止済み
- インデックス: 変更なし（クエリを足さない）
- 処理の流れ: 新しい `functions/src/notifications/collabNotifications.ts` に、処理本体 `notifyCollabCreation(teamId, sessionId, session)` と、それを呼ぶトリガー `notifyCollabSessionCreated` を置く
  1. トリガーは `onDocumentCreated`。対象は `teams/{teamId}/collabSessions/{sessionId}`、リージョンは `asia-northeast1`、Secret は `discordBotToken`。自動の再試行は有効にしない
  2. `createdBy` が `DISCORD_ACTOR`（`'discord-bot'`）なら、設定を読まずに終える
  3. `notifyDiscord(teamId, 'notifyOnCollabCreate', …)` を呼ぶ。設定が無い・送信先が無い・トグルが `false` のときは、既存の処理がここで終える
  4. Embed を組み立てる関数の中で、`claimOnce('teams/{teamId}/discordNotifiedEvents/{sessionId}')` を呼ぶ。`true` なら Embed を返し、`false`（2 回目）なら `null` を返して送らない
  5. 3〜4 で例外が出たら、`logger.warn('コラボ作成 Discord 通知に失敗しました', { teamId, sessionId, err })` を残して終える。例外は投げない
- Embed: タイトルは「🤝 コラボ調整が作成されました」、色は `0x5865f2`（どちらも今と同じ）。項目は次の順で、すべて `inline: true`。値はトリガーが受け取った文書から取り、Firestore を読み直さない

  | 項目名     | 値                         | 出す条件                                                                   |
  | ---------- | -------------------------- | -------------------------------------------------------------------------- |
  | タイトル   | `title`                    | 常に                                                                       |
  | 参加者     | `{participants の件数}名`  | `participants` が 1 件以上                                                 |
  | コラボ相手 | `partnerName`              | `participants` が無いか 0 件で、`partnerName` が空白以外の文字を含む文字列 |
  | 候補日程   | `{proposedDates の件数}件` | 常に                                                                       |

- `createCollabSessionDraft`: 通知の `try` / `catch` と、使わなくなる `notifyDiscord`・`discordBotToken`・`logger` の import、`secrets` の指定を消す
- 再利用: `notifyDiscord`、`claimOnce`、`discordBotToken`、`DiscordEmbed` の型。新規は上の 1 ファイルと、`functions/src/lib/audit.ts` の定数 `DISCORD_ACTOR`（`src/lib/firebase/auditAdmin.ts` と同じ値。Functions は `src/` を import しないため）
- 互換性:
  - 画面からの作成の通知は、内容が今と同じ。送る時点は、作成の応答の前から、作成の後（トリガーの起動後）に変わる
  - Web の AI 相談からの登録は、新しく通知が届く。1 回の登録でコラボが複数あれば、コラボごとに 1 通
  - Discord からの作成は、今と同じく通知しない
  - 既存のコラボには通知しない（トリガーは作成だけで動く）
  - フロント・rules・indexes の変更とデータ移行は無い。`firebase deploy --only functions` の 1 回で反映する
- デプロイの途中: 関数ごとに切り替わる時刻がずれる。どの段でも、コラボの作成・画面・callable の応答・保存データには影響せず、データは消えない

  | 段                                    | 画面からの作成の通知         | AI 相談からの登録の通知 |
  | ------------------------------------- | ---------------------------- | ----------------------- |
  | デプロイ前                            | 1 通                         | 届かない                |
  | トリガーだけ新しい                    | 2 通（トリガーと古い関数）   | 1 通                    |
  | `createCollabSessionDraft` だけ新しい | 届かない（後からも送らない） | 届かない                |
  | デプロイ後                            | 1 通                         | 1 通                    |

- デプロイ後の確認: `firebase functions:list` に `notifyCollabSessionCreated` があることを、リリースをする開発者が確かめる。無ければリリースフローを次へ進めず、デプロイのログで原因を直して Functions を再デプロイする（無いままだと、コラボ調整の作成通知がすべて止まる）

## 受入条件

すべてユニットテストで確かめる。AC-1〜AC-11 は `notifyCollabCreation` を直接呼び、`tests/unit/taskItems/taskItemNotifications.test.ts` と同じ方式（`db` をインメモリの代替、Discord への送信を記録だけの関数に差し替え、`notifyDiscord` と `claimOnce` は実物）で、送信の回数・Embed・`discordNotifiedEvents` の文書・`logger.warn` を見る。断りが無ければ、チームは `channelId` があり `notifyOnCollabCreate` が未設定とする。

| ID    | 入力・操作                                                                                                                       | 期待結果                                                                                                                                                                                                                                                                 |
| ----- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AC-1  | `createCollabSession` が書く形の文書（`participants` なし、`partnerName: 'ゲストA'`、候補日程 2 件、`createdBy` は所属者の UID） | 1 通送る。Embed の項目は順に、タイトル、コラボ相手「ゲストA」、候補日程「2件」の 3 つだけ                                                                                                                                                                                |
| AC-2  | `createCollabSessionDraft` が書く形の文書（`participants` 3 件、`partnerName: ''`、候補日程 1 件）                               | 1 通送る。Embed のタイトルは「🤝 コラボ調整が作成されました」、色は `0x5865f2`、項目は順に、タイトル、参加者「3名」、候補日程「1件」の 3 つだけ                                                                                                                          |
| AC-3  | `participants` が 1 件で、`partnerName: 'ゲストA'` もある文書（コピーして新規作成）                                              | 参加者「1名」を出し、コラボ相手の項目は無い                                                                                                                                                                                                                              |
| AC-4  | `participants` が空の配列で、`partnerName: 'ゲストA'` の文書                                                                     | コラボ相手「ゲストA」を出し、参加者の項目は無い                                                                                                                                                                                                                          |
| AC-5  | `participants` が無く、`partnerName` が (a) 無い (b) `''` (c) 空白だけ の文書                                                    | どれも 1 通送る。項目はタイトルと候補日程の 2 つだけ                                                                                                                                                                                                                     |
| AC-6  | `createdBy` が `src/lib/firebase/auditAdmin.ts` の `DISCORD_ACTOR` の文書                                                        | 送らない。処理済みの記録を作らない                                                                                                                                                                                                                                       |
| AC-7  | 同じ `sessionId` で、同時に 2 回呼び、終わった後にもう 1 回呼ぶ                                                                  | 送信は 1 回だけ。処理済みの記録は `teams/{teamId}/discordNotifiedEvents/{sessionId}` の 1 件だけ                                                                                                                                                                         |
| AC-8  | `sessionId` が違う、同じ内容の文書 2 件で 1 回ずつ呼ぶ                                                                           | 2 通送る。処理済みの記録は 2 件                                                                                                                                                                                                                                          |
| AC-9  | (a) 連携の設定が無い (b) 送信先が無い (c) `notifyOnCollabCreate` が `false` のチームで呼ぶ                                       | どれも送らない。処理済みの記録を作らない                                                                                                                                                                                                                                 |
| AC-10 | 処理済みの記録の作成が、`ALREADY_EXISTS` 以外の理由（code 14）で失敗する                                                         | 送らない。`logger.warn` が 1 件で、`teamId`・`sessionId`・`err` を含む。例外を投げない                                                                                                                                                                                   |
| AC-11 | 1 回目の送信が例外で失敗し、同じ `sessionId` でもう 1 回呼ぶ                                                                     | どちらの呼び出しも例外を投げない。`logger.warn` が 1 件。送信の呼び出しは 1 回だけ                                                                                                                                                                                       |
| AC-12 | `notifyDiscord` を記録だけの関数に差し替え、`createCollabSessionDraft` を有効な入力で実行する                                    | コラボの文書が 1 件書かれ、`sessionId` が返る。`notifyDiscord` は呼ばれない                                                                                                                                                                                              |
| AC-13 | `functions/src/index.ts` が公開する `notifyCollabSessionCreated` の `__endpoint` を見る                                          | `eventTrigger.eventType` が `google.cloud.firestore.document.v1.created`、`eventTrigger.eventFilterPathPatterns.document` が `teams/{teamId}/collabSessions/{sessionId}`、`region` が `asia-northeast1` だけ、`secretEnvironmentVariables` に `DISCORD_BOT_TOKEN` がある |

## 影響ファイル（想定）

- `functions/src/notifications/collabNotifications.ts`（新規）
- `functions/src/index.ts`（公開）
- `functions/src/lib/audit.ts`（`DISCORD_ACTOR`）
- `functions/src/collab/createCollabSessionDraft.ts`（通知の削除）
- `src/types/entities.ts`（`notifyOnCollabCreate` のコメントに、Discord 経由の作成を除くことを足す）
- `tests/unit/collab/collabNotifications.test.ts`（新規。AC-1〜AC-13）
- `docs/変更仕様/collab-create-notification.md`（実装 PR で消す）

## 制約・注意

- 権限・プラン制限: 変更なし（作成の可否は 2 つの callable が判定する）
- Discord への送信の失敗: ログに残すだけで、コラボの作成には影響しない（IN-005）
- 重複対策は「多くて 1 通」にする。処理済みの記録を作った後で送信に失敗した通知は、送り直さない（IN-003-5。タスクの通知と同じ）
- 共有の Firebase Emulator の Functions は `develop` の版で動くため、トリガーの起動は共有 Emulator で確かめない。対象のパスとイベントの種類は AC-13 で確かめる
- UI の変更は無いので、E2E は足さない

## 根拠・仮定

- 持ち主の決定（Issue #802 のコメント）: トリガー方式、Discord からの作成は通知しない、参加者の一覧が無ければ相手の名前を出す、`claimOnce` を必ず入れる
- 現行の挙動:
  - 画面からの作成だけが通知する（`functions/src/collab/createCollabSessionDraft.ts:132-145`）。`functions/src/collab/createCollabSession.ts` に通知は無く、AI 相談はこちらを呼ぶ（`src/components/ai/AIChatPage.tsx:600`）
  - `createCollabSession` の文書には `participants` が無い（`functions/src/collab/createCollabSession.ts:45-56`）
  - `collabSessions` を作るアプリの処理は、上の 2 つと `src/app/api/discord/interactions/register/registerCollab.ts` の 3 つだけ
- `claimOnce` で足りると判断した理由（決定の条件の確認）:
  - コラボの ID は 1 件の作成に 1 つで、同じ作成が 2 回届いても同じ値になる
  - 記録は Firestore の `create()` で作るため、同時に 2 回動いても成功するのは 1 回だけ（`functions/src/discord/claimOnce.ts:12`）。作れなかったときは送らない
  - このため、`createCollabSession` に通知を足す代替案は採らない
- 処理済みの記録を `discordNotifiedEvents` に置く理由: 用途が同じで、コレクションとルールの確認（`scripts/check-role-rules.mjs`）を増やさずに済む。通知するコラボの ID は `randomUUID()` の UUID、変更の記録の ID は Firestore の自動採番で、形が違うため重ならない
- 仮定:
  - 通知より先に削除されたコラボも、作成した時点の内容で送る。必要な値はトリガーが受け取る文書にそろっていて、読み直しが要らないため
  - コラボ相手名が空白だけのとき項目を出さない。Discord は空の値の項目を含む Embed を拒否し、通知全体が届かなくなるため
  - 項目名は、正本の用語「コラボ相手名」に合わせて「コラボ相手」とする

## 用語追加候補

なし
