# Discord の設定を Discord 連携の画面に集める

## 目的

動画依頼の Discord 設定がカテゴリ設定にあり、チームメンバーが Discord の設定を 2 画面で探している。`/integrations/discord` に集め、チャンネル ID の手入力をやめる。

## 対象範囲

- 含む: `/integrations/discord`、`/settings/categories` の動画依頼の設定、動画依頼を作れないときの文言、`/integrations/discord` の連携手順の説明
- 含まない: Webhook 方式の廃止、通知・スレッド・ダイジェストの動き、Discord ユーザー名の登録（個人設定・チーム管理）、保存するデータの形

## 仕様書変更箇所

- 参照: `docs/仕様・計画/video-request/requirements.md` の VR-002・VR-003、`video-request/flows.md`「Discord連携の設定」、`画面遷移.md`、`task/flows.md`
- 仕様変更の有無: あり。上のファイルをこの PR で更新する

## 設計

- データモデル: 変更なし。`teams/{teamId}/settings/videoRequests` の同じフィールドを 2 画面で分けて書く。移行なし
  - `/settings/categories`: `pendingColumnId`・`progressColumnId`・`reviewColumnId`
  - `/integrations/discord`: `createThumbnailTask`・`routing`
- アクセス制御: `firestore.rules` は変更なし。どちらの画面の設定も、メンバーだけに表示する
- インデックス: 変更なし
- 処理の流れ:
  - 保存: `saveVideoRequestSettings` は、自分の画面の項目だけを受け取り、1 つのトランザクションで現在の文書を読み、受け取った項目を置き換えて文書全体を書く。無い項目は空の値（列は `''`、`createThumbnailTask` は `false`、`routing` は空）で書く。`routing` はまるごと置き換える（削除した担当者別の送信先が残らないようにする）
  - `/integrations/discord` の「動画依頼の送信先」は、Bot 接続済みのときだけ表示する。Webhook だけのチームと未接続のチームには表示しない
  - 項目: サムネ制作も依頼する / 動画編集の送信先チャンネル / 担当者別の送信先（担当者の Discord ユーザー ID の入力とチャンネルの選択を 1 行にし、行を追加・削除する） / サムネ制作の送信先チャンネル / 横動画・ショートのサムネ担当者 ID。サムネの 3 項目は「サムネ制作も依頼する」が ON のときだけ表示する
  - チャンネルの選択肢は `GET /api/discord/guild-channels` のテキストチャンネル。取得に失敗したときは、理由を表示し、保存できない
  - 保存済みのチャンネルが一覧に無いときは「一覧にないチャンネル（{ID}）」を選択中として表示し、選び直すまで保存できない
  - ユーザー ID が 17〜20 桁の半角数字でないとき、担当者別の送信先の ID が重複するときは、保存せず理由を表示する
  - `createVideoRequest` は、送信先が無いときの文言を「Discord連携の画面で、サーバーの接続と動画依頼の送信先の保存をしてください」にする。列が無いときの文言は変えない
  - 連携手順の 4 番の説明は「接続完了後、通知の種類ごとのオン/オフと、スレッド・まとめ通知・動画依頼の送信先を設定できます。」にする
- 再利用: `GET /api/discord/guild-channels`、`getVideoRequestSettings` / `saveVideoRequestSettings`、`components/ui` の `Card`・`Input`・`Button`。新規の部品は `VideoRequestSettings.tsx` を列用と送信先用に分けたものだけ
- 互換性: 保存済みの設定はそのまま使う。送信先の条件（テキストチャンネル）は今の Functions の検証と同じ

## 受入条件

| ID    | 入力・操作                                                           | 期待結果                                                                                            |
| ----- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| AC-1  | Bot 接続済みのチームのメンバーが `/integrations/discord` を開く      | 「動画依頼の送信先」に、保存済みのチャンネルとサムネ担当者が表示される                              |
| AC-2  | `/settings/categories` を開く                                        | 動画依頼の設定は列の 3 項目だけで、チャンネル ID・担当者 ID・「サムネ制作も依頼する」が無い         |
| AC-3  | 送信先をチャンネル一覧から選んで保存する                             | `routing` に選んだチャンネル ID が保存され、列の 3 項目は変わらない                                 |
| AC-4  | `/settings/categories` で列を保存する                                | 列が保存され、`routing`・`createThumbnailTask` は変わらない                                         |
| AC-5  | 設定の文書が無いチームで、送信先だけを保存する                       | 保存に成功する。続けて列を保存すると、動画依頼を作成できる                                          |
| AC-6  | 担当者別の送信先の行を削除して保存する                               | その担当者が `routing.editorChannels` から消える                                                    |
| AC-7  | 「サムネ制作も依頼する」を ON にし、サムネの送信先を選ばない         | 保存できない                                                                                        |
| AC-8  | 担当者別の送信先に、数字でない ID または重複する ID を入れて保存する | 保存されず、理由が表示される                                                                        |
| AC-9  | 保存済みのチャンネルが一覧に無い                                     | 「一覧にないチャンネル（{ID}）」と表示され、保存できない                                            |
| AC-10 | チャンネル一覧の取得が失敗する                                       | 理由が表示され、保存できない。保存済みの値は変わらない                                              |
| AC-11 | スタッフが `/integrations/discord` を開く                            | 「動画依頼の送信先」が表示されない                                                                  |
| AC-12 | Bot 未接続のチームが `/integrations/discord` を開く                  | 「動画依頼の送信先」が表示されない                                                                  |
| AC-13 | 送信先が未保存のチームで動画依頼を作成する                           | 依頼は作られず、「Discord連携の画面で、サーバーの接続と動画依頼の送信先の保存をしてください」が出る |

## 影響ファイル（想定）

- `src/components/team/VideoRequestSettings.tsx`（分割）
- `src/app/(protected)/integrations/discord/page.tsx`、`src/components/team/DiscordSettingsSection.tsx`
- `src/app/(protected)/settings/categories/page.tsx`
- `src/lib/repositories/videoRequests.ts`
- `functions/src/videoRequests/videoRequests.ts`（文言）
- `tests/unit/videoRequests/`、`tests/e2e/video-requests.spec.ts`

## 制約・注意

- 操作はメンバーだけ
- Discord の API が失敗しても、保存済みの設定は変えない
- UI を変えるので E2E が必須

## 根拠・仮定

- ユーザー指示: 「全部一つのページとか設定画面でまとめれるようにしたい」
- 現行: 列と送信先を 1 つのフォームで文書全体を上書き保存している（`src/components/team/VideoRequestSettings.tsx`、`src/lib/repositories/videoRequests.ts` の `saveVideoRequestSettings`）
- 現行: 送信先はテキストチャンネルだけを受け付ける（`functions/src/videoRequests/integratedDiscord.ts` の送信先の検証）
- 現行: 列の値は文字列であれば空でも保存できる（`firestore.rules` の `settings/videoRequests`）
- ユーザー確認済み: 「サムネ制作も依頼する」は送信先の必須条件と一体なので、`/integrations/discord` に移す
- 仮定: 列の割り当てはタスクの状態の設定なので、カテゴリ設定に残す

## 用語追加候補

なし
