# 即時保存の失敗時に表示を戻す 変更仕様

**作成日**: 2026-12-25
**状態**: 仕様確定。実装は未着手
**Issue**: #591
**正本**: `docs/仕様・計画/ui/requirements.md` UI-044、`docs/仕様・計画/integration/requirements.md` IN-003-5、`docs/仕様・計画/integration/flows.md`「通知タイミングの切り替えフロー（接続済み）」

## 変更名

即時保存の失敗時に表示を戻す

## 目的

Discord 連携の設定画面で、通知タイミングのトグルの保存に失敗しても、スイッチが切り替えた状態のまま残る。メンバーが保存されたと誤解しないよう、失敗時は表示を保存済みの値に戻す。あわせて、即時保存の失敗時の扱いを UI の正本に決める。

## 対象範囲

- 含む:
  - UI の正本への決まりの追加（UI-044）と、共通用語「即時保存」の追加
  - `/integrations/discord` の Bot 接続済み表示の「通知タイミング」6 トグル（`src/components/team/DiscordSettingsSection.tsx` の `persistNotify` と、その呼び出し元 6 か所すべて）
- 含まない（即時保存の他の箇所。洗い出しの結果は「根拠・仮定」）:
  - テーマの選択（`ThemeToggle`）: UI-036 で、失敗しても表示を戻さないと決めている。UI-044 の例外とし、変えない
  - タスク詳細の状態・カテゴリ・担当者・親タスクのドロップダウン（`TaskItemDrawer`）: 表示値を画面の state に持たず、タスクの購読から描く。失敗時は表示が保存済みの値のままで、エラーも出す。UI-044 を満たしているため変えない
  - ステータスの並び替え（`/settings/categories` の「上へ移動」「下へ移動」）: 表示は購読から描くため食い違いは残らないが、失敗時にエラーを表示しない。Issue の現象（表示と保存済みの値の食い違い）と別の不具合で、失敗を画面操作で再現する手段が無く検証の作りが別になるため、別 Issue とする
- 含まない（即時保存に当たらないもの）:
  - Bot 未接続のときの Webhook URL フォームの 6 トグル（「保存する」で保存する。変えない）
  - 文字の入力欄（タスク詳細のタイトル・説明）、保存ボタンのあるフォーム、対応不可時間の塗り。入力した内容の扱いは各カテゴリの正本（UN-071、CO-032、TA-008-1、schedule の楽観的ロック）のまま
  - `DiscordBriefSettings`（「タスクのスレッドとダイジェスト」。「保存する」で保存する）
  - localStorage だけに保存する表示（サイドバーの折りたたみ、ヒントバー、規約改定の告知）
  - `updateDiscordSettings`（Functions）の変更
  - コメントを縮めるときの手順（同じ PR に入る別件。仕様変更なし）

## 仕様書変更箇所

- 仕様変更の有無: あり
- `docs/仕様・計画/ui/requirements.md`: 「保存に失敗したときの表示」の節と UI-044 を追加
- `docs/仕様・計画/ui/README.md`: 対象範囲に「保存に失敗したときの表示（即時保存の失敗）」を追加
- `docs/仕様・計画/integration/requirements.md`: IN-003-5 を追加
- `docs/仕様・計画/integration/flows.md`: 「通知タイミングの切り替えフロー（接続済み）」を追加
- `docs/共通用語/共通用語.md`: 「即時保存」を追加
- 参照のみ（変更なし）: `ui/requirements.md` UI-036、`ui/flows.md`「テーマ切り替えフロー」手順 5、`unavailability/requirements.md` UN-071、`unavailability/flows.md`、`schedule/flows.md`（楽観的ロック）、`collab/requirements.md` CO-032

## 設計

- データモデル: 変更なし
- アクセス制御: 変更なし（`updateDiscordSettings` がメンバーであることを検証する。IN-001）
- インデックス: 変更なし
- 処理の流れ: 接続済み表示のトグル 1 つを切り替えたとき
  1. 保存中なら何もしない（手順 3 で 6 トグルを操作できなくしているため、通常は起きない）
  2. 切り替えたトグルの state を新しい値にする（スイッチの表示が先に切り替わる）
  3. 保存中の state（新規。真偽値 1 つ）を真にし、接続済み表示の 6 つの `Switch` に `disabled` を渡す
  4. `updateDiscordSettings` を 1 回呼ぶ。引数は今と同じ（`teamId`、`webhookUrl: config?.webhookUrl ?? ''`、切り替えた 1 つを新しい値にした 6 トグルの値）
  5. 成功: 表示はそのまま。toast は出さない（今と同じ）
  6. 失敗（呼び出しが reject）: 切り替えたトグルの state を手順 2 の前の値に戻し、`toast.error('保存に失敗しました。もう一度お試しください。')` を出す（文言は今と同じ）。他の 5 トグルの state は変えない
  7. 成功・失敗のどちらでも、保存中の state を偽に戻す
  - 保存中に 6 トグルすべてを止める理由: 1 回の保存が 6 トグルの値をまとめて書くため、並行した 2 回の保存の片方だけが失敗すると、戻した表示と保存済みの値が食い違う
  - 失敗時に設定を読み直さない（`fetchConfig` を呼ばない）。直前の値は手順 2 の前の state にある
- 再利用: `Switch` の `disabled`（`src/components/ui/Switch.tsx`）、`updateDiscordSettings`（`src/lib/repositories/teams.ts`）、sonner の `toast`（UI-025）。6 トグルの state（`useState` 6 つ。Webhook フォームと共有）の持ち方は変えない。同ファイルの `ToggleRow` に `disabled` を足す。新規の共通部品・hook は作らない（即時保存で表示値を state に持つ箇所が 1 つだけのため）
- 互換性: `updateDiscordSettings` に送る引数と保存される値は変わらない。変わるのは、保存中に 6 トグルが操作できなくなることと、失敗時に表示が戻ること。Webhook フォーム・通知の配送・他画面への影響なし。段階リリース不要

## 受入条件

AC-1〜AC-7 はユニットテスト（`updateDiscordSettings`・設定の取得・`toast` をモックし、`DiscordSettingsSection` を描画する）で確かめる。スイッチは `role="switch"` の要素、オン・オフは `aria-checked`、操作できない状態は `data-disabled` 属性で見る。接続済みの前提は、設定の取得が `guildId`・`channelId` のある設定を返すこと。

| ID   | 入力・操作                                                                                                                    | 期待結果                                                                                                                                                                                     |
| ---- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-1 | 接続済み・6 トグルすべてオンで、保存が成功する状態にして「タスク作成時に通知」を切り替える                                    | そのスイッチの `aria-checked` が `false` になる。`updateDiscordSettings` が 1 回呼ばれ、引数は `notifyOnTaskCreate: false`、他の 5 トグルは `true`。`toast.error` は呼ばれない               |
| AC-2 | AC-1 と同じ前提で、保存が失敗する（reject する）状態にして「タスク作成時に通知」を切り替える                                  | 保存の失敗の後、そのスイッチの `aria-checked` が `true` に戻る。他の 5 つの `aria-checked` は `true` のまま。`toast.error` が「保存に失敗しました。もう一度お試しください。」で 1 回呼ばれる |
| AC-3 | AC-1 と同じ前提で、保存の応答を保留したまま「タスク作成時に通知」を切り替える                                                 | 応答の前に、そのスイッチの `aria-checked` が `false` になり、接続済み表示の 6 つのスイッチすべてに `data-disabled` が付く。応答を返すと 6 つすべてから `data-disabled` が外れる              |
| AC-4 | AC-2 の後、保存が成功する状態にして「タスク作成時に通知」をもう一度切り替える                                                 | そのスイッチの `aria-checked` が `false` になり、戻らない。2 回目の `updateDiscordSettings` の引数は `notifyOnTaskCreate: false`                                                             |
| AC-5 | AC-2 の後、保存が成功する状態にして「タスク変更時に通知」を切り替える                                                         | 2 回目の `updateDiscordSettings` の引数は `notifyOnTaskCreate: true`（戻した値）、`notifyOnTaskUpdate: false`                                                                                |
| AC-6 | 設定の `notifyBefore1h` が `false` の接続済みで、保存が失敗する状態にして「スケジュール開始1時間前に通知」を切り替える        | 応答の前に `aria-checked` が `true` になり、保存の失敗の後 `false` に戻る                                                                                                                    |
| AC-7 | 未接続（設定が無い）で「Webhook URL で通知する（旧方式）」のフォームの「タスク作成時に通知」を切り替える                      | そのスイッチの `aria-checked` が `false` になる。`updateDiscordSettings` は呼ばれない（0 回）                                                                                                |
| AC-8 | E2E（emulator プロジェクト）: 設定の取得を接続済みで返し、`updateDiscordSettings` への通信を中断して、トグルを 1 つ切り替える | そのスイッチの `aria-checked` が `true` に戻り、「保存に失敗しました。もう一度お試しください。」が画面に表示される                                                                           |

## 影響ファイル（想定）

- `src/components/team/DiscordSettingsSection.tsx`（`persistNotify`、接続済み表示の 6 つの `ToggleRow`、`ToggleRow` の `disabled`）
- `tests/unit/teams/` に新しいテスト（例 `discordNotifyToggleRollback.test.tsx`。描画の方式は `tests/unit/teams/discordBriefSettingsWording.test.tsx` と同じ）
- `tests/e2e/settings/` に新しい spec（例 `discord-notify-toggle.spec.ts`。接続済みの作り方は `tests/e2e/settings/discord-thread-settings.spec.ts` と同じく API を横取りする）と、`playwright.config.ts` の emulator プロジェクトの `testMatch`

## 制約・注意

- 権限: 設定セクションはメンバーだけに表示する（IN-001）。スタッフには出ないため、スタッフ向けの分岐は足さない
- 失敗の定義: `updateDiscordSettings` の呼び出しが reject したとき。応答を待っている間は失敗として扱わず、表示は切り替えたまま・操作できないままにする
- 失敗を握りつぶさない: reject を受けたら必ず toast を出す。表示だけを黙って戻さない
- E2E はシードのデータを書き換えない（保存の通信は中断するだけにする）
- プラン制限・JST・Discord API: 該当なし（保存先は Firestore で、Discord へは送らない）

## 根拠・仮定

- 根拠（Issue）: Issue #591「失敗時に直前の値へ state を戻す、または保存成功後に state を更新する。どちらにするかは仕様で決める」
- 現行の挙動（コード）:
  - `src/components/team/DiscordSettingsSection.tsx:364-377` `persistNotify` は `updateDiscordSettings` を待たずに呼び、失敗時は toast だけを出す。state は戻さない
  - 同 `:612-701` 6 つの `ToggleRow` が、state の更新の直後に `persistNotify` を呼ぶ。`disabled` は渡していない
  - 同 `:340-361` Webhook フォームは「保存する」で保存する（即時保存ではない）
  - `functions/src/teams/updateDiscordSettings.ts:52-` 6 トグルの値を 1 回の `set`（merge）でまとめて書く
  - Base UI の `Switch` は `disabled` のとき `data-disabled` 属性を付ける（`node_modules/@base-ui/react/switch/root/SwitchRootDataAttributes.d.ts`）
- 比較した案（実現層はどちらもクライアントのみ）:
  - A（採用）: 先に表示を切り替え、失敗時に戻す。操作への反応が今と同じ速さで、失敗時だけ表示が変わる
  - B: 保存が成功してから表示を切り替える。食い違いは起きないが、Callable の応答（初回起動時は数秒かかりうる）までスイッチが動かず、押せたかどうかが分からない
  - A で並行する保存を許す案は採らない（「設計」の理由のとおり）
- 即時保存の箇所の洗い出し（`src/components` `src/app` `src/hooks` `src/stores` で、リポジトリの書き込み関数・Callable・`fetch` の POST・タスク操作（`port`）の呼び出し元を全件読んだ）:
  - 表示値を画面の state に持ち、保存を待たずに切り替える: `DiscordSettingsSection` の 6 トグル（今回の対象）、`ThemeToggle.tsx:40-49`（UI-036 の例外）
  - 表示値を購読から描く: `TaskItemDrawer.tsx:303,383,402,443`（`run` が失敗を表示。`:203-220`）、`settings/categories/page.tsx:198-216`（`handleMoveUp` / `handleMoveDown`。`try` が無く、失敗を表示しない）
  - 上記以外の書き込みは、保存ボタン・確認ダイアログ・送信ボタンを押してから保存を待つ形で、即時保存に当たらない
- 仮定:
  - ステータスの並び替えは、失敗時に Firestore SDK が保留中の書き込みを取り消し、表示が保存済みの並びに戻る（コードと SDK の仕様からの判断。失敗させて確かめてはいない）
- ユーザー確認が必要な点: なし（A・B の選択は Issue が仕様に委ねている。B にしたい場合は UI-044・IN-003-5 と AC-3 を変える）

## 用語追加候補

- 共通用語に追加した語: 「即時保存」
