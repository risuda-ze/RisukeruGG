# タスク・動画依頼の読み取りで、日時の欠損を既定日時で埋めない 変更仕様

**状態**: 仕様 PR に同梱（Issue #523。正本の変更なし）
**正本**: `docs/仕様・計画/team/model.md`（共通フィールド）、`docs/仕様・計画/task/model.md`（TaskItem・TaskItemEvent）

## 変更名

タスク・変更の記録・動画依頼の変換関数が、`createdAt` / `updatedAt` の欠損を 1970-01-01 で埋めず、例外にする（`task-video-request-missing-timestamps`）

## 目的

タスク（`taskItems`）・変更の記録（`taskItemEvents`）・動画依頼（`videoRequests`）の変換関数は、`createdAt` / `updatedAt` の欠損を 1970-01-01 として読む。タスクでは欠損が並び順・重複除去の比較に紛れ、変更の記録では 1970 年の記録として表示され、動画依頼では何も起きないため、開発者・運営が気付けない。欠損を例外にして、`createdAt` は進め方・スケジュール・カテゴリ・タスクの状態の読み方に、`updatedAt` は進め方・スケジュールの読み方に揃える。変更の記録・動画依頼で `createdAt` の項目が無いドキュメントは、購読の結果に入らず一覧に出ない（変換関数を通らない）。これは変わらず、設計 6 の検査で見つける。

## 対象範囲

- 含む:
  - `toTaskItem` の `createdAt`・`updatedAt`、`toTaskItemEvent` の `createdAt`、`toVideoRequest` の `createdAt`・`updatedAt` の欠損時の扱い
  - クライアント SDK の購読でない読み取りでの、未確定の serverTimestamp の読み方。対象は `src/lib/repositories/taskItems.ts` の `fetchItems` と `FirestoreTaskItemsPort.getItem` の 2 か所で、購読でない読み取りはすべてこのどちらかを通る（`getItems` は `getItem`、`listChildren`・`listDescendants`・`fetchTaskItemsInStatuses`・`fetchAllTaskItems` は `fetchItems`）
  - 本番データの検査（設計 6。読み取りだけのスクリプトと、実施の手順）
- 含まない:
  - 例外を画面に表示すること（購読のコールバックで出た例外の表示。進め方・スケジュール・カテゴリ・タスクの状態も出していない）
  - タスク詳細ドロワーが、読み込み済みに無いタスクを ID で 1 件読むときの失敗の扱い（`TaskItemDrawer.tsx`）。今のまま、読めなかったタスクは「タスクが見つかりません」と出し、ログを出さない（TA-049「存在しないか読めない場合は『タスクが見つかりません』を表示する」のとおり）。この経路では、欠損と存在しないタスクを見分けられない。欠損を見つける手段は設計 6 の検査で、この経路には頼らない
  - `startAt`・`dueAt`（タスク）、`startAt`・`firstDraftDueAt`・`finalPackageDueAt`（動画依頼）。値なしが仕様にあるため、今どおり `null` で読む
  - 欠損のあるドキュメントの補修（検査で 1 件でも見つかったら、この変更の実装をマージせず、補修を別の変更で扱う。設計 6）
  - 進め方・スケジュール・カテゴリ・タスクの状態・コラボの変換関数

## 仕様書変更箇所

- 参照: `team/model.md` 共通フィールド（`updatedAt?` の行「タスク・スケジュール・進め方は常に持つ」、書き込み経路は共通のヘルパーで 4 項目を付ける）、`task/model.md` TaskItem・TaskItemEvent（`createdAt` は必須の timestamp）
- 仕様変更の有無: なし。正本に、日時の欠損を既定の日時で読む記述も、欠損時の扱いの記述も無い（`docs/仕様・計画/` と `docs/共通用語/` を `1970`・`欠損`・`既定日時`・`serverTimestamp` で検索して 0 件）。タスク・変更の記録は、正本の「常に持つ」「必須」に実装を合わせる。動画依頼の日時は正本に記述が無く、型（`Date`）と、書き込みが必ず日時を付けること（根拠・仮定）に合わせる

## 設計

- データモデル: 変更なし（型 `TaskItem.createdAt` / `updatedAt`、`TaskItemEvent.createdAt`、`VideoRequest.createdAt` / `updatedAt` は今も `Date`）。既存データの移行はしない
- アクセス制御: 変更なし
- インデックス: 変更なし
- 処理の流れ:
  1. `src/lib/taskItems/convert.ts`: `toDateOrNull(...) ?? new Date(0)` の 3 か所（`toTaskItem` の `createdAt`・`updatedAt`、`toTaskItemEvent` の `createdAt`）を、値が Timestamp（`toDate` を持つ値）でなければ `Error` を投げる読み方に変える。メッセージは `タスク {id} の {項目名} が日時ではありません`、変更の記録は `タスクの変更の記録 {id} の createdAt が日時ではありません`。SDK に依存させない（今の `isTimestampLike` を使う）
  2. `src/lib/repositories/videoRequests.ts`: `date(...) ?? new Date(0)` の 2 か所を同じく例外にする。メッセージは `動画依頼 {id} の {項目名} が日時ではありません`
  3. `src/lib/repositories/taskItems.ts`: 購読でない読み取りの 2 か所（`fetchItems` の `d.data()`、`getItem` の `snap.data()`）を、購読と同じ `data({ serverTimestamps: 'estimate' })` にする。この端末の書き込みが確定する前に読むと、serverTimestamp の項目が `null` で返り、手順 1 の例外になるため
  4. Admin SDK の読み取り（`taskItemsAdmin.ts`、`taskLookups.ts`）と、動画依頼の購読（`videoRequests.ts` の `d.data()`）は変えない。未確定の serverTimestamp が来ない（根拠・仮定）
  5. 例外の伝わり方。変換関数を通る経路は次の表で全部（`toTaskItem(`・`toTaskItemEvent(`・`toVideoRequest(` と、それを呼ぶ関数を `src/`・`functions/src/` で検索した結果。`functions/src/` に呼び出しは無い）。受ける側のコードは変えない。欠損のあるドキュメントを読んだときの結果は表のとおり

     | 変換の呼び出し                                                                        | 使う側                                                                                                                                                          | 種類     | 欠損を読んだときの結果                                                                                                                                                                                                                                                                                                                                         |
     | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
     | `taskItems.ts` `subscribeItems`                                                       | タスクのストア（ガント）、`gantt/list/page.tsx`、`team/[uid]/page.tsx`、`TaskItemDrawer.tsx` の直下の子の購読                                                   | 購読     | `onSnapshot` のコールバックの中で投げられる。`onError` には渡らず、`callback` は呼ばれない（そのスナップショットの全件が画面に反映されない）                                                                                                                                                                                                                   |
     | `taskItems.ts` `subscribeTaskItemEvents`                                              | `TaskItemDrawer.tsx`（変更の記録）                                                                                                                              | 購読     | 同上。ただし `createdAt` の項目が無いものは、購読の `orderBy('createdAt')` の結果に入らず、例外にならない（今と同じく一覧に出ない）。手順 6 の検査で見つける                                                                                                                                                                                                   |
     | `videoRequests.ts` `subscribeVideoRequests`                                           | `video-requests/page.tsx`                                                                                                                                       | 購読     | 同上。ただし `createdAt` の項目が無いものは、購読の `orderBy('createdAt')` の結果に入らず、例外にならない（今と同じく一覧に出ない）。手順 6 の検査で見つける                                                                                                                                                                                                   |
     | `taskItems.ts` `getItem`・`getItems`・`listChildren`・`listDescendants`               | 操作層（`firestoreTaskItemsPort` を渡すタスクの操作すべて）                                                                                                     | 1 回読み | 操作が例外で終わり、呼び出し元に返る。書き込みは行われない                                                                                                                                                                                                                                                                                                     |
     | `taskItems.ts` `getItem`                                                              | `TaskItemDrawer.tsx`（読み込み済みに無いタスクを ID で開く。操作層を通さない）                                                                                  | 1 回読み | 例外が `null` に置き換えられ、ドロワーに「タスクが見つかりません」が出る。ログは出ない（対象範囲・含まない）                                                                                                                                                                                                                                                   |
     | `taskItems.ts` `getItems`                                                             | `useTaskItemRootTitles.ts`（子タスクに添える最上位タスクのタイトル。操作層を通さない。使うのは `gantt/list/page.tsx`・`team/[uid]/page.tsx`・`AIChatPage.tsx`） | 1 回読み | 読み込みの失敗として扱われ、その回に ID で読もうとした最上位タスクのタイトルが 1 件も添えられない。タスクの一覧・担当者別の画面は「最上位タスクのタイトルを読み込めませんでした」、AI 相談は「タスクを読み込めませんでした。AI にタスクの情報を渡せていません」が出る。タスクそのものの表示は変わらない。AI 相談は、そのタイトルなしのタスクの情報で相談できる |
     | `taskItems.ts` `fetchTaskItemsInStatuses`、`getItem`                                  | `AIChatPage.tsx`（AI 相談のタスクの読み込み、ピン留めしたタスク）                                                                                               | 1 回読み | 読み込みの失敗として扱われ、「タスクを読み込めませんでした。AI にタスクの情報を渡せていません」が出る。タスクの情報なしで相談できる                                                                                                                                                                                                                            |
     | `taskItems.ts` `fetchAllTaskItems`                                                    | `dashboard/page.tsx`                                                                                                                                            | 1 回読み | 読み込みの失敗として扱われ、ダッシュボードのタスクの欄がエラー表示になる                                                                                                                                                                                                                                                                                       |
     | `taskItemsAdmin.ts` `AdminTaskItemsPort`                                              | `handleButtonClick.ts`（`/risukerugg` の「登録する」）                                                                                                          | Admin    | 登録の途中なら IN-020-3 の「それ以外のエラー」（「登録中にエラーが発生しました」とログ）                                                                                                                                                                                                                                                                       |
     | 同上                                                                                  | `handleTaskItemButton.ts`（完了ボタン）                                                                                                                         | Admin    | ログに残し、「操作に失敗しました。時間をおいて再度お試しください。」を返す。タスクは変わらない                                                                                                                                                                                                                                                                 |
     | 同上                                                                                  | `handleVideoDelivery.ts`（動画・サムネの納品）                                                                                                                  | Admin    | トランザクションが例外で終わり、依頼・タスクは変わらない。ログに残し、「納品を処理できませんでした。依頼の状態を確認してください。」を返す。この処理は、メッセージが「。」で終わる例外をそのまま利用者に返すため、手順 1・2 のメッセージは「。」で終えない                                                                                                     |
     | `taskLookups.ts` `loadAiTaskContext`（`toTaskItem` と `AdminTaskItemsPort.getItems`） | `handleRisukerugg.ts`（`/risukerugg` の実行）                                                                                                                   | Admin    | ログに残し、「ごめん、処理中にエラーが起きちゃった…。時間をおいてもう一度試してみてね。」を返す。提案は作られない                                                                                                                                                                                                                                              |

  6. 本番データの検査（欠損があると上の表の経路がそのチームで止まるため、実装をマージする前に行う）
     - 検査するもの: `scripts/check-missing-timestamps.mjs`（新規。Admin SDK。読み取りだけで、書き込みの処理を持たない）。接続は `scripts/migration-runbook.md` の前提条件と同じ（`FIREBASE_SERVICE_ACCOUNT_KEY`）
     - 対象のコレクションと項目: `teams/{teamId}/taskItems` の `createdAt`・`updatedAt`、`teams/{teamId}/taskItemEvents` の `createdAt`、`teams/{teamId}/videoRequests` の `createdAt`・`updatedAt`。コレクショングループで全チームの全件を読む（読む項目は `select` で日時の項目だけにする）
     - 欠損の判定: 手順 1・2 と同じ。値が Timestamp でなければ欠損（項目が無い、`null`、Timestamp でない値）
     - 出力と終了コード: コレクションごとの読んだ件数と欠損の件数、欠損ごとのドキュメントのパスと項目名。欠損が 0 件なら終了コード 0、1 件以上なら 1
     - 実施する時点と人: 実装 PR のレビューセットが済んだ後、マージの前に、本番の鍵を持つ人間が実装 PR のブランチで 1 回実行し、出力の件数を実装 PR のコメントに残す。この PR は、そのコメントが付くまでマージしない（`bug` の Issue を閉じる PR だが、エージェントはマージしない。PR 本文の先頭にその旨を書く）
     - 欠損が 0 件: マージできる。検査の後に欠損が増える経路は無い（移行は適用済みでスクリプトは削除済み。今の書き込みは、どれも日時を付ける。根拠・仮定）
     - 欠損が 1 件以上: 実装 PR をマージしない。出力を Issue に貼り、補修を別の変更として行ってから、検査をやり直す。補修の値の仮の決定は、Firestore が持つそのドキュメントの作成時刻（`createTime`）を `createdAt` に、最終更新時刻（`updateTime`）を `updatedAt` に書く（既定の日時を作らず、記録のある値を使う）。補修の実施はユーザー確認が必要
     - スクリプトは読み取りだけのため、検査の後も残す。`scripts/migration-runbook.md` の「現行スクリプト一覧」に行を足す

- 再利用: `convert.ts` の `isTimestampLike`（検査のスクリプトは `.mjs` で `src/` を import できないため、同じ判定〈`toDate` を持つ値か〉をスクリプトに書く）。日時でなければ投げる関数を `convert.ts` に 1 つ置き、`toTaskItem`・`toTaskItemEvent` で使う。`videoRequests.ts` は既存の `date` の結果が `null` のとき投げる（`convert.ts` の関数は import しない。メッセージの対象名が違うため）
- 互換性: `createdAt`・`updatedAt` を持つドキュメントの読み取り結果は変わらない。欠損のあるドキュメントが 1 件でもあると、それを含む購読・読み取りが例外になり、設計 5 の表の結果になる（今は 1970-01-01 として読まれ、タスクは比較に、変更の記録は表示に使われる。動画依頼の `createdAt`・`updatedAt` は、読んだ後に表示にも比較にも使われない）。変更の記録・動画依頼で `createdAt` の項目が無いものは、今も実装後も購読の結果に入らず、一覧に出ない

## 受入条件

ID は、同じ仕様 PR に入る `risukerugg-confirm-double-press.md`（AC-1〜AC-10）と重ならない番号にした。

| ID    | 入力・操作                                                                                                                                                                                                                                                                                                                     | 期待結果                                                                                                                                                                                                    |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-21 | `toTaskItem('i1', …)` に、`createdAt` が無い（`updatedAt` は Timestamp）データを渡す                                                                                                                                                                                                                                           | `i1` と `createdAt` を含み、「。」で終わらないメッセージの例外を投げる                                                                                                                                      |
| AC-22 | `toTaskItem('i1', …)` に、`updatedAt` が `null`（`createdAt` は Timestamp）のデータを渡す                                                                                                                                                                                                                                      | `i1` と `updatedAt` を含み、「。」で終わらないメッセージの例外を投げる                                                                                                                                      |
| AC-23 | `toTaskItemEvent('e1', …)` に、`createdAt` が無いデータを渡す                                                                                                                                                                                                                                                                  | `e1` と `createdAt` を含み、「。」で終わらないメッセージの例外を投げる                                                                                                                                      |
| AC-24 | `toTaskItem` に `createdAt`・`updatedAt` が Timestamp で、`startAt`・`dueAt` が無いデータを渡す                                                                                                                                                                                                                                | `createdAt`・`updatedAt` は Timestamp の日時、`startAt`・`dueAt` は `null`。例外を投げない                                                                                                                  |
| AC-25 | `subscribeVideoRequests` のスナップショットに、`createdAt` が `null` の動画依頼 `v1`、または `updatedAt` が無い動画依頼 `v1` が 1 件含まれる                                                                                                                                                                                   | スナップショットのコールバックが、`v1` と欠けた項目名を含み、「。」で終わらないメッセージの例外を投げる。`callback` は呼ばれない                                                                            |
| AC-26 | `subscribeVideoRequests` のスナップショットの全件が `createdAt`・`updatedAt` を持つ                                                                                                                                                                                                                                            | `callback` に、各ドキュメントの `createdAt`・`updatedAt` がその日時で渡る                                                                                                                                   |
| AC-27 | `firestoreTaskItemsPort.getItem` / `getItems` / `listChildren` / `listDescendants`、`fetchTaskItemsInStatuses`（状態 1 個以上）、`fetchAllTaskItems` を呼ぶ                                                                                                                                                                    | どの呼び出しでも、読んだ各ドキュメントの `data` が `{ serverTimestamps: 'estimate' }` 付きで呼ばれる                                                                                                        |
| AC-28 | `AdminTaskItemsPort.getItem` で、`createdAt` の無いタスクを読む                                                                                                                                                                                                                                                                | 返す Promise が AC-21 と同じ例外で reject される                                                                                                                                                            |
| AC-29 | `src/` と `functions/src/` を `new Date(0)` で検索する                                                                                                                                                                                                                                                                         | `convert.ts`・`videoRequests.ts` に、`createdAt`・`updatedAt` を `new Date(0)` で埋める記述が無い                                                                                                           |
| AC-30 | Firestore Emulator に、`createdAt` の無い `taskItems` 1 件、`updatedAt` が `null` の `taskItems` 1 件、`createdAt` が文字列の `taskItemEvents` 1 件、`createdAt` の無い `taskItemEvents` 1 件、`updatedAt` の無い `videoRequests` 1 件、`createdAt` の無い `videoRequests` 1 件と、日時のそろった各 1 件を置き、検査を実行する | 欠損として、置いた 6 件のパスと項目名がちょうど 6 行出る。コレクションごとの読んだ件数（`taskItems` 3・`taskItemEvents` 3・`videoRequests` 3）と欠損の件数（2・2・2。同じ順）が出る。終了コードになる値は 1 |
| AC-31 | 3 つのコレクションの全件が日時を持つ状態で、検査を実行する                                                                                                                                                                                                                                                                     | 欠損は 0 件。終了コードになる値は 0                                                                                                                                                                         |
| AC-32 | AC-30 の検査の前後で、Emulator の 3 つのコレクションの全ドキュメントを読む                                                                                                                                                                                                                                                     | 件数と内容が検査の前と同じ                                                                                                                                                                                  |

検証方法: AC-21〜AC-24 は `tests/unit/taskItems/convert.test.ts`。AC-25〜AC-27 は `firebase/firestore` を `tests/unit/taskItems/subscribeForList.test.ts` と同じ方式でモックし、`onSnapshot` に渡されたコールバック・`getDoc` / `getDocs` の戻り値の `data` を呼んで比べる。AC-28 は `tests/unit/` で Admin SDK の `Firestore` をモックする。AC-27 の `getItem`・`getItems` は `getDoc`、ほかは `getDocs` の戻り値で確かめる。AC-30〜AC-32 は `tests/emulator/checkMissingTimestamps.test.ts`（スクリプトは、検査の関数〈`Firestore` を受け取り、件数・欠損の一覧・終了コードになる値を返す〉を export し、コマンドとして直接実行されたときだけ接続・出力・終了を行う。テストは Emulator の `Firestore` でその関数を呼ぶ）。本番での実行結果は受入条件にせず、設計 6 の手順で実装 PR のコメントに残す。

## 影響ファイル（想定）

- `src/lib/taskItems/convert.ts`
- `src/lib/repositories/taskItems.ts`
- `src/lib/repositories/videoRequests.ts`
- `tests/unit/taskItems/convert.test.ts`（今の 3 件は `createdAt`・`updatedAt` の無いデータを渡している。日時を足す）
- `tests/unit/taskItems/deleteCompletedTaskItems.test.ts`（`:334` で `toTaskItem` に渡すデータ。`createdAt` が無ければ足す）
- `tests/unit/videoRequests/`・`tests/unit/taskItems/`（AC-25〜AC-28 の新規テスト）
- `scripts/check-missing-timestamps.mjs`（新規）、`tests/emulator/checkMissingTimestamps.test.ts`（新規）
- `scripts/migration-runbook.md`（現行スクリプト一覧に行を足す）
- `tests/emulator/videoRequestTaskItems.test.ts`（`addChild` が作る子タスクに日時が無い。日時を足す）
- `toTaskItem`・`toTaskItemEvent` に日時の無いデータを渡している他のテスト（`pnpm test`・`pnpm test:emulator` で落ちたものを直す）

## 制約・注意

- JST・権限・プラン制限: 該当なし
- 外部サービス: 該当なし
- 本番に欠損のあるドキュメントが 1 件でもあると、そのドキュメントを読むチームで、設計 5 の表の経路が止まる: タスクのガント・一覧・担当者別の画面・変更の記録・動画依頼の一覧が更新されない（変更の記録・動画依頼で `createdAt` の項目が無いものは除く。設計 5 の表）、タスクの操作が失敗する、ID で開いたタスク詳細ドロワーが「タスクが見つかりません」になる、タスクの一覧・担当者別の画面・AI 相談で最上位タスクのタイトルが添えられない、ダッシュボードと AI 相談がタスクを読めない、Discord の「登録する」・完了ボタン・納品・`/risukerugg` がエラーを返す。そのため、設計 6 の検査で 0 件を確かめるまで実装をマージしない
- 実装 PR は `risukerugg-confirm-double-press.md` の実装と分ける（仮の決定）。本番の検査を待つ間、そちらの修正のマージを止めないため
- 例外のメッセージを「。」で終えない（設計 5 の納品の行）

## 根拠・仮定

- 根拠: Issue #523 の「想定される対応」（既定日時で埋めず、エラーとして可視化する。`d.data()` で読む非購読経路で未確定値が来ないことを確認してから外す）
- 現行の挙動の根拠
  - 既定日時で埋めている箇所: `src/lib/taskItems/convert.ts:52-53,69`、`src/lib/repositories/videoRequests.ts:79-80`
  - 揃える先の読み方（欠損で例外）: `createdAt`・`updatedAt` の両方は `src/lib/repositories/playbooks.ts:43-44`、`schedules.ts:19,22`。`createdAt` だけは `categories.ts:25`、`taskStatuses.ts:28`（`updatedAt` の欠損は `null` で読む。`categories.ts:27`、`taskStatuses.ts:30`）
  - 購読は推定値で読んでいる: `src/lib/repositories/taskItems.ts:43,165`
  - 操作層を通さない 1 回読み: `src/components/gantt/TaskItemDrawer.tsx:73-74`（例外を `null` に変える。表示は `:110`）、`src/hooks/useTaskItemRootTitles.ts:35,45-47`（`getItems` は `Promise.all` で 1 件の失敗が全体の失敗になる。`taskItems.ts:187-190`）。表示は `gantt/list/page.tsx:188-192`、`team/[uid]/page.tsx:180-184`、`AIChatPage.tsx:716-720`
- 非購読経路の確認結果
  - クライアント SDK（`src/lib/repositories/taskItems.ts:31,184`）: 未確定の serverTimestamp が**来うる**。`commit`（`:207-219`）は `writeBatch` で `createdFields` / `updatedFields`（serverTimestamp）を書く。クライアント SDK の `getDoc` / `getDocs` の結果は、この端末の確定前の書き込みを重ねたもので、`data()` の既定（`serverTimestamps: 'none'`）では未確定の項目が `null` になる。前の操作の `commit` が返る前に次の操作が同じタスクを読む場合、オフラインで書き込みが保留の場合に当たる。そのため設計 3 で `estimate` にする。エミュレーターでの実測はしていない（SDK の `SnapshotOptions.serverTimestamps` の仕様からの判断）
  - 購読でない読み取りの `createdAt`・`updatedAt` を使う処理は無い（操作層は読まない。`updatedAt` を比べるのは購読の結果を扱う `src/lib/taskItems/gantt.ts:61`、`createdAt` は `gantt.ts:154`）。`estimate` にしても判定は変わらない
  - Admin SDK（`taskItemsAdmin.ts:40,50`、`taskLookups.ts:66`）: 来ない。Admin SDK の読み取りはサーバーの確定値だけを返す（端末側の保留中の書き込みを重ねない）
  - 動画依頼（`videoRequests.ts:107`）: 来ない。クライアントは `videoRequests/{id}` に書かない（作成・更新は callable `createVideoRequest` など。`saveVideoRequestSettings` が書くのは `settings/videoRequests`）。Functions は `createdAt`・`updatedAt` を書く（`functions/src/videoRequests/videoRequests.ts:304-305`）
- 置いた仮定
  - 本番に欠損のあるドキュメントがあるかは未確認で、**ありうる**前提で設計 6 を置いた
    - 今の書き込みは日時を付ける: クライアントと Discord の操作層は共通のヘルパー（`src/lib/firebase/audit.ts:11-18`、`auditAdmin.ts:12-18`）、Functions が作る・更新するタスクも同じ形のヘルパー（`functions/src/lib/audit.ts:15,20`、`functions/src/taskItems/write.ts:126,153,205`）、変更の記録は `functions/src/taskItems/write.ts:88`・`functions/src/videoRequests/taskItemCleanup.ts:53`・`src/lib/repositories/taskItems.ts:217`・`taskItemsAdmin.ts:93`、動画依頼は `functions/src/videoRequests/videoRequests.ts:304-305`
    - 移行で作られたタスクは共通のヘルパーを通っていない。移行は `createdAt` を `null` で移した文書を作りうる。適用済みの移行スクリプト（削除済み。Git 履歴の `scripts/migrate-task-items/plan.mjs:186-190` の `readCreatedAt`、呼び出しは `:244,298,365`）は、旧タスク・ブリーフ・工程の `createdAt` が Timestamp でなければ、要確認に「createdAt が日時でない。null で移す」を出して `createdAt: null` を書く。`updatedAt` は移行の時刻を必ず書く（`:219`、`index.mjs:126`）
    - 移行の実行時の「要確認」の出力はリポジトリに無く、該当した件数は分からない
    - 移行は `taskItemEvents` を書かず（`docs/変更仕様/task-items-migration.md` 仮決定 12）、`videoRequests` を作らない。この 2 つは今の書き込み経路だけで、欠損の見込みは低いが、同じ検査に含める
  - 比較した案（軸: 既存データの扱い）
    - A 欠損を例外にし、マージ前に本番を検査する（採用）: 正本（`createdAt` は必須の timestamp）と Issue の方針（エラーとして可視化）に合う。欠点は、検査に本番の鍵を持つ人の作業が要ること
    - B 検査せずに例外にする: 欠損が 1 件あるチームで、タスクの画面と Discord の操作が止まる
    - C `createdAt` だけ `null` を許す（型を `Date | null` にする）: 移行の結果をそのまま読めるが、正本の「必須」を変え、`createdAt` を使う処理すべてに `null` の分岐が要る
  - 補修の値（`createTime`・`updateTime`）は仮の決定。移行で `null` になった文書の `createTime` は移行の時刻で、旧データの作成日時ではない
  - `onSnapshot` のコールバックで投げた例外は `onError` に渡らず、ブラウザのコンソールに出る（進め方などの今の挙動と同じと想定。実測していない）
- 変更仕様を `risukerugg-confirm-double-press.md` と分けた理由: 目的・対象の機能・参照する正本が別で、1 つのファイルの「変更名」「目的」に収まらないため。実装 PR も分ける（制約・注意）

## 用語追加候補

なし
