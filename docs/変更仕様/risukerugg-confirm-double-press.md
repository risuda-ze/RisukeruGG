# `/risukerugg` の「登録する」を連続で押したときの扱い 変更仕様

**状態**: 仕様 PR（Issue #488）
**正本**: `docs/仕様・計画/integration/requirements.md`（IN-020-4）、`docs/仕様・計画/integration/flows.md`（提案確定・修正・キャンセルフロー 手順 3）、`docs/仕様・計画/integration/model.md`（DiscordSession）

## 変更名

`/risukerugg` の「登録する」の処理を、1 つのセッションにつき同時に 1 つだけにする（`risukerugg-confirm-double-press`）

## 目的

提案を出した利用者が「登録する」を短い間に 2 回押すと、2 つの処理がどちらも同じ確認待ちの提案を読み、スケジュール・コラボ・タスクが二重に登録される。2 回目の押下では登録せず、処理中であることを返す。

## 対象範囲

- 含む: 「登録する」（confirm）の開始時の判定と処理中の印、処理中に押されたときの返信、印を外す時点、印が残ったときの扱い
- 含まない:
  - 「登録する」の処理中に押された「修正する」「キャンセル」（今どおり。印を見ずに確認待ちの提案・セッションを消す。進行中の登録は止めない）
  - 「登録する」の処理中に実行された `/risukerugg`（今どおり。新しい提案の保存は印を変えない）
  - 上の 2 つで、処理中にセッションが別の提案に置き換わった後の動き（既知の制限）。進行中の処理（処理 1）は、終わるときに、置き換わった後のセッションにも書く。印を外す（`endConfirm`・置き換えの書き込み）と、新しい提案の「登録する」（処理 2）が付けた印も消え、処理 2 の途中の「登録する」が `busy` にならない。全件成功の削除・`pendingProposals` の置き換えは、新しい提案そのものを消す・書き換える（今と同じ）。印に持ち主を持たせて「自分の印だけを外す」ようにしても、削除・置き換えが残るため、この変更では扱わない。セッションへの書き込みすべてに持ち主の照合を入れる変更は別 Issue（根拠・仮定）
  - 処理が途中で終わった（関数が落ちた）ときの、登録済みの提案の取り消し・自動の再開
  - IN-020-3 の返信の文面と、セッションの更新・削除に失敗したときの案内（変えない）
  - 完了ボタン（`item_done:`）の連続押下（IN-025-3 で扱い済み）

## 仕様書変更箇所

- 参照: `integration/requirements.md` IN-019・IN-020〜IN-020-3、`integration/flows.md` 提案確定・修正・キャンセルフロー、`integration/model.md` DiscordSession
- 仕様変更の有無: あり。この PR で更新した正本
  - `integration/requirements.md`: IN-020-4 を足した（同時に 1 つだけ進める、開始時のトランザクション、処理中に押されたときの返信、印を外す時点、印を外せなかったとき、10 分で無効）
  - `integration/flows.md` 手順 3: 先頭に、開始時のトランザクションと印の扱いを足した
  - `integration/model.md` DiscordSession: `confirmStartedAt?` を足した

## 設計

- データモデル: `discord_sessions/{guildId}` に `confirmStartedAt?: timestamp`（処理を始めたサーバー時刻）を足す。型は `src/types/entities.ts` の `DiscordSession` に `confirmStartedAt?: Date`。既存データの移行は不要（未設定は処理中でない）
- アクセス制御: 変更なし（`discord_sessions` は Admin SDK 専用。IN-021）
- インデックス: 変更なし
- 処理の流れ（`handleButtonClick`）:
  1. `cancel` / `revise` は今どおり（`getSession` → 判定 → 削除・破棄）
  2. `confirm` は `getSession` を呼ばず、`sessionManager.ts` の新しい関数 `beginConfirm(guildId, discordUserId)` を呼ぶ。この関数は Admin SDK のトランザクション 1 つで、セッションを読み、次の順に判定して結果を返す
     1. ドキュメントが無い → `none`
     2. `initiatorDiscordUserId` と `discordUserId` がどちらも空でなく、一致しない → `forbidden`（今の判定と同じ条件）
     3. `pendingProposals`（旧形式 `pendingProposal` を含む。`getSession` と同じ読み方）が無いか 0 件 → `empty`
     4. `confirmStartedAt` があり、`現在時刻 − confirmStartedAt < 10 分` → `busy`
     5. それ以外 → `confirmStartedAt` にサーバー時刻を書き（`updatedAt` は書かない）、`claimed` と、このトランザクションで読んだセッションを返す
  3. 結果ごとの返信。`none` / `forbidden` / `empty` は今の文面のまま、どれもセッションを変えない
     - `none`: 「セッションが見つかりません。`/risukerugg message:リセット` で再開してください。」
     - `forbidden`: 「❌ この操作はプロポーザルを発行した本人のみが実行できます。」
     - `empty`: 「登録する内容が見つかりませんでした。もう一度 AI に依頼してみてください。」
     - `busy`: `⏳ いま登録しているところだよ。結果の返信を待ってね。1 分待っても返信が無いときは、登録できた分を Web で確かめてから「キャンセル」を押して、残りを AI に依頼し直してね。`
  4. `claimed`: 返ってきたセッションの `pendingProposals`・`teamId` で、今の処理（Zod の全件再検証 → 照合 → 状態・カテゴリ・所属者の読み込み → 順に登録）を行う。終わり方ごとの印の扱い

     | 終わり方                                                              | セッション                                                                                                           | 印                                                                                                                                                |
     | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
     | 全件成功                                                              | 今どおり削除                                                                                                         | 削除で消える                                                                                                                                      |
     | Zod の再検証で無効                                                    | 今どおり削除                                                                                                         | 削除で消える                                                                                                                                      |
     | 2 件目以降の提案で失敗（IN-020-3）                                    | `pendingProposals` を残りに置き換え、`updatedAt` をサーバー時刻にする（今の `upsertSession` と同じ。期限を数え直す） | 同じ 1 回の書き込みで `confirmStartedAt` を削除する。この書き込みに失敗したら、今どおり IN-020-3 の案内を出し、印だけを外す書き込みは追加でしない |
     | 先頭の提案で失敗（IN-020-3）                                          | 書き換えない                                                                                                         | 印だけを外す                                                                                                                                      |
     | 照合の拒否（IN-020-1 の 3 つの返信）                                  | 書き換えない                                                                                                         | 印だけを外す                                                                                                                                      |
     | 登録を 1 件も始める前の例外（照合、状態・カテゴリ・所属者の読み込み） | 書き換えない                                                                                                         | 印だけを外し、例外を投げ直す（今どおり返信しない）                                                                                                |

  5. 「印だけを外す」は `sessionManager.ts` の新しい関数 `endConfirm(guildId)`。トランザクションでセッションを読み、ドキュメントがあれば `confirmStartedAt` を削除する（`updatedAt` は書かない）。無ければ何もしない（処理中の「キャンセル」で消えた場合）。返信より前に呼ぶ
  6. `endConfirm` が失敗したら、`console.error` でログに残し、返信がある終わり方（先頭の提案の失敗、照合の拒否）では返信の末尾に次の行を足す
     - `⚠️ セッションを更新できなかったよ。10 分ほど「登録する」を使えないため、急ぐときは「キャンセル」を押して AI に依頼し直してね。`
  7. 処理が途中で終わって印が残ったとき: 手順 2-4 のとおり、10 分たった印は無いものとして扱い、次の「登録する」が印を書き直して処理を始める。10 分以内は `busy` を返す。「キャンセル」はいつでもセッションごと印を消す

- 再利用: `sessionManager.ts` の `getSession` のドキュメント → `DiscordSession` の変換（`beginConfirm` と共有する。関数に切り出す）、`upsertSession`、`deleteSession`。2 件目以降の失敗の書き込みは、`pendingProposals` の置き換え・`updatedAt` の更新・`confirmStartedAt` の削除を 1 回の `set(..., { merge: true })` で行う関数を `sessionManager.ts` に置く（`upsertSession` は `FieldValue.delete()` を受け取れないため）。`updatedAt` を書かないのは、印の記録（`beginConfirm`）と印だけを外す書き込み（`endConfirm`）の 2 つだけ。10 分は `sessionManager.ts` の定数 1 つにする
- 互換性: 1 回だけ押したときの返信・登録・セッションの結果は変わらない。「登録する」の Deferred Update の応答（`route.ts`）は変えない

## 受入条件

| ID    | 入力・操作                                                                                                                                         | 期待結果                                                                                                                                                                      |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-1  | 確認待ちの提案があり印の無いセッションに、発行者が `beginConfirm` を 2 つ同時に呼ぶ（Firestore Emulator）                                          | 片方が `claimed`、もう片方が `busy` を返す。セッションに `confirmStartedAt` が入り、`updatedAt` は呼ぶ前と同じ                                                                |
| AC-2  | 提案 [スケジュール A] の「登録する」の処理中（`beginConfirm` が `busy` を返す状態）に、発行者が「登録する」                                        | 返信は設計 3 の `busy` の文面 1 通。`registerSchedule`・`registerTask`・`registerTaskUpdate`・`registerCollab` はどれも呼ばれない。セッションを更新・削除する関数は呼ばれない |
| AC-3  | 1 回だけ「登録する」（全件成功）                                                                                                                   | 今どおり、全件の完了メッセージを返し、セッションを削除する                                                                                                                    |
| AC-4  | 全件成功の後にもう一度「登録する」                                                                                                                 | 「セッションが見つかりません。…」を返し、1 件も登録しない                                                                                                                     |
| AC-5  | 提案 [スケジュール A, 存在しない taskId の `task_update` B] を「登録する」                                                                         | 返信は IN-020-3 のまま。設計の「再利用」の置き換えの関数が、残り [B] を渡して 1 回呼ばれる。`upsertSession`・`endConfirm`・`deleteSession` は呼ばれない                       |
| AC-6  | AC-5 の後にもう一度「登録する」                                                                                                                    | `busy` にならず、B だけを登録しようとする（A は二重に登録されない）                                                                                                           |
| AC-7  | 先頭の提案が失敗                                                                                                                                   | 返信は IN-020-3 のまま。`pendingProposals` と `updatedAt` は変わらず、`confirmStartedAt` は無い。`endConfirm` は返信の送信より前に呼ばれる                                    |
| AC-8  | `task` を含む提案を、所属者と照合できない利用者（発行者）が「登録する」                                                                            | 返信は IN-020-1 の文面。1 件も登録しない。`pendingProposals` と `updatedAt` は変わらず、`confirmStartedAt` は無い。もう一度押すと `busy` でなく同じ拒否が返る                 |
| AC-9  | AC-7 または AC-8 の操作で、`endConfirm` が失敗                                                                                                     | ログに残る。返信の末尾に設計 6 の `⚠️` の行が足される（その前の行は AC-7・AC-8 と同じ）                                                                                       |
| AC-10 | `task` を含む提案の「登録する」で、状態・カテゴリの読み込み（`loadTaskLookups`）が例外                                                             | `endConfirm` が呼ばれ、`handleButtonClick` は同じ例外で終わる。返信は送らない。1 件も登録しない                                                                               |
| AC-11 | `confirmStartedAt` が現在時刻の 10 分前ちょうど、または それより前のセッションで `beginConfirm`                                                    | `claimed` を返し、`confirmStartedAt` が現在のサーバー時刻に書き換わる                                                                                                         |
| AC-12 | `confirmStartedAt` が現在時刻の 9 分 59 秒前のセッションで `beginConfirm`                                                                          | `busy` を返し、セッションは変わらない                                                                                                                                         |
| AC-13 | 発行者でない利用者が、処理中（印が有効）のセッションで「登録する」                                                                                 | 「❌ この操作はプロポーザルを発行した本人のみが実行できます。」を返す（`busy` の文面ではない）。セッションは変わらない                                                        |
| AC-14 | セッションが無い / 確認待ちの提案が 0 件のセッションで「登録する」                                                                                 | それぞれ今の文面（設計 3 の `none` / `empty`）を返し、`confirmStartedAt` を書かない                                                                                           |
| AC-15 | 印が有効なセッションで「キャンセル」                                                                                                               | 今どおりセッションを削除し、「キャンセルしたよ！…」を返す。その後の `endConfirm` はドキュメントを作らない                                                                     |
| AC-16 | 全件成功し、セッションの削除が失敗                                                                                                                 | 返信は IN-020-3 のまま（「⚠️ セッションを消せなかったよ。…」）。`endConfirm` は呼ばない                                                                                       |
| AC-17 | `pendingProposals` が [A, B]、`confirmStartedAt` あり、`updatedAt` が 20 分前のセッションに、置き換えの関数を残り [B] で呼ぶ（Firestore Emulator） | `pendingProposals` は [B]、`confirmStartedAt` の項目は無い、`updatedAt` は呼ぶ前の時刻以降。`teamId`・`initiatorDiscordUserId` は呼ぶ前と同じ                                 |

検証方法: AC-1・AC-11・AC-12・AC-14 の `confirmStartedAt`・AC-15 の後半・AC-17 は `tests/emulator/`（Firestore Emulator で `sessionManager.ts` を実行し、ドキュメントを読んで比べる）。それ以外は `tests/unit/discord/handleButtonClick.test.ts`（`sessionManager` をモックし、`beginConfirm` の戻り値を与えて、呼ばれた関数・呼ばれた順・`sendFollowUp` の本文を比べる）。

## 影響ファイル（想定）

- `src/app/api/discord/interactions/sessionManager.ts`
- `src/app/api/discord/interactions/handlers/handleButtonClick.ts`
- `src/types/entities.ts`（`DiscordSession`）
- `tests/unit/discord/handleButtonClick.test.ts`
- `tests/emulator/discordSessionConfirm.test.ts`（新規）

## 制約・注意

- 権限: 変更なし（「登録する」は発行者本人だけ。IN-019）。発行者の判定は印の判定より先に行う
- 外部サービス: 返信はフォローアップ（`sendFollowUp`）1 通。今と同じ
- セッションの 30 分の期限（IN-016）: 印の記録・印だけを外す書き込みは `updatedAt` を変えない。`risukerugg-partial-failure.md` の「先頭の提案が失敗したときは数え直さない」を保つ
- 10 分の判定は、`isSessionExpired` と同じく、処理するサーバーの現在時刻と保存済みのサーバー時刻の差で行う
- 10 分は、「登録する」を処理する関数の実行時間の上限より長くなければならない（短いと、処理中に印が無効になり、二重に登録されうる）。`route.ts` に `maxDuration` を指定する・ホスティングの上限を上げるときは、`sessionManager.ts` の 10 分の定数と IN-020-4・`flows.md`・`model.md` の「10 分」を、上限より長い値に直す。実装では、定数のコメントにこの関係を書く
- 処理が途中で終わり、一部の提案が登録済みのまま印が残った場合、10 分後の「登録する」は登録済みの提案も登録する（処理が落ちたときに確認待ちの提案が全件残るのは今と同じ）。`busy` の返信で、Web で確かめて「キャンセル」する手順を案内する

## 根拠・仮定

- 根拠: Issue #488 の「想定される対応」（確定の開始時にトランザクションで取り出す・処理中の印を付ける。IN-020 に同時押しの扱いを足す）
- 現行の挙動の根拠
  - 押下ごとに `handleButtonClick` を `waitUntil` で起動し、前の処理を待たない: `src/app/api/discord/interactions/route.ts:263-283`
  - 読み込みから削除・更新までロックが無い: `handleButtonClick.ts:38`（`getSession`）、`:146-184`（順に登録）、`:173`（`upsertSession`）、`:188`（`deleteSession`）。`sessionManager.ts:18-38,41-57,76-79` はどれもトランザクションを使わない
  - 判定の順と文面: `handleButtonClick.ts:40-60,81-88`
  - 登録を始める前の例外は捕まえていない: `handleButtonClick.ts:117,133,138`
- 比較した案（軸: 既存との関係）
  - A 処理中の印を付ける（採用）: IN-020-1（拒否のときセッションを残す）・IN-020-3（残りの提案を残す、更新失敗時の案内）をそのまま保てる。2 回目の押下に「処理中」と返せる。欠点は、処理が落ちると印が残ること。10 分で無効にし、「キャンセル」で即座に消せるようにした
  - B 開始時に確認待ちの提案をセッションから取り出す（読みと同時に消す）: 印の期限が要らず、処理が落ちても二重に登録しない。欠点は、拒否・部分失敗のたびに提案を書き戻す必要があり、書き戻しの失敗や処理の中断で残りの提案が失われること、IN-020-3 の更新失敗時の案内（重複の警告）を書き換える必要があること、2 回目の押下に「登録する内容が見つかりません」と返り処理中と区別できないこと
- 置いた仮定
  - 10 分は、`route.ts` の実行時間の上限（`maxDuration` の指定なし。ホスティングの既定の上限は 5 分と想定）より長い値として置いた。上限より短いと、処理中の印が先に無効になり二重に登録されうる。値はユーザー確認が必要
  - 印だけを外す書き込みの失敗を返信に出す（設計 6）のは、失敗を利用者に見える形にする方針に合わせた
  - 処理中の「修正する」「キャンセル」「/risukerugg」は今の挙動のまま（対象範囲の「含まない」）。これらで進行中の登録を止めたい・拒否したい場合は別の変更になる
  - 処理中にセッションが置き換わった後の書き込み（対象範囲の「含まない」の既知の制限）は、今のコードにもある（`handleButtonClick.ts:173` の `upsertSession`、`:188` の `deleteSession` は、読んだ後にセッションが置き換わったかを見ない）。印の持ち主だけを比べる案は、比べる値を処理側が持つ必要があり（サーバー時刻のままでは比べられない）、削除・置き換えの上書きも残るため採らなかった。起票先: Issue #728

## 用語追加候補

なし（「処理中の印」は `confirmStartedAt` の説明として `integration/model.md` に書いた。共通用語には足さない）
