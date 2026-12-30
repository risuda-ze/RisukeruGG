# タスク・動画依頼の購読で、変換の失敗をエラー表示に渡す

## 目的

日時の欠けたタスク・変更の記録・動画依頼が 1 件でもあると、ガント・一覧・動画依頼の画面が読み込み中のまま止まり、チームメンバーは待てばよいのか壊れているのか分からない。変換の失敗を購読の `onError` に渡し、今ある読み込み失敗の表示を出す。

この変更は、日時の欠損を例外にする変更仕様（以下「元の仕様」）の続き。元の仕様は `git show 'bfce6b6^:docs/変更仕様/task-video-request-missing-timestamps.md'` で読む。実装は PR #819 に足し、このファイルも #819 で消す。

## 対象範囲

- 含む:
  - `src/lib/repositories/taskItems.ts` の `subscribeItems`（`subscribeTaskItemsInRange`・`subscribeUndatedTaskItems`・`subscribeTaskItemChildren`・`subscribeTaskItemsForList`・`subscribeTaskItemsByAssignee` が通る）と `subscribeTaskItemEvents`
  - `src/lib/repositories/videoRequests.ts` の `subscribeVideoRequests`
  - 失敗の後に正常なスナップショットが届いたときの、ガントのストアとタスク詳細ドロワーのエラー表示
- 含まない:
  - ほかの購読（進め方・スケジュール・カテゴリ・タスクの状態・コラボ・所属者・対応不可時間・設定）
  - 1 回読み（ダッシュボード、AI 相談、最上位タスクのタイトル、ID で開くドロワー、操作層）。元の仕様のまま
  - 欠けた 1 件だけを除いて残りを表示すること（欠損を隠すため）
  - 新しい画面部品・文言

### 元の仕様との関係

次を、この仕様で置き換える。

| 元の仕様の箇所                                                                                                          | 置き換え                                                    |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| AC-25                                                                                                                   | AC-33                                                       |
| 対象範囲「含まない」の 1 行目（例外を画面に表示すること）                                                               | 上の「含む」の購読では表示する。ほかの購読は今のまま        |
| 設計 5 の「受ける側のコードは変えない」                                                                                 | ガントのストアとタスク詳細ドロワーを変える                  |
| 設計 5 の表の `subscribeItems`・`subscribeTaskItemEvents`・`subscribeVideoRequests` の 3 行の「欠損を読んだときの結果」 | 下の「画面ごとの結果」の表                                  |
| 制約・注意の「画面・一覧が更新されない」（購読の画面）                                                                  | 画面にエラーが出て、欠損が直るまでその一覧を見られない      |
| 根拠・仮定の「例外は `onError` に渡らず、ブラウザのコンソールに出る」                                                   | 上の「含む」の購読では `onError` に渡り、コンソールにも出る |

AC-21〜AC-24、AC-26〜AC-32 と、上に挙げていない記述は元のまま有効。特に次は変わらない。

- `createdAt` の項目が無い変更の記録・動画依頼は、購読の `orderBy('createdAt')` の結果に入らず、エラーにもならない
- 本番データの検査（設計 6）で 0 件を確かめるまで、#819 をマージしない

## 仕様書変更箇所

- 参照: `docs/仕様・計画/task/requirements.md` の TA-024-3・TA-049、`docs/仕様・計画/video-request/flows.md`
- 仕様変更の有無: なし。ガント・一覧・担当者別の画面・変更の記録・動画依頼の一覧の、読み込み失敗の表示を定めた記述は正本に無い。表示も今あるものを使う

## 設計

- データモデル: 変更なし
- アクセス制御: 変更なし
- インデックス: 変更なし
- 処理の流れ:
  1. 共通の関数を `src/lib/firebase/snapshot.ts` に 1 つ作る。変換関数・`callback`・`onError` を受け取り、`onSnapshot` に渡すコールバックを返す
     - 変換だけを `try` で囲む。変換が例外を投げたら、`reportError(例外)` を 1 回呼び、`onError` があれば同じ例外を渡して終わる。`callback` は呼ばない
     - 変換できたら、`try` の外で `callback` を呼ぶ。`callback`（ストア・画面、`subscribeTaskItemChildren` の並べ替え）の例外は捕まえず、`onError` に渡さない
     - 例外の種類は見分けない。日時の欠損以外で変換が失敗しても同じ扱いにする
  2. `subscribeItems`・`subscribeTaskItemEvents`・`subscribeVideoRequests` の `onSnapshot` の 2 番目の引数を、この関数で作る。`onSnapshot` の 3 番目の引数（SDK のエラー）は今のまま
  3. `taskItems.ts` の `onError` の型を `(err: Error) => void` にする（変換の例外は `FirestoreError` でないため）
  4. 原因の記録は手順 1 の `reportError` だけで行い、ストア・画面では出さない。`reportError` は、捕まえた例外を「捕まえられなかった例外」としてブラウザに報告する標準の関数で、コンソールへの出力と Sentry の自動収集が今と同じ経路で残る。`console.error` にすると、Sentry に届かなくなる
  5. ガントのストア（`src/stores/taskItems.ts`）は、2 本の購読（日時あり・日時なし）の失敗を別々に覚える
     - どちらかが失敗している間は `error` を `LOAD_ERROR` にし、両方とも失敗していなければ `null` にする。片方の成功で、もう片方の失敗を消さない
     - 失敗したときに `loading` を `false` にするのをやめる（両方の結果が届くまで `true`）。画面は `error` を先に見るため、失敗中に読み込み中の表示は出ない。`false` にすると、片方が失敗から直ったとき、もう片方が届く前に欠けた一覧が出る
  6. タスク詳細ドロワー（`TaskItemDetail`）は、子の購読と変更の記録の購読の失敗を、操作のエラー（`error`）と別の状態で、購読ごとに覚える
     - 正常なスナップショットが届いたら、その購読の失敗だけを消す
     - 表示は今の 1 行（`errorLine`）のまま。操作のエラーがあればそれを、無くてどちらかの購読が失敗していれば「子タスクと変更の記録を読み込めませんでした」を出す
     - 今は 1 つの `error` を共用していて、操作を始めると読み込みの失敗が消える。分けるので消えなくなる
  7. 一覧・担当者別の画面・動画依頼の画面のコードは変えない

- 画面ごとの結果（対象の購読の呼び出し元は次で全部。どれも `onError` を渡している）:

  | 画面                                     | 購読                                                     | 変換が失敗したときの表示                                                                                                                                                                                                     | 読み込み中         | 次に正常なスナップショットが届いたとき               |
  | ---------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ---------------------------------------------------- |
  | ガント `/gantt`                          | `subscribeTaskItemsInRange`・`subscribeUndatedTaskItems` | チャートの代わりに「タスクを読み込めませんでした」                                                                                                                                                                           | 出ない             | 2 本とも失敗していなければ、チャートに戻る（手順 5） |
  | 一覧 `/gantt/list`                       | `subscribeTaskItemsForList`                              | 一覧の代わりに「タスクを読み込めませんでした」                                                                                                                                                                               | 出ない             | 一覧に戻る（今のコードのまま）                       |
  | 担当者別 `/team/{uid}`                   | `subscribeTaskItemsByAssignee`                           | 「担当中のタスク」の欄に「タスクを読み込めませんでした」。件数は出ない。プロフィールは出る                                                                                                                                   | 出ない             | 担当中のタスクに戻る（今のコードのまま）             |
  | タスク詳細ドロワー（ガント・一覧で開く） | `subscribeTaskItemChildren`・`subscribeTaskItemEvents`   | ドロワー上部に「子タスクと変更の記録を読み込めませんでした」。失敗した欄は直前の内容のまま（まだ届いていなければ「子タスクはありません」「記録はありません」）。子が一度も届いていなければ、スタッフに状態の入力欄を出さない | もともと出ない     | 2 本とも失敗していなければ、エラーが消える（手順 6） |
  | 動画依頼 `/video-requests`               | `subscribeVideoRequests`                                 | 一覧の代わりに「動画依頼の読み込みに失敗しました。」と、例外のメッセージ（`動画依頼 {id} の {項目名} が日時ではありません`）と「再読み込み」                                                                                 | 出ない             | 一覧に戻る（今のコードのまま）                       |
  | ダッシュボード `/dashboard`              | 対象の購読なし（`fetchAllTaskItems` の 1 回読み）        | 「締切が近いタスク」に「タスクを読み込めませんでした」。タスクの統計カードは出ない（今のまま）                                                                                                                               | 出ない（今のまま） | 開き直すまで変わらない（TA-024-3）                   |

- 再利用: 各画面の今のエラー表示、`LOAD_ERROR`。新規の `snapshot.ts` は、同じ `try` を 3 か所に書かないため
- 互換性: 全件を変換できるときの結果は変わらない。表示中の画面に欠損が届くと、今は直前の内容が残るが、エラー表示に切り替わる（動画依頼のカードに入力中の文は消える）。SDK のエラー（権限の拒否）では購読が終わり、次のスナップショットは届かないため、エラー表示が残る（今と同じ）

## 受入条件

ID は元の仕様（AC-1〜AC-32）の続き。「失敗のスナップショット」は、変換が例外になるドキュメントを 1 件含むものを指す。

| ID    | 入力・操作                                                                                                                                                                                                                                             | 期待結果                                                                                                                                                                            |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-33 | `subscribeVideoRequests` に、`createdAt` が `null` の動画依頼 `v1`、または `updatedAt` が無い動画依頼 `v1` を含むスナップショットを渡す                                                                                                                | `onError` が 1 回呼ばれ、引数の `message` が `v1` と欠けた項目名を含み「。」で終わらない。`reportError` が同じ例外で 1 回呼ばれる。`callback` は呼ばれず、例外も投げられない        |
| AC-34 | `subscribeTaskItemsInRange`・`subscribeUndatedTaskItems`・`subscribeTaskItemChildren`・`subscribeTaskItemsForList`（状態 1 個、完了を含める）・`subscribeTaskItemsByAssignee` のそれぞれに、`updatedAt` が無いタスク `i1` を含むスナップショットを渡す | AC-33 と同じ（`i1` と `updatedAt`）                                                                                                                                                 |
| AC-35 | `subscribeTaskItemEvents` に、`createdAt` が `null` の記録 `e1` を含むスナップショットを渡す                                                                                                                                                           | AC-33 と同じ（`e1` と `createdAt`）                                                                                                                                                 |
| AC-36 | `subscribeVideoRequests`・`subscribeUndatedTaskItems`・`subscribeTaskItemEvents` のそれぞれに、失敗のスナップショット、全件を変換できるスナップショットの順に渡す                                                                                      | 2 つ目で `callback` が 1 回、全件で呼ばれる。`onError` と `reportError` は 1 回のまま                                                                                               |
| AC-37 | AC-36 の 3 つの購読のそれぞれで、`callback` が例外を投げるようにし、全件を変換できるスナップショットを渡す                                                                                                                                             | その例外がそのまま投げられる。`onError` と `reportError` は呼ばれない                                                                                                               |
| AC-38 | `onError` を渡さずに `subscribeVideoRequests` を呼び、失敗のスナップショットを渡す                                                                                                                                                                     | `reportError` が 1 回呼ばれる。例外は投げられない                                                                                                                                   |
| AC-39 | ガントのストアで、日時ありの購読が失敗し、次に日時なしの購読が成功する。逆の組でも行う                                                                                                                                                                 | `error` は「タスクを読み込めませんでした」のまま                                                                                                                                    |
| AC-40 | AC-39 の後、失敗していた購読が成功する                                                                                                                                                                                                                 | `error` は `null`、`loading` は `false`。`dated`・`undated` に両方の結果が入る                                                                                                      |
| AC-41 | ガントのストアで、日時ありの購読が失敗し、日時なしの結果が届く前に日時ありの購読が成功する。その後、日時なしの購読が成功する                                                                                                                           | 日時なしが届く前は `error` が `null`、`loading` が `true`。届いた後は `loading` が `false`                                                                                          |
| AC-42 | タスク詳細ドロワーで、子の購読と変更の記録の購読が両方失敗し、片方ずつ成功する                                                                                                                                                                         | 失敗中と、片方だけ成功した時点では「子タスクと変更の記録を読み込めませんでした」が出る。両方成功すると消える                                                                        |
| AC-43 | タスク詳細ドロワーで、子の購読が失敗した後、状態の変更が成功する                                                                                                                                                                                       | 「子タスクと変更の記録を読み込めませんでした」が残る                                                                                                                                |
| AC-44 | タスク詳細ドロワーで、状態の変更が失敗した後、子の購読に正常な結果が届く                                                                                                                                                                               | 「保存に失敗しました。時間をおいてもう一度お試しください」が残る                                                                                                                    |
| AC-45 | `updatedAt` の無いタスク（担当者あり・日時あり）が 1 件あるチームで `/gantt`・`/gantt/list`・`/team/{uid}` を開く。表示を確かめた後、そのタスクに `updatedAt` を入れる                                                                                 | 「タスクを読み込めませんでした」が出て、読み込み中の表示が無い。`updatedAt` を入れると、画面を開き直さずにエラーが消え、タスクが出る                                                |
| AC-46 | 日時のそろったタスクに、`createdAt` が `null` の変更の記録が 1 件ある。`/gantt/list?item={id}` を開く。表示を確かめた後、その記録に `createdAt` を入れる                                                                                               | ドロワーに「子タスクと変更の記録を読み込めませんでした」が出て、読み込み中の表示が無い。`createdAt` を入れると、エラーが消え、記録が 1 件出る                                       |
| AC-47 | `updatedAt` の無い動画依頼が 1 件あるチームで `/video-requests` を開く。表示を確かめた後、その依頼に `updatedAt` を入れる                                                                                                                              | 「動画依頼の読み込みに失敗しました。」と、その依頼の ID と `updatedAt` を含む文が同じカードに出て、読み込み中の表示が無い。`updatedAt` を入れると、エラーが消え、依頼のカードが出る |

検証方法:

- AC-33〜AC-38: `tests/unit/videoRequests/subscribeVideoRequests.test.ts` と同じ方式で `firebase/firestore` をモックし、`onSnapshot` に渡されたコールバックを呼ぶ。`reportError` は Node と jsdom に無いため、`vi.stubGlobal` で置く。今の AC-25 のテストは AC-33 に置き換える
- AC-39〜AC-41: `tests/unit/taskItems/taskItemsStore.test.ts`。購読のモックに `onError` を足す
- AC-42〜AC-44: `tests/unit/taskItems/` に、`categoryLoadError.test.tsx` と同じ方式でドロワーを描画するテストを足す
- AC-45〜AC-47: `tests/e2e/gantt/status-subscribe-error.spec.ts`。この spec 専用のチームを使い、欠損は Emulator の owner 権限で書く。各テストの終わりに、欠損させたドキュメントを正常に戻すか消す。読み込み中の表示は `[data-slot="spinner"]` が 0 件であることで確かめる
- ダッシュボードは変えない。今のテスト（`tests/unit/taskItems/dashboardTaskItems.test.tsx` の読み込み失敗）で確かめる

## 影響ファイル（想定）

- `src/lib/firebase/snapshot.ts`（新規）
- `src/lib/repositories/taskItems.ts`、`src/lib/repositories/videoRequests.ts`
- `src/stores/taskItems.ts`
- `src/components/gantt/TaskItemDrawer.tsx`
- `tests/unit/videoRequests/subscribeVideoRequests.test.ts`、`tests/unit/taskItems/`、`tests/e2e/gantt/status-subscribe-error.spec.ts`
- `docs/変更仕様/subscribe-conversion-error.md`（削除）

## 制約・注意

- 権限・プラン制限・JST・外部サービス: 該当なし
- 欠損が 1 件でもあると、そのチームの該当の一覧は、欠損が直るまで見られない。元の仕様の検査（設計 6）を省かない
- 1 つのスナップショットに欠損が複数あっても、報告されるのは最初の 1 件（今と同じ）。全件は設計 6 の検査で分かる

## 根拠・仮定

- ユーザー指示: 変換の失敗も購読の `onError` に渡し、既存のエラー表示を出す。欠けた 1 件だけを除く案は、欠損を隠すので採らない
- 現行の挙動（PR #819 のブランチ `origin/feature/523-missing-timestamps`。画面・ストアのコードは `develop` と同じ）
  - コールバックの例外が `onError` に届かない理由: `firebase/firestore`（`@firebase/firestore` 4.14.1）は、コールバックを `setTimeout` の中でそのまま呼び、例外を捕まえない（`AsyncObserver`）。例外は「捕まえられなかった例外」になる
  - ガント: `src/stores/taskItems.ts:43`（`error` を出し `loading` を `false` にする）。成功時（`:48-56`・`:61-68`）に `error` を消す処理が無い。表示は `src/app/(protected)/gantt/page.tsx:194-201` で、`error` を `loading` より先に見る。このストアを使う画面はガントだけ
  - 一覧: `src/app/(protected)/gantt/list/page.tsx:88-92,198-205`
  - 担当者別: `src/app/(protected)/team/[uid]/page.tsx:52-56,176-192`
  - ドロワー: `src/components/gantt/TaskItemDrawer.tsx:189-196`（`onError` は共用の `error` に入れ、成功時に消さない）、`:208`（操作の開始で `error` を消す）
  - 動画依頼: `src/app/(protected)/video-requests/page.tsx:50-58,97-108`
  - ダッシュボード: `src/app/(protected)/dashboard/page.tsx:80-87,227-247,272-287`
  - Sentry: `src/instrumentation-client.ts` は既定の設定で初期化していて、既定では捕まえられなかった例外を集め、`console.error` は集めない
- 置いた仮定
  - 原因の記録に `reportError` を使う（比べた案は `console.error`。Sentry に届かなくなるため採らない）。対応ブラウザは Next.js の対応範囲（Chrome 111・Safari 16.4 以降）に含まれる。Sentry に届くことは実測していない
  - 動画依頼の画面は、今も `onError` のメッセージをそのまま出している。変換の失敗でもそのまま出す（依頼の ID と項目名が見える）。運営への問い合わせで原因を伝えられ、画面を変えずに済むため
  - ドロワーで失敗した欄に「記録はありません」が残るのは、今の SDK のエラーのときと同じ。上部のエラーと一緒に出るため、変えない

## 用語追加候補

なし
