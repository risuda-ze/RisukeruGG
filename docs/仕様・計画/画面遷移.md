# RisukeruGG 画面・操作遷移

アプリの画面の一覧と、画面ごとの主な操作・その後の画面遷移をまとめる。各操作の処理内容（保存先・検証・通知）は、各カテゴリの `flows.md` を正とする。

- 「画面」は URL を持つページを指す。モーダル・ダイアログ・パネルは、開いた画面の中の操作として書く
- 図の実線はリンク・ボタンによる遷移、点線は処理の結果として起こる自動の遷移（リダイレクト）を表す

---

## 画面一覧

### 未ログインで開ける画面

| 画面 | パス | 主な内容 | 正本 |
| --- | --- | --- | --- |
| LP | `/` | サービス紹介・料金・ログイン導線・規約類へのリンク | — |
| ログイン | `/login` | Google サインイン | [user](./user/flows.md) |
| 公開回答フォーム | `/collab/{teamId}__{sessionId}` | コラボ相手（外部）が候補日程に回答する | [collab](./collab/flows.md) |
| リリースノート | `/release-notes` | 全バージョンの変更点 | [platform](./platform/flows.md) |
| 利用規約 | `/terms` | — | — |
| プライバシーポリシー | `/privacy-policy` | — | — |
| 特定商取引法に基づく表記 | `/tokushoho` | — | — |

### ログインが必要な画面

未ログインで開くと `/login` へリダイレクトする。クローズドベータ中に利用許可が無いアカウントでは、どの画面を開いても待機画面（利用申請とログアウトだけ）を表示する。

| サイドバーの区分 | 画面 | パス | 主な内容 | 正本 |
| --- | --- | --- | --- | --- |
| — | ダッシュボード | `/dashboard` | サインイン直後に開く。今月の集計・タスクボード・コラボ打診・チームメンバーの要約、チーム作成・参加。共通ナビゲーションからの導線は無く、ほかには 404 画面のリンクから開く | [task](./task/flows.md) / [team](./team/flows.md) |
| メイン | AIに相談 | `/chat` | AI アシスタントとの会話と登録提案 | [ai](./ai/flows.md) |
| メイン | スケジュール | `/schedule` | 週・月カレンダー、予定の作成・編集、Google カレンダー書き出し | [schedule](./schedule/flows.md) |
| メイン | 対応不可時間 | `/unavailability` | 所属者 × 日の一覧、所属者詳細、対応不可の入力・コメント | [unavailability](./unavailability/flows.md) |
| メイン | タスク管理 | `/tasks` | カンバン、タスクの作成・編集・列移動 | [task](./task/flows.md) |
| メイン | タスク管理 v2（β） | `/briefs` | ブリーフ（動画 1 本）の一覧と作成 | [production](./production/flows.md) |
| 〃 | 1枚紙 | `/briefs/{briefId}` | ブリーフ 1 件の見出しと工程、工程パネル | [production](./production/flows.md) |
| 〃 | 自分の工程 | `/briefs/mine` | 自分が担当する工程の一覧 | [production](./production/flows.md) |
| 〃 | 進め方 | `/briefs/playbooks` | 工程の型の作成・編集 | [production](./production/flows.md) |
| メイン | 動画依頼 | `/video-requests` | 動画・サムネの依頼の作成・修正依頼・承認・再送信 | [video-request](./video-request/flows.md) |
| メイン | コラボ調整 | `/collabs` | コラボ調整の一覧、作成・詳細（モーダル） | [collab](./collab/flows.md) |
| 〃 | コラボ詳細 | `/collabs/{sessionId}` | コラボ調整 1 件の回答状況・確定・キャンセル。アプリ内からのリンクは無く、URL の直接入力で開く | [collab](./collab/flows.md) |
| 設定 | チーム管理 | `/team` | 「メンバー・スタッフ」タブ（一覧・絞り込み・ロール変更・Kick）と「チーム」タブ（作成・参加・退出）。`?tab=team` でチームタブを開く | [team](./team/flows.md) |
| 〃 | メンバー・スタッフの詳細 | `/team/{uid}` | 所属者の項目と担当中の工程、担当分野・ひとことの編集 | [team](./team/flows.md) |
| 設定 | カテゴリ設定 | `/settings/categories` | カテゴリ・タスク列（ステータス）・動画依頼の設定 | [task](./task/flows.md) |
| 設定 | AI設定 | `/settings/ai` | AI にできること、チームからの追加指示、定型指示 | [ai](./ai/requirements.md) |
| 設定 | 個人設定 | `/settings/profile` | 「プロフィール」「プラン」「アカウント」「アプリ情報」タブ | [user](./user/flows.md) / [plan](./plan/flows.md) / [platform](./platform/flows.md) |
| 各種連携 | Discord連携 | `/integrations/discord` | Webhook 設定、Bot 招待、通知チャンネルの選択・変更、接続解除 | [integration](./integration/flows.md) |
| — | お問い合わせ | `/settings/contact` | 運営への問い合わせの送信 | — |

`/schedule/{id}` は個別画面を持たず、`/schedule` へリダイレクトする。サイドバーの「Youtube連携」「X（旧Twitter）」は選べない項目として表示する。

---

## 全体の遷移

### ログインまで

```mermaid
flowchart LR
  LP["LP /"] -->|ログイン・無料で始める| Login["ログイン /login"]
  LP -->|フッター| Legal["規約類・リリースノート"]
  Login -->|規約リンク| Legal
  Legal -->|ログインへ戻る| Login
  Login -->|Google サインイン成功| Dash["ダッシュボード /dashboard"]
  Protected["ログインが必要な画面"] -.->|未ログイン| Login
  Protected -.->|利用許可なし（クローズドベータ）| Wait["待機画面"]
  Wait -->|ログアウト| Login
```

### 共通ナビゲーション

ログイン後のどの画面からも、次の導線で各画面へ移れる。

- PC: サイドバー（「メイン」「設定」「各種連携」の 3 区分と、「設定」の直後のお問い合わせ）。ロゴは `/schedule` へ移る
- モバイル: 下部ツールバー（スケジュール・タスク・AIに相談・コラボ）と「その他」ドロワー（サイドバーの残りの項目とお問い合わせ）
- TopBar: お問い合わせ（`/settings/contact`）とアカウントメニュー（チーム変更・個人設定・ログアウト）
- AI ボタン（右下）: `/chat`

```mermaid
flowchart LR
  Nav["サイドバー / モバイルのツールバー・その他"] --> Chat["AIに相談 /chat"]
  Nav --> Sch["スケジュール /schedule"]
  Nav --> Una["対応不可時間 /unavailability"]
  Nav --> Tasks["タスク管理 /tasks"]
  Nav --> Briefs["タスク管理 v2 /briefs"]
  Nav --> VR["動画依頼 /video-requests"]
  Nav --> Col["コラボ調整 /collabs"]
  Nav --> Team["チーム管理 /team"]
  Nav --> Cat["カテゴリ設定 /settings/categories"]
  Nav --> AIS["AI設定 /settings/ai"]
  Nav --> Prof["個人設定 /settings/profile"]
  Nav --> Dis["Discord連携 /integrations/discord"]
  Logo["ロゴ"] --> Sch
  Nav -->|お問い合わせ| Contact
  Top["TopBar"] -->|お問い合わせ| Contact["お問い合わせ /settings/contact"]
  Top -->|アカウントメニュー: 個人設定| Prof
  Top -->|アカウントメニュー: チーム変更| Same["同じ画面（アクティブチームのデータで再読み込み）"]
  Top -->|アカウントメニュー: ログアウト| Login["ログイン /login"]
  FAB["AI ボタン"] --> Chat
```

---

## 機能ごとの操作と遷移

### ダッシュボード

| 操作 | 結果・遷移先 |
| --- | --- |
| タスクボードの「すべて見る」 | `/tasks` |
| コラボ打診のリンク | `/collabs` |
| チームメンバーの「管理」 | `/team` |
| チームを作成する・チームコードで参加する | 作成・参加したチームがアクティブになり、同じ画面で表示を更新する |
| 規約改定のお知らせのリンク | `/terms` / `/privacy-policy` |
| PARTY プランの告知バナー（LIGHT プランのモバイル表示のみ） | `/settings/profile` |

```mermaid
flowchart LR
  Dash["ダッシュボード"] -->|タスクボード| Tasks["/tasks"]
  Dash -->|コラボ打診| Col["/collabs"]
  Dash -->|チームメンバー| Team["/team"]
  Dash -->|チーム作成・参加| Dash
  Dash -->|告知バナー| Prof["/settings/profile"]
```

### AIに相談

| 操作 | 結果・遷移先 |
| --- | --- |
| メッセージを送る | 同じ画面に応答を表示する。登録提案があれば提案カードを出す |
| 提案カードの「登録する」・肯定の返答 | スケジュール・タスク・コラボを登録（タスクは更新も）し、カードを完了表示にする |
| 完了したカードの「確認する →」 | 登録した種類の画面（`/schedule` / `/tasks` / `/collabs`） |
| 会話をリセット | 会話と提案を消して初期表示に戻る |
| タスク詳細の「AIに相談」から来た場合 | 対象タスクをピン留めした状態で開く |

```mermaid
flowchart LR
  TaskModal["タスク詳細モーダル（/tasks）"] -->|AIに相談| Chat["AIに相談 /chat"]
  Chat -->|送信| Answer["応答・提案カード"]
  Answer -->|登録する| Done["提案カード完了"]
  Done -->|確認する →| Dest["/schedule ・ /tasks ・ /collabs"]
  Answer -->|リセット| Chat
```

### スケジュール

| 操作 | 結果・遷移先 |
| --- | --- |
| 週 / 月の切り替え | 同じ画面で表示を切り替える（スマホ縦持ちの初期表示は週） |
| 日付セル・時間帯・「予定を追加」 | 予定の作成モーダル |
| 予定を選ぶ | 予定の詳細モーダル（閲覧・編集・複製して新規作成・削除） |
| Google カレンダーに書き出す（モバイルは ⋯ メニュー） | Google の認可ポップアップを経て書き出し、件数またはエラーを同じ画面に表示する |

```mermaid
flowchart LR
  Sch["スケジュール /schedule"] -->|日付・時間帯・予定を追加| New["作成モーダル"]
  Sch -->|予定を選ぶ| Detail["詳細モーダル"]
  Detail -->|編集| Edit["編集フォーム"]
  Detail -->|複製して新規作成| New
  New -->|確定| Sch
  Edit -->|保存| Sch
  Sch -->|Google カレンダーに書き出す| OAuth["Google 認可ポップアップ"]
  OAuth -.->|結果表示| Sch
```

### 対応不可時間

| 操作 | 結果・遷移先 |
| --- | --- |
| ヘッダーを開いて所属者・期間・時間帯を指定 | 同じ画面で絞り込み・スクロール・空き日のハイライト |
| ヘルプボタン | 画面ヘルプのダイアログ |
| 一覧のセルを選ぶ | 所属者詳細（自分の詳細なら入力・CSV・定期入力ができる） |
| 詳細で対応不可をドラッグ →「保存」 | 一覧に反映する |
| 詳細でコメントを追加・編集・削除 | 詳細と一覧を見ている全員の画面に反映する |
| 詳細の「CSV・定期入力」 | CSV 取り込み・定期入力 → プレビュー → 確定で詳細へ戻る |
| 未保存の変更があるまま詳細を閉じる | 確認（編集に戻る / 破棄して閉じる） |

```mermaid
flowchart LR
  Una["対応不可時間 /unavailability"] -->|セルを選ぶ| Det["所属者詳細"]
  Una -->|ヘルプ| Help["画面ヘルプ"]
  Det -->|保存・閉じる| Una
  Det -->|コメント| Comment["コメントフォーム"]
  Comment -->|確定・削除| Det
  Det -->|CSV・定期入力（自分のみ）| Bulk["CSV 取り込み / 定期入力"]
  Bulk -->|プレビュー → 確定| Det
  Det -->|未保存で閉じる| Confirm["確認"]
  Confirm -->|編集に戻る| Det
  Confirm -->|破棄して閉じる| Una
```

### タスク管理

| 操作 | 結果・遷移先 |
| --- | --- |
| 列下部の「＋」（モバイルは追加ボタン） | タスクの作成モーダル |
| カードを選ぶ | タスク詳細モーダル（編集・複製して新規作成・削除） |
| ドラッグ&ドロップ（モバイルはボタン） | 同じ画面で列を移動する |
| 詳細の「AIに相談」 | `/chat`（対象タスクをピン留め） |
| ツールバーのカテゴリ設定 | `/settings/categories` |

```mermaid
flowchart LR
  Tasks["タスク管理 /tasks"] -->|＋| New["作成モーダル"]
  Tasks -->|カードを選ぶ| Detail["タスク詳細モーダル"]
  Detail -->|複製して新規作成| New
  Detail -->|保存・削除・閉じる| Tasks
  New -->|保存| Tasks
  Detail -->|AIに相談| Chat["/chat"]
  Tasks -->|カテゴリ設定| Cat["/settings/categories"]
```

### タスク管理 v2（ブリーフ）

| 操作 | 結果・遷移先 |
| --- | --- |
| 「新しいブリーフ」で作成 | 作成したブリーフの 1枚紙（`/briefs/{briefId}`） |
| ブリーフのカードを選ぶ | 1枚紙 |
| 「自分の工程」 | `/briefs/mine` |
| 「進め方」 | `/briefs/playbooks` |
| 1枚紙で工程を選ぶ | 工程パネル（完了・締切・入力項目・削除） |
| 1枚紙の「工程」 | 工程の追加モーダル |
| 1枚紙で公開予定日を変える | 締切の差分プレビュー →「変更する」で反映 |
| 1枚紙でブリーフを削除 | `/briefs` |
| 自分の工程・メンバー詳細で工程を選ぶ | 1枚紙の該当工程（`/briefs/{briefId}?step={stepId}`、工程パネルを開いた状態） |
| Discord の要約メッセージのリンク | 1枚紙 |

```mermaid
flowchart LR
  Briefs["ブリーフ一覧 /briefs"] -->|新しいブリーフ| NewB["作成モーダル"]
  NewB -->|作成| Sheet["1枚紙 /briefs/{briefId}"]
  Briefs -->|カードを選ぶ| Sheet
  Briefs -->|自分の工程| Mine["/briefs/mine"]
  Briefs -->|進め方| PB["/briefs/playbooks"]
  Mine -->|工程を選ぶ| SheetStep["1枚紙 ?step=…（工程パネル）"]
  MemberDetail["/team/{uid}"] -->|工程を選ぶ| SheetStep
  Sheet -->|工程を選ぶ| Panel["工程パネル"]
  Sheet -->|工程| Add["工程の追加モーダル"]
  Sheet -->|削除| Briefs
  Sheet -->|一覧に戻る| Briefs
  Mine -->|戻る| Briefs
  PB -->|戻る| Briefs
```

### 動画依頼

| 操作 | 結果・遷移先 |
| --- | --- |
| 「依頼を作成してDiscordへ送る」 | 依頼とタスクを作成し、一覧に依頼カードを出す |
| カードの編集 →「変更を保存してDiscordへ通知」 | 同じ画面で反映する |
| 動画・サムネの修正を依頼 / 承認して完了 | 同じ画面でカードの状態を変える |
| 「Discordへ再送信」（送信失敗時） | 同じ画面でカードの状態を変える |

画面の遷移は伴わない。納品は Discord のスレッドから行う（[video-request/flows.md](./video-request/flows.md)）。

### コラボ調整

| 操作 | 結果・遷移先 |
| --- | --- |
| 新規作成 | コラボの作成モーダル → 作成で一覧に戻る |
| カードを選ぶ | コラボ詳細モーダル（回答の確認・確定・キャンセル・再調整・コピーして新規作成・共有 URL のコピー） |
| 共有 URL を相手に送る | 相手が公開回答フォーム（`/collab/{teamId}__{sessionId}`）を開く |
| `/collabs/{sessionId}` で日程を確定 | 同じ画面で確定済みの表示にする |
| `/collabs/{sessionId}` でキャンセル・一覧へ戻る | `/collabs` |

```mermaid
flowchart LR
  Col["コラボ調整 /collabs"] -->|新規作成| New["作成モーダル"]
  Col -->|カードを選ぶ| Detail["詳細モーダル"]
  Detail -->|コピーして新規作成| New
  New -->|作成| Col
  Detail -->|確定・キャンセル・再調整・閉じる| Col
  Detail -->|共有 URL を手動で送る| Public["公開回答フォーム /collab/{token}"]
  Page["コラボ詳細 /collabs/{sessionId}"] -->|キャンセル・一覧へ戻る| Col
```

公開回答フォームは「回答者名 → 候補日程ごとの回答 → コメント」の 3 ステップで送信する。確定・キャンセル・期限切れのセッション、存在しないセッションでは、回答を受け付けずにその旨を表示する。

```mermaid
flowchart LR
  Public["公開回答フォーム"] --> S1["Step1 回答者名"] --> S2["Step2 候補日程の回答"] --> S3["Step3 コメント"] -->|送信| Sent["送信完了"]
  Public -.->|確定・キャンセル・期限切れ・存在しない| Closed["受付終了の表示"]
```

### チーム管理

| 操作 | 結果・遷移先 |
| --- | --- |
| 「メンバー・スタッフ」タブで絞り込み | 同じ画面で絞り込む |
| 所属者の行を選ぶ | `/team/{uid}` |
| ロール変更・チームから削除 | 確認ダイアログ → 同じ画面に反映する |
| 「チーム」タブでチーム作成・コード参加 | 作成・参加したチームがアクティブになる |
| 「チーム」タブで退出 | 確認ダイアログ → 別のチームがアクティブになる |
| 詳細の「編集」 | 担当分野・ひとことの編集ダイアログ |
| 詳細の工程を選ぶ | 1枚紙の該当工程 |
| 詳細の「対応不可時間を見る」 | `/unavailability` |
| 詳細の「戻る」・該当者がいないときの導線 | `/team` |

```mermaid
flowchart LR
  Team["チーム管理 /team"] -->|行を選ぶ| Member["メンバー・スタッフの詳細 /team/{uid}"]
  Team -->|ロール変更・削除・退出| Dialog["確認ダイアログ"]
  Dialog -->|実行| Team
  Member -->|編集| Edit["担当分野・ひとこと"]
  Edit -->|保存| Member
  Member -->|工程を選ぶ| Sheet["1枚紙 ?step=…"]
  Member -->|対応不可時間を見る| Una["/unavailability"]
  Member -->|戻る| Team
```

### カテゴリ設定・AI設定

| 画面 | 操作 | 結果・遷移先 |
| --- | --- | --- |
| カテゴリ設定 | カテゴリ・ステータス（タスク列）の追加・編集・削除・並び替え、動画依頼の設定 | 同じ画面に反映する。削除は確認ダイアログを経る |
| AI設定 | チームからの追加指示・定型指示の編集 | 同じ画面に反映する |

画面の遷移は伴わない。

### 個人設定・お問い合わせ

| 操作 | 結果・遷移先 |
| --- | --- |
| タブの切り替え | プロフィール / プラン / アカウント / アプリ情報 |
| プランのアップグレード・支払い設定 | Stripe の決済ページ・支払い設定ページへ移る |
| アプリ情報のバージョン | `/release-notes`（別タブ） |
| アプリ情報の規約類 | `/terms` / `/privacy-policy` / `/tokushoho` |
| アプリ情報のお問い合わせ | `/settings/contact` |
| アカウントを削除する | 確認ダイアログ → 削除後に `/login` |
| お問い合わせを送信 | 同じ画面に「送信しました」を表示する |

```mermaid
flowchart LR
  Prof["個人設定 /settings/profile"] -->|アップグレード・支払い設定| Ext["Stripe の決済・支払い設定ページ"]
  Prof -->|バージョン| RN["/release-notes（別タブ）"]
  Prof -->|規約類| Legal["/terms ・ /privacy-policy ・ /tokushoho"]
  Prof -->|お問い合わせ| Contact["/settings/contact"]
  Prof -->|アカウントを削除する| Del["確認ダイアログ"]
  Del -->|削除| Login["/login"]
  Contact -->|送信| Sent["送信しました"]
```

### Discord連携

| 操作 | 結果・遷移先 |
| --- | --- |
| 「Botをサーバーに追加」 | Discord の認可画面へ移り、許可後に `/integrations/discord?discord=channel-select` へ戻ってチャンネル選択を表示する |
| 認可のキャンセル・他チームで使用中など | `/integrations/discord?discord=…` へ戻り、理由を表示する |
| チャンネルを選んで保存 | 接続済みの表示に切り替わる |
| 「通知チャンネルを変更する」 | チャンネル選択 → 保存で接続済みの表示に戻る |
| 「登録を解除する」 | 確認ダイアログ → 未接続の表示に戻る |

```mermaid
flowchart LR
  Dis["Discord連携 /integrations/discord"] -->|Botをサーバーに追加| Discord["Discord 認可画面"]
  Discord -.->|許可| Select["チャンネル選択（?discord=channel-select）"]
  Discord -.->|キャンセル・エラー| Err["理由の表示（?discord=…）"]
  Select -->|保存| Linked["接続済み"]
  Linked -->|通知チャンネルを変更する| Change["チャンネル選択"]
  Change -->|保存| Linked
  Linked -->|登録を解除する → 確認| Dis
```
