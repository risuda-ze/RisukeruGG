# ai model

## モデル方針

AIチャットのデータは**セッションメモリのみ**で保持し、Firestore コレクションを持たない。チャット履歴・提案状態は Zustand ストア（`src/stores/aiChat.ts`）で管理し、ページ遷移後も同一ブラウザセッション内は保持するが、リロード・セッション終了で消える。

登録実行時に作成・更新されるエンティティ（ScheduleEntry / TaskItem / CollabSession）の正本は各カテゴリの model を参照する。Discord ボット側のセッション（`discord_sessions/{guildId}`）は integration カテゴリの model を参照する。

## ChatMessage（セッション保持・Firestore 永続化なし）

| フィールド | 型 / 例               | 意味                                                  |
| ---------- | --------------------- | ----------------------------------------------------- |
| `id`       | string（UUID）        | メッセージ識別子                                      |
| `role`     | `user` \| `assistant` | 発話者                                                |
| `content`  | string                | テキスト全文（`%%PROPOSAL%%` ブロックを含む場合あり） |

## Proposal（解析済み提案）

AI 応答の `%%PROPOSAL%%`〜`%%/PROPOSAL%%` ブロック（JSON）を解析し、次の検査に通ったものだけを使う（`/chat` と Discord で共通。通らないときの `/chat` の動きは AI-011-1〜AI-011-4）。

- 値の型・文字数・件数・形式が、下の表のとおりであること。`type` ごとに必須の項目があること
- 省略できる項目に `null` は使えない（`changes` の `null` で「値を外す」4 項目を除く）
- 表に無い項目と、その `type` が持たない項目は、無視して取り除く

| フィールド            | 型 / 例                                           | 意味                                                                                                                                                                                                                                                                                                            |
| --------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`                | `schedule` \| `task` \| `collab` \| `task_update` | 登録対象の種別                                                                                                                                                                                                                                                                                                  |
| `title?`              | string                                            | タイトル。`schedule`・`task`・`collab` で必須。1 文字以上で、`task` は 100 文字以内、`schedule`・`collab` は 500 文字以内。`task_update` は持たない                                                                                                                                                             |
| `startAt?` / `endAt?` | string（`YYYY-MM-DDTHH:mm` の形式）               | スケジュール用の開始・終了日時。`schedule` で必須。形式と、時刻帯の指定が無いときの解釈（JST）は AI-014-2                                                                                                                                                                                                       |
| `allDay?`             | boolean                                           | 終日予定かどうか。`schedule` が持てる。未設定は `false` として扱う。`true` のとき `startAt` は初日の 00:00:00、`endAt` は最終日の翌日の 00:00:00（その時刻を含まない）                                                                                                                                          |
| `description?`        | string                                            | 説明。`schedule`・`task` が持てる。2,000 文字以内                                                                                                                                                                                                                                                               |
| `participantNames?`   | string[]                                          | スケジュール参加者の表示名。`schedule` が持てる。10 件以内、1 件 100 文字以内。登録時に UID へ解決                                                                                                                                                                                                              |
| `dueDate?`            | string（YYYY-MM-DD）                              | タスク用の締切の日。`task` が持てる。実在する日付に限り、空文字は使えない。登録時はその日の終日にする                                                                                                                                                                                                           |
| `assigneeName?`       | string                                            | タスク担当者の表示名。`task` が持てる。100 文字以内。登録時に UID へ解決                                                                                                                                                                                                                                        |
| `columnName?`         | string                                            | タスクの状態名。`task` が持てる。100 文字以内。登録時に状態 ID へ解決（見つからなければ先頭の状態）                                                                                                                                                                                                             |
| `partnerName?`        | string                                            | コラボ相手名。`collab` で必須。1〜100 文字                                                                                                                                                                                                                                                                      |
| `proposedDates?`      | string[]（`YYYY-MM-DDTHH:mm` の形式）             | コラボ候補日程。`collab` で必須。検査に通るのは 1〜10 件で、登録できる件数は CO-001 に従う。形式と、時刻帯の指定が無いときの解釈（JST）は AI-014-2                                                                                                                                                              |
| `taskId?`             | string                                            | 更新対象の既存タスク ID。`task_update` で必須。1〜100 文字                                                                                                                                                                                                                                                      |
| `changes?`            | object                                            | 部分更新フィールド。`task_update` で必須。title / description / dueDate / assigneeName / columnName / categoryName のうち最低 1 つ。title は 1〜100 文字、categoryName は 100 文字以内、ほかの文字数・形式は `task` の同じ項目と同じ。description・dueDate・assigneeName・categoryName は `null` で「値を外す」 |

## ストア状態（`useAIChatStore`）

| フィールド          | 型                                          | 意味                                                                                                               |
| ------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `messages`          | ChatMessage[]                               | 会話履歴                                                                                                           |
| `isLoading`         | boolean                                     | AI 応答待ちかどうか                                                                                                |
| `pendingProposals`  | Proposal[]                                  | 確認待ちの提案（複数可）。登録できた提案は除く                                                                     |
| `proposalStatus`    | `pending` \| `loading` \| `done` \| `error` | 提案カードの UI 状態。`error` は登録の途中で失敗し、残った提案がある                                               |
| `proposalMessageId` | string \| null                              | 確認待ちの提案を最後に入れ替えた応答の ID（AI-011-4）。提案カードはこの応答に出す。「修正する」・リセットで `null` |
| `pinnedTaskId`      | string \| null                              | タスクの詳細ドロワーから「AIに相談」で遷移した際のピン留めタスク ID                                                |
| `taskReloadKey`     | number                                      | 提案を 1 件以上登録できたら増やす。`/chat` はタスクを読み直す                                                      |

## TeamAiSettings（AI 設定。AI-022 / AI-023）

Firestore コレクション配置: `teams/{teamId}/ai/settings`（サブコレクション・単一ドキュメント）

| フィールド         | 型 / 例                                             | 意味                                                                   |
| ------------------ | --------------------------------------------------- | ---------------------------------------------------------------------- |
| `teamInstructions` | string                                              | チームからの追加指示（1,000 文字以内）。全能力のプロンプトに共通で注入 |
| `presets`          | `Array<{ id: string; name: string; body: string }>` | 定型指示（最大 10 件。名前 30 文字・本文 500 文字以内）                |
| `updatedAt`        | timestamp                                           | 最終更新日時                                                           |

閲覧は所属者、編集はメンバー（Firestore ルール）。未作成時はクライアントが既定値（空）として扱う。

## 能力レジストリ・プロンプトマニフェスト（コード管理。AI-020 / AI-021）

| 定義                 | 場所                                  | 内容                                                                                     |
| -------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------- |
| `AiCapability`       | `src/lib/ai/capabilities/registry.ts` | `id` / `name` / `description` / `surfaces` / `stage` / `promptId` / `plannedIn` / `note` |
| `PromptTemplateInfo` | `src/lib/ai/prompts/manifest.ts`      | `id` / `name` / `usedBy` / `version` / `changelog`                                       |

## 制約

- チャット履歴を Firestore へ永続化しない（揮発性。リロードで消える）
- 提案からの登録はクライアント SDK ＋既存リポジトリ関数（タスクはタスクの操作層）経由で行い、Firestore セキュリティルールの権限チェックを受ける（サーバーサイドでルールをバイパスしない）
- AI モデルは Anthropic Claude haiku を使用する

## 関連する隣接モデル

### schedule / task / collab 側で管理するもの

- 登録実行時に作成・更新される ScheduleEntry / TaskItem / CollabSession の定義・制約
- コンテキストに含めるスケジュール・タスク・コラボの意味づけ

### integration 側で管理するもの

- Discord ボットの会話セッション（`discord_sessions/{guildId}`）
- Discord 経由での提案確定・登録フロー
