# task model

## モデル方針

TaskItem は親子にできる制作タスクを表し、TaskStatus はタスクの状態と完了判定、Category は分類情報、Playbook は親タスクと子タスクを一括で生成する型を表す。Category はタスクとスケジュールで共通利用する統合カテゴリであり、正本は本ドキュメントとする。

このカテゴリでは、タスク表示・編集・集計に直接関係する項目だけを正本化する。チームロールと所属は team、紐付くスケジュール本体は schedule、通知配送は integration を参照する。

## TaskStatus

Firestore コレクション配置: `teams/{teamId}/taskStatuses/{columnId}`

| フィールド                                            | 型 / 例          | 意味                                                                                           |
| ----------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------- |
| `id`                                                  | string           | Firestore ドキュメント ID                                                                      |
| `name`                                                | string           | 状態名                                                                                         |
| `order`                                               | number           | 表示順                                                                                         |
| `color`                                               | string           | 状態の色                                                                                       |
| `icon`                                                | string \| null   | 表示用アイコン。設定しないときは `null`                                                        |
| `role`                                                | `'done'` \| null | 完了の状態なら `'done'`、それ以外は `null`                                                     |
| `createdBy` / `createdAt` / `updatedBy` / `updatedAt` |                  | 作成者・作成日時・最終更新者・最終更新日時。[team/model.md](../team/model.md) の共通フィールド |

## Category（タスク・スケジュール共通）

Firestore コレクション配置: `teams/{teamId}/categories/{categoryId}`

タスクとスケジュールの両方が同一のカテゴリセットを参照する統合カテゴリ。schedule 側の `ScheduleEntry.categoryId` もこの Category を参照する（詳細は [schedule/model.md](../schedule/model.md) を参照）。

| フィールド                                            | 型 / 例        | 意味                                                                                           |
| ----------------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------- |
| `id`                                                  | string         | Firestore ドキュメント ID                                                                      |
| `name`                                                | string         | カテゴリ名                                                                                     |
| `color`                                               | string         | カテゴリ表示色                                                                                 |
| `icon`                                                | string \| null | 表示用アイコン。設定しないときは `null`                                                        |
| `order`                                               | number         | 表示順                                                                                         |
| `createdBy` / `createdAt` / `updatedBy` / `updatedAt` |                | 作成者・作成日時・最終更新者・最終更新日時。[team/model.md](../team/model.md) の共通フィールド |

## TaskItem（タスク）

Firestore コレクション配置: `teams/{teamId}/taskItems/{itemId}`

親子にできるタスク。チームのタスクはすべてこのコレクションに置く。ガントチャート・一覧・AI 相談・Discord・動画依頼から作ったタスクと、移行スクリプト（`scripts/migrate-task-items/`）が以前のデータから作ったタスクがある。移行で作ったタスクは、以前のデータと同じドキュメント ID を持ち、操作層が作るものと同じ項目を持つ。

| フィールド                                            | 型 / 例                                             | 意味                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                                  | string                                              | Firestore ドキュメント ID                                                                                                                                                                                                                                                                                                 |
| `title`                                               | string                                              | タスク名（1〜100 文字）                                                                                                                                                                                                                                                                                                   |
| `columnId`                                            | string                                              | 状態。`TaskStatus.id`                                                                                                                                                                                                                                                                                                     |
| `categoryId`                                          | string \| null                                      | カテゴリ ID                                                                                                                                                                                                                                                                                                               |
| `description`                                         | string \| null                                      | 説明                                                                                                                                                                                                                                                                                                                      |
| `assigneeId`                                          | string \| null                                      | 担当者の UID                                                                                                                                                                                                                                                                                                              |
| `startAt` / `dueAt`                                   | Date \| null                                        | 開始日時・締切日時。両方 null か、両方値を持つ                                                                                                                                                                                                                                                                            |
| `allDay`                                              | boolean                                             | 終日か。開始と締切の両方に掛かる。日時がないときは `false`                                                                                                                                                                                                                                                                |
| `parentId`                                            | string \| null                                      | 直近の親。最上位は `null`                                                                                                                                                                                                                                                                                                 |
| `ancestorIds`                                         | string[]                                            | 最上位から直近の親までの ID（自分を含めない）。配下の取得と祖先の拡張に使う                                                                                                                                                                                                                                               |
| `order`                                               | number                                              | 兄弟の中での並び順。最初の子は 1000、以降は 1000 刻み。最上位は使わない（0）                                                                                                                                                                                                                                              |
| `playbookId` / `playbookVersion`                      | string \| null / number \| null                     | 生成元の進め方と版。進め方から生成した親だけが持つ                                                                                                                                                                                                                                                                        |
| `linkedScheduleId`                                    | string \| null                                      | 関連するスケジュール ID。画面では扱わない                                                                                                                                                                                                                                                                                 |
| `discord?`                                            | `{ threadId, summaryMessageId, channelId }` \| null | Discord スレッド。進め方から生成した最上位タスクと、移行で作った最上位タスクのうち移行前のデータがスレッドを持っていたもの（進め方から生成していないものも含む）が持つ。それ以外は `null`。未設定は `null` として扱う。持つタスクを別の親の下へ付け替えたら `null` にし、最上位へ戻しても戻さない（integration IN-024-7） |
| `videoRequestId?`                                     | string \| null                                      | 動画依頼の動画のタスクだけが持つ、依頼の ID。未設定は `null` として扱う                                                                                                                                                                                                                                                   |
| `thumbnailRequestId?`                                 | string \| null                                      | 動画依頼のサムネのタスクだけが持つ、依頼の ID。未設定は `null` として扱う                                                                                                                                                                                                                                                 |
| `createdBy` / `createdAt` / `updatedBy` / `updatedAt` |                                                     | 作成者・作成日時・最終更新者・最終更新日時。[team/model.md](../team/model.md) の共通フィールド                                                                                                                                                                                                                            |

- `discord` / `videoRequestId` / `thumbnailRequestId` を書くのは Functions（Admin SDK）と移行スクリプトだけで、操作層は書かない。`discord` の記録は最終更新に数えず、`updatedBy` / `updatedAt` を進めない
- `discord.summaryMessageId` は string \| null。スレッドは作れたが要約メッセージの投稿に失敗している間は `null` で、次の同期で投稿し直して記録する（integration IN-024-5）
- 終日は開始日の 00:00:00 〜 締切日の翌日 00:00:00（その時刻を含まない）で持つ。秒未満は 0 に切り捨てる
- `startAt <= dueAt`（終日は `startAt < dueAt`）
- 日時を持つタスクの祖先は全員が日時を持ち、日時を持つ子は親の `startAt` 〜 `dueAt` の内側にある。日時を持つ子がいるタスクの日時は空にできない
- 親に選べるのは、自分と自分の配下以外のタスク
- 1 つの最上位タスクの配下は 200 件まで
- 状態の変更は配下全員に及ぶ。削除は配下ごと行う
- 動画依頼のタスク（`videoRequestId` か `thumbnailRequestId` を持つ）は、Functions が単発タスクとして作り、依頼に合わせて状態・タイトル・説明・日時を変える。日時を変えるのは、そのタスクが親も子も持たないときだけ。削除したときの依頼の片付けは [video-request/flows.md](../video-request/flows.md)

## TaskItemEvent（タスクの変更の記録）

Firestore コレクション配置: `teams/{teamId}/taskItemEvents/{eventId}`

追記のみ。タスクを削除しても残す。説明の変更は記録しない。

| フィールド         | 型 / 例                                | 意味                                                                                                                                                                              |
| ------------------ | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `itemId`           | string                                 | 対象のタスク                                                                                                                                                                      |
| `rootId`           | string                                 | 対象の最上位タスク                                                                                                                                                                |
| `type`             | string                                 | `item.created` / `item.title_changed` / `item.status_changed` / `item.assignee_changed` / `item.dates_changed` / `item.category_changed` / `item.parent_changed` / `item.removed` |
| `before` / `after` | unknown                                | 変更前後。配下に及ぶ操作（状態の変更・付け替え・削除）は対象の 1 件だけを記録し、`after` に配下の件数を入れる                                                                     |
| `actorId`          | string \| null                         | 操作者の UID。操作者がいない操作は `null`                                                                                                                                         |
| `source`           | `web` \| `discord` \| `system` \| `ai` | 操作の経路。`web` は画面、`discord` は Discord 上の操作、`ai` は AI 相談からの登録・更新、`system` は自動の変更                                                                   |
| `opId?`            | string                                 | 1 回の commit で書いた記録に共通の ID。操作層が発行する。未設定の記録は、その 1 件だけの操作として扱う                                                                            |
| `seq?`             | number                                 | 同じ `opId` の中での連番。0 から。操作の対象のタスクの記録が 0、自動で広がった祖先の記録が 1 以降。未設定は 0 として扱う                                                          |
| `createdAt`        | timestamp                              | 記録日時                                                                                                                                                                          |

- 祖先の日時が自動で広がったときは、広がった祖先 1 件ごとに `item.dates_changed` を記録する
- 進め方からの生成は、親の `item.created` を 1 件だけ記録し、`after` に子の件数を入れる
- 完了したタスクの自動削除（TA-051）でも、削除した最上位の `item.removed` を 1 件記録する（`actorId` は `null`、`source` は `system`、`after` に配下の件数）。配下の記録は書かない
- 記録を作成できるのは、メンバーと、状態を変更したスタッフ。スタッフが作成できるのは、`actorId` が本人の UID、`type` が `item.status_changed` で、`itemId` が指すタスクが存在し、その `assigneeId` が本人の UID である記録だけ（Firestore Security Rules で確認する）。記録の内容（`before`・`after`）がタスクの変更と一致するかは、メンバーの記録も含めて確認しない

## Playbook（進め方）

Firestore コレクション配置: `teams/{teamId}/playbooks/{playbookId}`

親タスクと子タスクを一括で生成する型（TA-047・TA-056〜TA-059）。型定義の正本は `src/types/playbooks.ts`、入力スキーマは `src/lib/validations/playbooks.ts`。

| フィールド                                            | 型                                  | 意味                                                                                           |
| ----------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------- |
| `id`                                                  | string                              | ドキュメント ID                                                                                |
| `name`                                                | string                              | 例: 「YouTube 動画（編集あり）」                                                               |
| `version`                                             | number                              | 更新のたびに +1。生成した親は生成時の版（`playbookVersion`）を持つ                             |
| `origin`                                              | `dialogue` \| `manual` \| `derived` | 作り方。今の画面が作るのは `manual` だけ。`dialogue` と `derived` は既存のデータにある値       |
| `steps`                                               | StepDef[]                           | 工程（生成する子タスクの型）。順序どおり                                                       |
| `createdBy` / `createdAt` / `updatedBy` / `updatedAt` |                                     | 作成者・作成日時・最終更新者・最終更新日時。[team/model.md](../team/model.md) の共通フィールド |

`StepDef`（工程）:

| フィールド           | 型             | 意味                                                        |
| -------------------- | -------------- | ----------------------------------------------------------- |
| `key`                | string         | 進め方内で一意（英小文字・数字・`_`）                       |
| `title`              | string         | 工程名。生成する子のタイトル                                |
| `defaultAssigneeId`  | string \| null | 既定の担当 UID                                              |
| `leadDays`           | number         | 親の締切の何日前を子の締切とするか（0〜365）                |
| `durationDays?`      | number         | 所要日数。子の開始日を決める。1〜365。未設定は 1 として扱う |
| `defaultCategoryId?` | string \| null | 子に入れるカテゴリ。`null` と未設定はカテゴリなしとして扱う |

- 保存していない既存のドキュメントには、型に無い項目（`headerFields`、工程の `roleLabel`・`dependsOn`・`requiredFields`・`reminderDaysBefore`・`optional`）が残っていることがある。読み込みでは使わず、保存すると消える（TA-057）

## 制約

- タスク状態の正本は `columnId` であり、独立した status フィールドは持たない
- タスクはコメントを持たない（TA-032）
- `TaskStatus.role` は 1 チームにつき 0 個以上の状態で `'done'` を取りうる
- 状態は最低 1 つ、最大 30 個まで管理する。上限は状態の追加で検証し、Firestore Security Rules では件数を数えない（TA-008-1）
- カテゴリ削除時は関連する全タスクおよび全スケジュールの `categoryId` を `null` に更新する
- カテゴリの追加・編集・削除はメンバーのみ可能とする

## 関連する隣接モデル

### team 側で管理するもの

- `assigneeId` が参照する所属者の情報
- ロール（メンバー / スタッフ）による操作権限

### schedule 側で管理するもの

- `linkedScheduleId` が参照する動画投稿予定スケジュール
- スケジュール側の時間管理やカレンダー表示

## 今後詳細化する項目

- 列削除時のタスク再配置ルール
- タスク履歴の保持方針
