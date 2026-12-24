# タスク・動画依頼の読み取りで、日時の欠損を既定日時で埋めない 変更仕様

**状態**: 仕様 PR に同梱（Issue #523。正本の変更なし）
**正本**: `docs/仕様・計画/team/model.md`（共通フィールド）、`docs/仕様・計画/task/model.md`（TaskItem・TaskItemEvent）

## 変更名

タスク・変更の記録・動画依頼の変換関数が、`createdAt` / `updatedAt` の欠損を 1970-01-01 で埋めず、例外にする（`task-video-request-missing-timestamps`）

## 目的

タスク（`taskItems`）・変更の記録（`taskItemEvents`）・動画依頼（`videoRequests`）の読み取りは、`createdAt` / `updatedAt` が無いドキュメントを 1970-01-01 として読むため、データの欠損が並び順・重複除去の比較に紛れ、開発者・運営が気付けない。欠損を例外にして、進め方・スケジュール・カテゴリ・タスクの状態の読み方に揃える。

## 対象範囲

- 含む:
  - `toTaskItem` の `createdAt`・`updatedAt`、`toTaskItemEvent` の `createdAt`、`toVideoRequest` の `createdAt`・`updatedAt` の欠損時の扱い
  - クライアント SDK の購読でない読み取り（`FirestoreTaskItemsPort` の `getItem`・`getItems`・`listChildren`・`listDescendants`）での、未確定の serverTimestamp の読み方
- 含まない:
  - 例外を画面に表示すること（購読のコールバックで出た例外の表示。進め方・スケジュール・カテゴリ・タスクの状態も出していない）
  - `startAt`・`dueAt`（タスク）、`startAt`・`firstDraftDueAt`・`finalPackageDueAt`（動画依頼）。値なしが仕様にあるため、今どおり `null` で読む
  - 既存データの検査・補修
  - 進め方・スケジュール・カテゴリ・タスクの状態・コラボの変換関数

## 仕様書変更箇所

- 参照: `team/model.md` 共通フィールド（`updatedAt?` の行「タスク・スケジュール・進め方は常に持つ」、書き込み経路は共通のヘルパーで 4 項目を付ける）、`task/model.md` TaskItem・TaskItemEvent（`createdAt` は必須の timestamp）
- 仕様変更の有無: なし。正本に、日時の欠損を既定の日時で読む記述も、欠損時の扱いの記述も無い（`docs/仕様・計画/` と `docs/共通用語/` を `1970`・`欠損`・`既定日時`・`serverTimestamp` で検索して 0 件）。正本は「常に持つ」としており、実装をそれに合わせる

## 設計

- データモデル: 変更なし（型 `TaskItem.createdAt` / `updatedAt`、`TaskItemEvent.createdAt`、`VideoRequest.createdAt` / `updatedAt` は今も `Date`）。既存データの移行はしない
- アクセス制御: 変更なし
- インデックス: 変更なし
- 処理の流れ:
  1. `src/lib/taskItems/convert.ts`: `toDateOrNull(...) ?? new Date(0)` の 3 か所（`toTaskItem` の `createdAt`・`updatedAt`、`toTaskItemEvent` の `createdAt`）を、値が Timestamp（`toDate` を持つ値）でなければ `Error` を投げる読み方に変える。メッセージは `タスク {id} の {項目名} が日時ではありません`、変更の記録は `タスクの変更の記録 {id} の createdAt が日時ではありません`。SDK に依存させない（今の `isTimestampLike` を使う）
  2. `src/lib/repositories/videoRequests.ts`: `date(...) ?? new Date(0)` の 2 か所を同じく例外にする。メッセージは `動画依頼 {id} の {項目名} が日時ではありません`
  3. `src/lib/repositories/taskItems.ts`: 購読でない読み取りの 2 か所（`fetchItems` の `d.data()`、`getItem` の `snap.data()`）を、購読と同じ `data({ serverTimestamps: 'estimate' })` にする。この端末の書き込みが確定する前に読むと、serverTimestamp の項目が `null` で返り、手順 1 の例外になるため
  4. Admin SDK の読み取り（`taskItemsAdmin.ts`、`taskLookups.ts`）と、動画依頼の購読（`videoRequests.ts` の `d.data()`）は変えない。未確定の serverTimestamp が来ない（根拠・仮定）
  5. 例外の伝わり方（変えない部分）
     - クライアントの購読: `onSnapshot` のコールバックの中で投げられる。`onError` には渡らず、一覧は更新されない
     - クライアントの操作層（`getItem` など）: 操作の呼び出し元に例外が返る
     - Discord の「登録する」: 登録の途中なら IN-020-3 の「それ以外のエラー」（「登録中にエラーが発生しました」とログ）
- 再利用: `convert.ts` の `isTimestampLike`。日時でなければ投げる関数を `convert.ts` に 1 つ置き、`toTaskItem`・`toTaskItemEvent` で使う。`videoRequests.ts` は既存の `date` の結果が `null` のとき投げる（`convert.ts` の関数は import しない。メッセージの対象名が違うため）
- 互換性: `createdAt`・`updatedAt` を持つドキュメントの読み取り結果は変わらない。欠損のあるドキュメントが 1 件でもあると、それを含む購読・読み取りが例外になる（今は 1970-01-01 として表示・比較される）

## 受入条件

ID は、同じ実装 PR に入る `risukerugg-confirm-double-press.md`（AC-1〜AC-16）と重ならない番号にした。

| ID    | 入力・操作                                                                                                                             | 期待結果                                                                                                     |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| AC-21 | `toTaskItem('i1', …)` に、`createdAt` が無い（`updatedAt` は Timestamp）データを渡す                                                   | `i1` と `createdAt` を含むメッセージの例外を投げる                                                           |
| AC-22 | `toTaskItem('i1', …)` に、`updatedAt` が `null`（`createdAt` は Timestamp）のデータを渡す                                              | `i1` と `updatedAt` を含むメッセージの例外を投げる                                                           |
| AC-23 | `toTaskItemEvent('e1', …)` に、`createdAt` が無いデータを渡す                                                                          | `e1` と `createdAt` を含むメッセージの例外を投げる                                                           |
| AC-24 | `toTaskItem` に `createdAt`・`updatedAt` が Timestamp で、`startAt`・`dueAt` が無いデータを渡す                                        | `createdAt`・`updatedAt` は Timestamp の日時、`startAt`・`dueAt` は `null`。例外を投げない                   |
| AC-25 | `subscribeVideoRequests` のスナップショットに、`createdAt` が無い動画依頼 `v1`、または `updatedAt` が無い動画依頼 `v1` が 1 件含まれる | スナップショットのコールバックが、`v1` と欠けた項目名を含むメッセージの例外を投げる。`callback` は呼ばれない |
| AC-26 | `subscribeVideoRequests` のスナップショットの全件が `createdAt`・`updatedAt` を持つ                                                    | `callback` に、各ドキュメントの `createdAt`・`updatedAt` がその日時で渡る                                    |
| AC-27 | `firestoreTaskItemsPort.getItem` / `listChildren` / `listDescendants` を呼ぶ                                                           | 各ドキュメントの `data` が `{ serverTimestamps: 'estimate' }` 付きで呼ばれる                                 |
| AC-28 | `AdminTaskItemsPort.getItem` で、`createdAt` の無いタスクを読む                                                                        | 返す Promise が AC-21 と同じ例外で reject される                                                             |
| AC-29 | `src/` と `functions/src/` を `new Date(0)` で検索する                                                                                 | `convert.ts`・`videoRequests.ts` に、`createdAt`・`updatedAt` を `new Date(0)` で埋める記述が無い            |

検証方法: AC-21〜AC-24 は `tests/unit/taskItems/convert.test.ts`。AC-25〜AC-27 は `firebase/firestore` を `tests/unit/taskItems/subscribeForList.test.ts` と同じ方式でモックし、`onSnapshot` に渡されたコールバック・`getDoc` / `getDocs` の戻り値の `data` を呼んで比べる。AC-28 は `tests/unit/` で Admin SDK の `Firestore` をモックする。

## 影響ファイル（想定）

- `src/lib/taskItems/convert.ts`
- `src/lib/repositories/taskItems.ts`
- `src/lib/repositories/videoRequests.ts`
- `tests/unit/taskItems/convert.test.ts`（今の 3 件は `createdAt`・`updatedAt` の無いデータを渡している。日時を足す）
- `tests/unit/taskItems/deleteCompletedTaskItems.test.ts`（`:334` で `toTaskItem` に渡すデータ。`createdAt` が無ければ足す）
- `tests/unit/videoRequests/`・`tests/unit/taskItems/`（AC-25〜AC-28 の新規テスト）
- `toTaskItem`・`toTaskItemEvent` に日時の無いデータを渡している他のテスト（`pnpm test` で落ちたものを直す）

## 制約・注意

- JST・権限・プラン制限: 該当なし
- 外部サービス: 該当なし
- リリース前に、本番の `taskItems`・`taskItemEvents`・`videoRequests` に `createdAt`・`updatedAt` の無いドキュメントが無いことを確かめる。1 件でもあると、そのチームのタスクの一覧・ガント、または動画依頼の一覧が更新されなくなる

## 根拠・仮定

- 根拠: Issue #523 の「想定される対応」（既定日時で埋めず、エラーとして可視化する。`d.data()` で読む非購読経路で未確定値が来ないことを確認してから外す）
- 現行の挙動の根拠
  - 既定日時で埋めている箇所: `src/lib/taskItems/convert.ts:52-53,69`、`src/lib/repositories/videoRequests.ts:79-80`
  - 揃える先の読み方（欠損で例外）: `src/lib/repositories/playbooks.ts:43-44`、`schedules.ts`（`toSchedule` の `(data.createdAt as Timestamp).toDate()`）、`categories.ts:24`、`taskStatuses.ts:28`
  - 購読は推定値で読んでいる: `src/lib/repositories/taskItems.ts:43,165`
- 非購読経路の確認結果
  - クライアント SDK（`src/lib/repositories/taskItems.ts:31,184`）: 未確定の serverTimestamp が**来うる**。`commit`（`:207-219`）は `writeBatch` で `createdFields` / `updatedFields`（serverTimestamp）を書く。クライアント SDK の `getDoc` / `getDocs` の結果は、この端末の確定前の書き込みを重ねたもので、`data()` の既定（`serverTimestamps: 'none'`）では未確定の項目が `null` になる。前の操作の `commit` が返る前に次の操作が同じタスクを読む場合、オフラインで書き込みが保留の場合に当たる。そのため設計 3 で `estimate` にする。エミュレーターでの実測はしていない（SDK の `SnapshotOptions.serverTimestamps` の仕様からの判断）
  - 購読でない読み取りの `createdAt`・`updatedAt` を使う処理は無い（操作層は読まない。`updatedAt` を比べるのは購読の結果を扱う `src/lib/taskItems/gantt.ts:61`、`createdAt` は `gantt.ts:154`）。`estimate` にしても判定は変わらない
  - Admin SDK（`taskItemsAdmin.ts:40,50`、`taskLookups.ts:66`）: 来ない。Admin SDK の読み取りはサーバーの確定値だけを返す（端末側の保留中の書き込みを重ねない）
  - 動画依頼（`videoRequests.ts:107`）: 来ない。クライアントは `videoRequests/{id}` に書かない（作成・更新は callable `createVideoRequest` など。`saveVideoRequestSettings` が書くのは `settings/videoRequests`）。Functions は `createdAt`・`updatedAt` を書く（`functions/src/videoRequests/videoRequests.ts:304-305`）
- 置いた仮定
  - 本番に `createdAt`・`updatedAt` の無いドキュメントは無い（書き込み経路は共通のヘルパーで付ける。`team/model.md`）。未確認のため「制約・注意」に確認を書いた
  - `onSnapshot` のコールバックで投げた例外は `onError` に渡らず、ブラウザのコンソールに出る（進め方などの今の挙動と同じと想定。実測していない）
- 変更仕様を `risukerugg-confirm-double-press.md` と分けた理由: 目的・対象の機能・参照する正本が別で、1 つのファイルの「変更名」「目的」に収まらないため。実装は 1 つの PR にまとめる想定

## 用語追加候補

なし
