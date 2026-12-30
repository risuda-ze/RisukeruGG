# コラボの公開回答の入力を保存前に検証する

## 目的

コラボの公開回答で受け付ける入力の条件を定め、条件に合う回答だけを保存する。打診側のメンバーは決まった形の回答を見られ、回答者は受け付けられなかった理由をフォームで確かめて直せる。

## 対象範囲

- 含む:
  - Cloud Function `respondToCollab` の入力の検証と、回答者のキーの作り方
  - 公開回答フォームの、768px 未満での送信の失敗の表示
- 含まない:
  - 認証の追加（CO-003 のまま）
  - セッションの状態・期限の確認と、そのエラー（`not-found` / `failed-precondition`）
  - 保存済みのデータの変更
  - 候補日程が入れ替わったことの検出（CO-034）
  - コラボ詳細画面の表示

## 仕様書変更箇所

- 参照: `docs/仕様・計画/collab/requirements.md` の CO-003・CO-011・CO-013・CO-027
- 仕様変更の有無: あり。この PR で次を更新する
  - `docs/仕様・計画/collab/requirements.md`: CO-033（受け付ける条件）・CO-034（拒否）・CO-035（失敗の表示）を追加。CO-029 に、キーから回答者名を決める方法（今の動き）を追記
  - `docs/仕様・計画/collab/model.md`「制約」: 回答者のキーの作り方を追加
  - `docs/仕様・計画/collab/flows.md`「公開回答フロー」: 検証の段を追加

## 設計

- データモデル: フィールドと型は変更なし。移行なし。回答者のキーは model.md「制約」のとおりに作り、`participantResponses` のキーと `comments` の `authorId` に同じ値を使う
- アクセス制御: `firestore.rules` は変更なし。条件は Functions で強制する
- インデックス: 変更なし
- 処理の流れ: `respondToCollab` は次の順に行う。1〜3 で止まったときは書き込みも Discord 通知もしない
  1. `request.data` を zod で検証する（CO-033 のうち、番号の範囲以外）。合わなければ `invalid-argument`
  2. セッションを読み、今と同じ順・同じ文言で、存在・状態・期限を確認する
  3. `dates` のキーがすべて `proposedDates` の件数より小さいことを確認する。合わなければ `invalid-argument`
  4. 保存する。回答者のキーの書き込みは `update(new FieldPath('participantResponses', <回答者のキー>), dates, ...)` の形にし、他のフィールドも同じ 1 回の `update` で書く。文字列のフィールドパスは、`*` や `~` を含む名前を受け付けないため使わない
  5. Discord 通知を送る。失敗しても回答は成功とする（今と同じ）
- 拒否の文言: 複数に当たるときは、当たったもののどれか 1 つを返す

  | 合わない条件                                    | 文言                                                         |
  | ----------------------------------------------- | ------------------------------------------------------------ |
  | `respondentName` が 51 文字以上                 | お名前は50文字以内で入力してください                         |
  | `alternativeDates` の要素が CO-033 の日時でない | 別の日程の日時が正しくありません                             |
  | 上の 2 つ以外の、手順 1 の条件                  | 入力内容が正しくありません                                   |
  | `dates` の番号が範囲外（手順 3）                | 候補日程が変更されました。ページを開き直して回答してください |

- zod の書き方:
  - 文字数は `refine` で `value.length` を比べる。zod の `max()` はコードポイントで数えるため、絵文字を含む値でフォームの `maxLength` と結果が変わる
  - 日時は `z.iso.datetime({ precision: 3 })` に、年が `0000` でない条件を足す
  - オブジェクトは `z.strictObject` にする
- フォーム: `CollabResponseForm.tsx` の `step3Mobile` に、`step1Pc` と同じ書式で `error` を表示する。文言はサーバーが返したものをそのまま出す（今と同じ）。50 文字を超える名前はメンバーのボタンから入ることがあるが、クライアント側の検証は足さず、表示された理由を見て入力欄で縮めて送り直す
- 再利用: `zod`（`functions/src/videoRequests/` と同じ使い方）、`updatedFields`、`notifyDiscord`。スキーマは `respondToCollab.ts` に置き、新しいファイルは作らない
- 互換性:
  - フォームが送る項目と形は変わらない。Functions とフォームはどちらを先に公開してもよい
  - 保存済みの回答者のキーは変わらず、同じ名前での答え直しは既存の回答を上書きする（CO-027）
  - 51 文字以上の名前のメンバーがボタンで名前を入れて送信すると、今は保存するが、変更後は拒否する（AC-19）
  - 51 文字以上の名前で回答済みの人が 50 文字以内に縮めて答え直すと、別の回答者の行になる

## 受入条件

AC-1〜AC-17 はユニットテストで `respondToCollab.run` を呼び、`update` に渡った引数、`notifyDiscord` とセッションの読み取りの呼び出し回数、エラーの `code` と `message` で確かめる。「拒否」は、`code` が `invalid-argument`、`update` と `notifyDiscord` の呼び出しが 0 回であることを指す。特に書かない項目は、名前「ゲスト」、`dates` は `{ '0': 'ok' }`、`alternativeDates` は `[]`、`note` は null、セッションは `open`・期限内・候補日程 3 件とする。

| ID    | 入力・操作                                                                                                                                         | 期待結果                                                                                                                                                                                                                                                                                                                                                                  |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-1  | `dates` が `{ '0': 'ok', '1': 'ng', '2': 'pending' }`、代替日程 1 件、コメント「よろしく」                                                         | `update` が 1 回。`responses` は `dates` が `{ '0': 'ok', '1': 'ng' }`、`alternativeDates` が代替日程の Timestamp 1 件、`note` が「よろしく」、`respondedAt` がサーバー時刻。`participantResponses` の「ゲスト」は送った `dates` と同じ。`proposedDates` に代替日程、`comments` に `authorId`・`authorName` が「ゲスト」、`text` が「よろしく」の 1 件を追記。通知は 1 回 |
| AC-2  | `dates` が `{}`、代替日程 0 件、`note` が null                                                                                                     | `update` が 1 回。`responses.dates` と `participantResponses` の「ゲスト」は `{}`、`responses.note` は null。`proposedDates` と `comments` は書かない                                                                                                                                                                                                                     |
| AC-3  | 名前が「あ」50 文字 / 「あ」51 文字                                                                                                                | 50 文字は保存する。51 文字は拒否し「お名前は50文字以内で入力してください」                                                                                                                                                                                                                                                                                                |
| AC-4  | 名前が「😀」25 個 / 26 個                                                                                                                          | 25 個（50 文字と数える）は保存する。26 個（52 文字）は拒否し、文言は AC-3 と同じ                                                                                                                                                                                                                                                                                          |
| AC-5  | コメントが「あ」200 文字 / 201 文字 / 「😀」101 個                                                                                                 | 200 文字は保存する。201 文字と 101 個（202 文字）は拒否し「入力内容が正しくありません」                                                                                                                                                                                                                                                                                   |
| AC-6  | 名前が `''` / `' ゲスト'` / 数値 / 無し、コメントが `''` / `'よろしく '` / 無し（1 つずつ）                                                        | すべて拒否し「入力内容が正しくありません」                                                                                                                                                                                                                                                                                                                                |
| AC-7  | 代替日程が 1 件 / 2 件 / 無し                                                                                                                      | 1 件は保存する。2 件と無しは拒否し「入力内容が正しくありません」                                                                                                                                                                                                                                                                                                          |
| AC-8  | 代替日程が `'abc'` / `2026-02-30T00:00:00.000Z` / `2026-12-01T10:00:00Z` / `2026-12-01T10:00:00.000+09:00`                                         | すべて拒否し「別の日程の日時が正しくありません」                                                                                                                                                                                                                                                                                                                          |
| AC-9  | 代替日程が `0001-01-01T00:00:00.000Z` / `9999-12-31T23:59:59.999Z` / `0000-12-31T23:59:59.999Z` / `+010000-01-01T00:00:00.000Z`                    | 前の 2 つは保存する。後の 2 つは拒否し、文言は AC-8 と同じ                                                                                                                                                                                                                                                                                                                |
| AC-10 | `dates` のキーが `'2'` / `'3'`（候補日程は 3 件）                                                                                                  | `'2'` は保存する。`'3'` は拒否し「候補日程が変更されました。ページを開き直して回答してください」                                                                                                                                                                                                                                                                          |
| AC-11 | `dates` が `{ '0': 'ok', '3': 'ng' }`（候補日程は 3 件）                                                                                           | 全体を拒否し、文言は AC-10 と同じ。`'0'` の回答も保存しない                                                                                                                                                                                                                                                                                                               |
| AC-12 | `dates` のキーが `'01'` / `'-1'` / `'1.5'` / `'abc'`、値が `'maybe'`、`dates` が null / 配列 / 無し（1 つずつ）                                    | すべて拒否し「入力内容が正しくありません」                                                                                                                                                                                                                                                                                                                                |
| AC-13 | 名前が `a.b#c$d[e]f/g` / `a*b~c`                                                                                                                   | 回答者のキーは `a_b_c_d_e_f_g` / `a*b~c`。`update` の最初の引数は `new FieldPath('participantResponses', <キー>)` と等しい                                                                                                                                                                                                                                                |
| AC-14 | 名前が `[[名前]]` / `....` / `constructor` / `___`、コメントあり                                                                                   | 回答者のキーは `__名前__.` / `____.` / `constructor.` / `___`。`comments` の `authorId` はキーと同じで、`authorName` は入力した名前のまま                                                                                                                                                                                                                                 |
| AC-15 | 同じ名前で 2 回回答する                                                                                                                            | 2 回とも同じ回答者のキーに、その回の `dates` 全体を書く                                                                                                                                                                                                                                                                                                                   |
| AC-16 | `teamId` と `sessionId` のそれぞれが `''` / `'a/b'` / `'.'` / `'..'` / `'__a__'` / 1,501 バイト / 数値、または CO-033 に無い項目がある（1 つずつ） | すべて拒否し「入力内容が正しくありません」。セッションは読まない                                                                                                                                                                                                                                                                                                          |
| AC-17 | 条件に合う回答を、無いセッション / `confirmed` のセッション / 期限切れのセッションに送る                                                           | `not-found`「セッションが見つかりません」/ `failed-precondition`「このセッションは受付終了しています」/ `failed-precondition`「このセッションは有効期限切れです」。`update` と通知は 0 回                                                                                                                                                                                 |
| AC-18 | 768px 未満で Step3 まで進んで送信し、`respondToCollab` が `invalid-argument` を返す                                                                | Step3 に返った文言が見え、名前・日程の回答・コメントが残る。回答完了の画面にならない                                                                                                                                                                                                                                                                                      |
| AC-19 | 51 文字の名前のメンバーのボタンを押して送信し、拒否された後、入力欄で 50 文字に縮めて送信する                                                      | 1 回目は「お名前は50文字以内で入力してください」が見える。2 回目は 50 文字の名前で `respondToCollab` を呼び、回答完了になる                                                                                                                                                                                                                                               |

## 影響ファイル（想定）

- `functions/src/collab/respondToCollab.ts`
- `src/components/collab/CollabResponseForm.tsx`（`step3Mobile` の表示だけ）
- `tests/unit/collab/respondToCollab.test.ts`（新規。AC-1〜AC-17）
- `tests/unit/collab/collabResponseForm.test.tsx`（新規。AC-19。`respondToCollab` をモックする）
- `tests/unit/collab/systemUpdatedBy.test.ts`（入力を CO-033 の形にし、セッションに `proposedDates` を足し、`update` の引数の形に合わせる）
- `tests/e2e/collabs/collab-response-error.spec.ts`（新規。AC-18）と `playwright.config.ts` の `emulator` の `testMatch`

## 制約・注意

- 回答者はログインしていない。最終更新者は `system` のまま（TE-018）
- E2E は `page.route('**/respondToCollab')` で応答を差し替え、データを書かない。シードの `collab006` は期限が過ぎているため、ブラウザの時計を `page.clock.setFixedTime` で期限前にして開く
- Emulator の再起動・seed の実行はしない

## 根拠・仮定

- 持ち主の指示による
- フォームが送る入力: `src/components/collab/CollabResponseForm.tsx` の `handleSubmit`（名前とコメントは `trim()`、コメントが空なら null、代替日程は `toISOString()` の 0〜1 件）、`toggleDate`（未選択のキーは送らない）、入力欄の `maxLength`（名前 50・コメント 200）
- 名前が 50 文字を超えうる: `functions/src/auth/onUserCreate.ts` の `displayName` はログイン元の名前を長さの制限なく保存する。個人設定の入力欄は 50 文字まで（`src/app/(protected)/settings/profile/page.tsx`）。フォームのメンバーのボタンは `p.name` をそのまま入れる
- 失敗の表示: `error` を出すのは `step1Mobile` と `step1Pc` だけで、768px 未満の Step3 には出ない
- 回答者のキー: `functions/src/collab/respondToCollab.ts` の置き換えを引き継ぐ。末尾に `.` を付ける名前は Firestore か SDK が保存先として受け付けないため、保存済みのキーには無い
  - `__` で始まり `__` で終わる名前: `@google-cloud/firestore` 7.11.6 の `document.proto`（予約された名前）
  - `Object.prototype` が持つ名前: 同 `document.js` の `DocumentSnapshot.fromUpdateMap`（`FieldPath` で渡しても例外になる）
- 日時の範囲: 同 `timestamp.js` の `MIN_SECONDS`・`MAX_SECONDS`
- zod の文字数の数え方: zod 4.6.7 の `v4/core/checks.js` の `$ZodCheckMaxLength`
- 番号の並び: 代替日程は `arrayUnion` で、メンバーの追加は末尾に足す（`src/components/collab/CollabDetailModal.tsx` の `handleAddDate`）。このため、増えただけなら番号はずれない
- 比較した案（候補日程の入れ替わり）: フォームが見ていた候補日程も送って照合する案は、送る項目が増える。番号だけを確認する案を採る
- キーから回答者名を決める方法: `src/lib/collab/responseRows.ts` の `respondentNameResolver`。末尾に `.` を付けたキーは、参加者の名前を置き換えたものと一致しない
- 仮定: 末尾に `.` を付けたキーは、CO-029 のとおり、参加者の名前に戻らずキーのまま表示されてよい（例: `constructor.`）
- 仮定: 51 文字以上の名前のメンバーのボタンからの送信は、拒否に変わってよい。表示された理由を見て、入力欄で縮めて送り直せるため
- 仮定: 51 文字以上の名前での答え直しが別の行になることは、該当する人が少ないため許容する

## 用語追加候補

なし
