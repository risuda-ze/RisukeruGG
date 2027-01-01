# Discord の接続解除の後に届いた保存をエラーにする

## 目的

ほかのメンバーが Discord の登録を解除した後も、開いたままの設定画面は「接続済み」のまま残る。そこで保存すると、消したはずの設定が作り直され、メンバーには保存できたように見える。保存をエラーにし、接続が無いことをメンバーに伝える。

## 対象範囲

- 含む:
  - 6 トグルの保存（`updateDiscordSettings`）
  - 通知チャンネルの変更（`POST /api/discord/update-channel`）
  - スレッドとダイジェストの設定の保存（`POST /api/discord/update-brief-settings`）
  - 6 トグルの保存が、接続の解除のために失敗したときの toast の文言
- 含まない:
  - 接続解除の処理（`disconnect-guild`）と、Bot 招待後の通知チャンネルの保存（`save-guild-config`）の動き
  - ほかのメンバーの解除・変更を、開いたままの画面へ反映すること（IN-001-2 のまま）
  - すでに作り直された設定の削除
  - 1 回の保存の処理中に、解除と別のサーバーへの再接続の両方が終わったとき、前のサーバーで確かめたチャンネルが保存されること（今と同じ）

## 仕様書変更箇所

- 参照: `docs/仕様・計画/integration/` の IN-001-2・IN-003-6・IN-009-1・IN-010・IN-011・IN-023、`docs/仕様・計画/ui/requirements.md` の UI-044
- 仕様変更の有無: あり。この PR で次を更新した
  - `integration/requirements.md`: IN-011-1 を足した。IN-001-2・IN-003-6 から参照した
  - `integration/flows.md`: 「通知チャンネル変更フロー」の 4、「通知タイミングの切り替えフロー」の 3、「接続解除フロー」の 3
  - `integration/model.md`「DiscordTeamConfig」: ドキュメントを新しく作る処理

## 設計

- データモデル: 変更なし。移行なし
- アクセス制御: 変更なし。メンバーであることの確認は、今と同じくサーバー側で先に行う
- インデックス: 変更なし
- 処理の流れ:
  - 3 つの保存の書き込みを、`set(値, { merge: true })` から `update(値)` に替える。書く値は変えない（`FieldValue.delete()` もそのまま）
  - `update` は、ドキュメントが無いと gRPC のコード 5（NOT_FOUND）で失敗し、何も作らない。このコードのときだけ、次のエラーにする。ほかの例外はそのまま投げる
    - `updateDiscordSettings`: `HttpsError('failed-precondition', 'Discord Bot が接続されていません')`
    - 2 つの API: 今の接続の確認と同じ、400 と `{ error: 'Discord Bot が接続されていません' }`
  - 2 つの API の、`guildId` を確かめる今の処理は残す（Discord への問い合わせに `guildId` を使うため）
  - `update-channel` は、書き込みに失敗したらギルドコマンドを登録せずに返す
  - 画面（`persistNotify`）: 失敗したらトグルの表示を戻す（今と同じ）。エラーの `code` が `functions/failed-precondition` のときだけ、`firebaseFunctionsErrorMessage(err)` の文言を toast に出す。ほかの失敗は今の文言のまま
  - 通知チャンネルの変更と、スレッドとダイジェストの設定の画面は変更なし（API の `error` をそのまま表示している）
- 再利用: `src/lib/firebase/errors.ts` の `firebaseFunctionsErrorMessage`。コードの判定は `functions/src/discord/claimOnce.ts` と同じ書き方にし、各ファイルに直接書く。新規の関数は作らない
- 互換性:
  - `config` があるチームの保存の結果は変わらない
  - 移行なし。すでに作り直された設定は残る。`guildId` が無いので画面は未接続で、Bot を接続すると、今と同じく残っていたトグルの値を引き継ぐ
  - デプロイの順番は問わない。どの段でもデータは失われない
    - フロントだけ新しい: 2 つの API は新しい動き。6 トグルは今と同じで、解除の後の保存が設定を作り直す
    - Functions だけ新しい: 6 トグルの保存は新しい動きだが、toast は今の文言になる。2 つの API は今と同じ

## 受入条件

「設定」は `teams/{teamId}/discord/config`。断りが無ければ、操作するのはメンバーで、設定は `guildId`・`channelId` を持つ。「エラー文言」は「Discord Bot が接続されていません」。

| ID    | 入力・操作                                                                                                                                     | 期待結果                                                                                                                                                                                                                                                 |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-1  | 設定が無いチームで `updateDiscordSettings` を呼ぶ                                                                                              | `failed-precondition` とエラー文言で失敗する。設定のドキュメントは無いまま                                                                                                                                                                               |
| AC-2  | 設定が無いチームと、`guildId` の無い設定があるチームで、`update-channel` と `update-brief-settings` をそれぞれ呼ぶ                             | いずれも 400 とエラー文言。設定が無いチームでは無いまま、あるチームでは内容が変わらない                                                                                                                                                                  |
| AC-3  | `update-channel` がチャンネル一覧を問い合わせている間に、設定を削除する                                                                        | 400 とエラー文言。設定のドキュメントは無いまま。ギルドコマンドの登録は 0 回                                                                                                                                                                              |
| AC-4  | `update-brief-settings` がチャンネル一覧を問い合わせている間に、設定を削除する                                                                 | 400 とエラー文言。設定のドキュメントは無いまま                                                                                                                                                                                                           |
| AC-5  | `disconnect-guild` が Discord と通信している間に `updateDiscordSettings` を呼ぶ                                                                | 保存は成功する。解除が終わると設定のドキュメントは無い                                                                                                                                                                                                   |
| AC-6  | 設定があるチームで `updateDiscordSettings` を呼ぶ                                                                                              | 成功し、6 トグルだけが変わる。`guildId`・`channelId` とほかの項目は変わらない                                                                                                                                                                            |
| AC-7  | `guildId` が無く、`notifyOnTaskCreate` だけがある設定で `updateDiscordSettings` を呼ぶ                                                         | 成功し、6 トグルが保存される。`guildId` は無いまま                                                                                                                                                                                                       |
| AC-8  | `briefChannelId`・`digestChannelId` と名前がある設定で、両方を `null` にして `update-brief-settings` を呼ぶ                                    | 成功し、`briefChannelId`・`briefChannelName`・`digestChannelId`・`digestChannelName` が消える。`guildId` は残る                                                                                                                                          |
| AC-9  | 設定が無いチームで、Bot 招待後の通知チャンネルを保存する（`save-guild-config`）                                                                | 成功し、`guildId`・`channelId`・`channelName` を持つ設定ができる                                                                                                                                                                                         |
| AC-10 | 接続済みの画面でトグルを切り替え、保存が `failed-precondition` とエラー文言で失敗する                                                          | トグルの表示が元に戻り、toast にエラー文言が出る。「接続済み」の表示は残り、設定を読み直さない                                                                                                                                                           |
| AC-11 | 接続済みの画面でトグルを切り替え、保存が通信の切断・`internal`・`permission-denied` でそれぞれ失敗する                                         | トグルの表示が元に戻り、toast に「保存に失敗しました。もう一度お試しください。」が出る                                                                                                                                                                   |
| AC-12 | 接続済みの画面で通知チャンネルの変更を保存し、API が 400 とエラー文言を返す                                                                    | 画面にエラー文言が出る。通知チャンネル名は変わらない                                                                                                                                                                                                     |
| AC-13 | 接続済みの画面でスレッドとダイジェストの設定を保存し、API が 400 とエラー文言を返す                                                            | 画面にエラー文言が出る。「保存しました」は出ない                                                                                                                                                                                                         |
| AC-14 | 設定が無いチームで、スタッフが 3 つの保存をそれぞれ呼ぶ                                                                                        | `updateDiscordSettings` は `permission-denied`、2 つの API は 403。設定のドキュメントは無いまま                                                                                                                                                          |
| AC-15 | 設定があるチームで、一覧にある別のチャンネルを指定して `update-channel` を呼ぶ                                                                 | 200。`channelId`・`channelName` が指定したチャンネルに変わり、`guildId` とほかの項目は変わらない。ギルドコマンドの登録は 1 回                                                                                                                            |
| AC-16 | 設定があるチームで、スレッドとダイジェストに一覧にあるチャンネルをそれぞれ指定して `update-brief-settings` を呼ぶ                              | 200。`briefChannelId`・`briefChannelName`・`digestChannelId`・`digestChannelName` が指定したチャンネルになり、`briefThreadsEnabled`・`digestEnabled`・`digestTime`・`taskReminderDays` が送った値になる。`guildId`・`channelId` とほかの項目は変わらない |
| AC-17 | 設定があるチームで 3 つの保存をそれぞれ呼び、書き込みを、コード 14（UNAVAILABLE）の例外と、コードの無い例外で失敗させる                        | いずれも、その例外のまま失敗する。`updateDiscordSettings` は `failed-precondition` にならず、2 つの API は 400 とエラー文言を返さない。`update-channel` のギルドコマンドの登録は 0 回                                                                    |
| AC-18 | `update-channel` と、チャンネルを指定した `update-brief-settings` がチャンネル一覧を問い合わせている間に、設定を削除し、問い合わせも失敗させる | いずれも 502 と、今の一覧の取得の失敗の文言。設定のドキュメントは無いまま。ギルドコマンドの登録は 0 回                                                                                                                                                   |

AC-1〜AC-9・AC-15・AC-16 は Firestore Emulator で確かめる（代替の Firestore では、`update` の失敗のコードと、実際に保存される内容を確かめられないため）。AC-17・AC-18 は、代替の Firestore を使うユニットテストで確かめる（AC-17 の失敗は、代替が例外を投げて起こす。AC-18 は書き込みに進まない）。

## 影響ファイル（想定）

- `functions/src/teams/updateDiscordSettings.ts`（書き込みと、merge の理由のコメント）
- `src/app/api/discord/update-channel/route.ts`、`src/app/api/discord/update-brief-settings/route.ts`
- `src/components/team/DiscordSettingsSection.tsx`
- `tests/emulator/`: AC-1〜AC-9・AC-15・AC-16 のテストを足す
- `tests/unit/discord/updateChannel.test.ts`・`updateBriefSettings.test.ts`: 代替の Firestore に `update` を足し、書き込みの確認を `update` に替える。AC-14（2 つの API。設定が無いチームのスタッフ）・AC-17・AC-18 を足す
- `tests/unit/teams/discordWebhookRemoval.test.ts`: 代替の Firestore に `update` を足す。AC-7 の前半は、設定が無い状態から保存できる前提なので、設定を置いてから保存する。変更仕様の AC-14（`updateDiscordSettings`。設定が無いチームのスタッフ）と AC-17 を足す
- `tests/unit/teams/discordNotifyToggleRollback.test.tsx`、`tests/e2e/settings/discord-notify-toggle.spec.ts`: AC-10 を足す。AC-11 の `internal`・`permission-denied` は前者に足す（通信の切断は、後者の今の AC-8 が確かめている）
- `tests/unit/teams/discordSettingsReload.test.tsx`: AC-13 を足す。AC-12 は、このファイルの今の AC-11 が確かめているので足さない

## 制約・注意

- 権限: 3 つの保存はメンバーだけ
- Discord への問い合わせに失敗したとき（502）の動きは変えない。解除の処理は Bot を退出させた後に設定を消すので、この間に問い合わせた通知チャンネルの変更と、チャンネルを指定したスレッドとダイジェストの設定の保存は、解除が原因でも接続のエラーではなく、この失敗になりうる

## 根拠・仮定

- ユーザーの決定: 解除の後に届いた保存はエラーにし、設定を作り直さない
- 現行の動き（コードと、Firestore Emulator での実測）:
  - 6 トグル: 設定の有無を見ずに merge で書く（`updateDiscordSettings.ts:42`）。設定が無いと、6 トグルだけの設定ができて成功を返す
  - 2 つの API: 接続を確かめた後に Discord へ問い合わせ、merge で書く（`update-channel/route.ts:43`・`:69`、`update-brief-settings/route.ts:54`・`:78`）。解除の後に呼べば 400 だが、問い合わせの間に解除されると、`guildId` の無い設定ができて 200 を返す。`update-channel` はギルドコマンドも登録する。6 トグルと同じ問題なので対象に含める
  - 接続解除: 設定を読み、Discord と通信してから削除する（`disconnect-guild/route.ts:40`・`:60`）。通信の間に届いた保存は成功し、最後の削除で消える
- 条件は「設定のドキュメントがある」にする
  - 接続解除はドキュメントごと消すので、これで解除の後の保存を止められる
  - 「`guildId` がある」は採らない。書き込みと同時に確かめるにはトランザクションが要る。`guildId` の無い設定（以前の Webhook だけのチーム、すでに作り直された設定）では画面に保存の操作が出ず、古い画面から届いても、今ある設定のトグルが変わるだけで、新しい設定はできない
- 書き方は `update` にする。値が同じなら `set` の merge と結果が同じで（`FieldValue.delete()`、空の配列を含む）、無いドキュメントではコード 5 で失敗することを Emulator で確かめた
  - 書き込みの直前に読み直す案は採らない。読み取りと書き込みの間の解除を防げない
- 6 トグルの文言は、解除のときだけ「Discord Bot が接続されていません」にする
  - 理由: 同じ画面のほかの 2 つの保存が、同じ原因でこの文言を出している
  - 今の文言のままにする案は採らない。何度試しても失敗するのに、もう一度試すよう案内する
  - ページの開き直しを案内する新しい文言は採らない。同じ文言を返すほかの API と画面もそろえて変えることになる
  - エラーのときに未接続の表示へ切り替える案は採らない。IN-001-2 は、ほかのメンバーの解除を画面を開き直すまで反映しないと決めている
- すべての失敗に `firebaseFunctionsErrorMessage` を使う案は採らない。解除と関係ない失敗の文言まで変わる
- 仮定: ほかのメンバーが解除して接続し直した後に、古い画面から届いた保存は、IN-001-2 の「画面の値で上書きすることがある」のままにする

## 用語追加候補

なし
