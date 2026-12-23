# 最終レポート

PR #686「no-unnecessary-condition・no-non-null-assertion・prefer-nullish-coalescing を入れる」（Issue #587）。対象のコミットは efc37b3。

何が変わるか: 型を使う lint ルール 3 つを error で有効にし、既存の違反 346 件を直した。仕様の変更は無い。画面の見た目の変更も無い。変更ファイルは 115（src 37、functions 26、tests 50、設定 1、文書 1）。

## 二次レビュー結果まとめ

- 最終セットの結論: 一次 合格（要修正 0 件）、二次 pass。セットは PR 全体を対象にした 1 回だけ。一次が後から画面の確認を補完し、二次がその補完分も pass にした
- 一次の確認範囲
  - 受入条件 AC-1〜AC-6 を、テストケース T1〜T22 で確認（ルールの設定、lint と検証一式の通過、書き換えごとの値の出どころ、文書の同期、範囲外の変更の混入なし）
  - 抑制コメント・Issue 番号のない TODO・型を捨てる変換・テストの skip の追加は 0 件
  - 検証一式（lint・整形・型・functions のビルド・ユニット 1421 件）はローカルで成功。CI は同じコミットで 5 つとも成功（Lint & TypeScript、Unit、E2E smoke、E2E emulator、Firestore Emulator Tests）
  - 画面の確認（補完）: 未認証で開けるログイン画面とデザイン確認ページを、変更前（develop の f98c592）と変更後で撮って比べた。7 画面 × 幅 2 種 = 14 組がバイト単位で一致。表示文字列、ボタンの無効状態、入力欄の id とラベルの対応も一致。コンソールのエラーと失敗リクエストは前後とも 0 件
  - ログイン後の画面の操作は行っていない（共有の Emulator が停止中で、再起動しない決まりのため）
- 二次がそれを妥当とした根拠
  - 一次が根拠にした値の出どころ（T3〜T6、T8〜T10、T12、T13、T15）を実際のコードと照合し、食い違いは無かった
  - テストの書き換え（コミット 085104b、44 ファイル・184 箇所）を機械的に前後比較した。検証を弱めた箇所は無い
  - 画像 28 枚のハッシュは 14 種類で、どれも 2 枚ずつ。撮影時刻とブランチの切り替えの記録が合い、変更前の画像は f98c592 の状態で撮られている。4 枚は中身を開き、変更した部品が写っていること、個人情報が写っていないことを確かめた
  - ログイン後の画面を操作していない点は fail にしていない。変更はすべて挙動を変えない前提の書き換えで、型・値の出どころの追跡・ユニットテスト・CI の E2E で裏付けがあり、一次をやり直しても Emulator が動かないため結果が変わらない。未確認の操作は下の「人が確認すべき点」に載せた
- 二次が不適切と判定した一次の指摘: なし
- 二次の補足（判定に影響しない）: 一次の「型を狭める変換の追加は無い」は正確ではない。`functions/src/notifications/taskItemNotifications.ts` に `as string` が 2 つある（下の「人が確認すべき点」5）
- 別 Issue に切り出した指摘
  - #689 【動画依頼】作成の Callable がプロマネのリンク・タイトル案を trim せずに保存する（編集は trim する）。PR 以前からあり、PR は挙動を変えていない
  - #690 【テスト】guard.test.ts が高負荷時に 5000ms でタイムアウトするとの報告。PR で未変更のファイル。一次・二次とも再現はしていない
  - #693 【UI】Input・Textarea が label から id を作るため、同じラベルの入力欄が同じ画面にあると id が重複する。変更前も同じ。確認できたのは開発時だけ表示するデザイン確認ページで、ログイン後の画面で起きるかは調べていない
  - 既存の #623 【Docs】lint規約一覧.md が eslint.config.mjs の実際のルールと合っていない。同じ内容のため新しい起票は無い

| セット | 範囲 | 一次判定 | 二次判定 | 主な指摘・判断 |
| ------ | ---- | -------- | -------- | -------------- |
| 1 | PR 全体（full） | 合格（要修正 0） | pass | 範囲外 3 件（#689・#690・既存 #623）。例外に変えた 2 箇所と、何もしない分岐 3 箇所を適合と判断 |
| 1 の補完 | PR 全体（full）のうち画面の確認 | 合格（変わらず） | pass | 未認証の 2 画面を変更前後で撮影、14 組一致。範囲外 1 件（#693） |

## 画面の変更

画面の見た目が変わる変更は無い。下の画像は「変わっていない」ことの確認で、変更前後は 14 組ともバイト単位で同じ。

**画像が示すのは `Button.tsx`・`Input.tsx`・`Textarea.tsx` の 3 ファイルだけ。** 画面のファイル（`src/app`・`src/components`・`src/hooks`、api を除く）は 18 個変わっており、残り 15 ファイルはログイン後の画面でしか描画されず、画面では誰も確認していない。

- 画面で未確認の 15 ファイル
  - `src/app/(protected)` の `dashboard/page.tsx`・`schedule/page.tsx`・`settings/profile/page.tsx`・`video-requests/page.tsx`
  - `src/components` の `ai/AIChatPage.tsx`、`calendar/MonthCalendar.tsx`・`ScheduleModal.tsx`・`WeekCalendar.tsx`、`collab/CollabDetailModal.tsx`・`CollabResponseForm.tsx`、`gantt/TaskItemDatesFields.tsx`、`layout/ThemeToggle.tsx`、`team/DiscordSettingsSection.tsx`、`unavailability/MemberDetail.tsx`
  - `src/hooks/useGoogleCalendarExport.ts`
- 15 ファイルの裏付けは、同じコミットでの CI の E2E（smoke・emulator）の成功と、一次・二次によるコードの照合だけ
- 変更の中身は条件式の書き換え（論理和を null 合体か明示的な比較にする、不要な条件を消す、非 null アサーションを絞り込みにする）で、表示する内容・文言・スタイルは変えていない
- 撮影の条件: Emulator なし、CI の smoke と同じダミーの環境変数で開発サーバーを起動。Chromium、幅 1280 と 390、高さ 900、ダーク配色、アニメーション軽減あり。変更前後で同じスクリプト

操作手順と画像（幅 1280）:

| 画面・操作 | 変更前 | 変更後 |
| ---------- | ------ | ------ |
| ログイン画面を開く（サインインボタン = `Button`） | ![before](login-1280-before.png) | ![after](login-1280-after.png) |
| ログイン画面でサインインボタンにフォーカスを移す | ![before](login-button-focus-1280-before.png) | ![after](login-button-focus-1280-after.png) |
| デザイン確認ページを開く（`Button` の全種類・保存中・無効、`Input`、`Textarea`） | ![before](design-preview-dark-1280-before.png) | ![after](design-preview-dark-1280-after.png) |
| デザイン確認ページで「ライト」を押す | ![before](design-preview-light-1280-before.png) | ![after](design-preview-light-1280-after.png) |
| 「タイトル」「メモ」のラベルを押して文字を入力する（ラベルと入力欄の id の対応） | ![before](design-preview-input-typed-1280-before.png) | ![after](design-preview-input-typed-1280-after.png) |
| 「保存中」「無効」のボタンの周辺（どちらも押せない状態） | ![before](design-preview-buttons-1280-before.png) | ![after](design-preview-buttons-1280-after.png) |
| 「モーダルを開く」を押す（ダイアログの中に `Input`） | ![before](design-preview-modal-1280-before.png) | ![after](design-preview-modal-1280-after.png) |

同じ操作（幅 390）:

| 画面・操作 | 変更前 | 変更後 |
| ---------- | ------ | ------ |
| ログイン画面 | ![before](login-390-before.png) | ![after](login-390-after.png) |
| サインインボタンにフォーカス | ![before](login-button-focus-390-before.png) | ![after](login-button-focus-390-after.png) |
| デザイン確認ページ | ![before](design-preview-dark-390-before.png) | ![after](design-preview-dark-390-after.png) |
| 「ライト」を押す | ![before](design-preview-light-390-before.png) | ![after](design-preview-light-390-after.png) |
| ラベルを押して入力 | ![before](design-preview-input-typed-390-before.png) | ![after](design-preview-input-typed-390-after.png) |
| 「保存中」「無効」の周辺 | ![before](design-preview-buttons-390-before.png) | ![after](design-preview-buttons-390-after.png) |
| 「モーダルを開く」を押す | ![before](design-preview-modal-390-before.png) | ![after](design-preview-modal-390-after.png) |

- デザイン確認ページの「ライト」ボタンは `ThemeToggle` とは別の部品。この画像は `ThemeToggle` の確認にならない
- ログイン画面のサインイン中の表示とエラー表示は撮っていない（ダミーのキーで外部のポップアップを開くことになるため）。`Button` の読み込み中の見た目は、デザイン確認ページの「保存中」で見ている

## lint / E2E 定義の変更

| 変更 | 内容 | 理由（finding Issue など） |
| ---- | ---- | -------------------------- |
| `eslint.config.mjs` | 型情報を使う TS のブロックに 3 行を追加。`@typescript-eslint/no-unnecessary-condition`・`@typescript-eslint/no-non-null-assertion`・`@typescript-eslint/prefer-nullish-coalescing` を error にする。オプションは既定。ファイル単位の無効化は無く、tests にも効く | #587（#356 の項目 5 で見送った 3 ルール） |
| `tests/e2e` の 6 ファイル（gantt 3、settings 2、team 1） | 非 null アサーションを `tests/helpers/defined.ts` の `defined()` に置き換え。Firestore の REST 応答の型に undefined を足した。テストの手順・検証する内容は同じ | 上のルールに合わせるため |
| `playwright.config.ts`・`.github`・`eslint-rules` | 変更なし | — |

- 違反したときのエラーメッセージ例（実際に出力されたもの）

```
  2:15  error  Prefer using nullish coalescing operator (`??`) instead of a logical or (`||`), as it is a safer operator  @typescript-eslint/prefer-nullish-coalescing
  3:7   error  Unnecessary conditional, the types have no overlap                                                         @typescript-eslint/no-unnecessary-condition
  4:10  error  Forbidden non-null assertion                                                                               @typescript-eslint/no-non-null-assertion
```

- 既存コードの違反件数と、この PR での修正件数: 346 件すべてを直した。残りは 0 件（lint は警告 1 件でも失敗する設定で通っている）

| ルール | src | functions | tests | 計 |
| --- | --- | --- | --- | --- |
| no-unnecessary-condition | 48 | 31 | 20 | 99 |
| no-non-null-assertion | 26 | 27 | 178 | 231 |
| prefer-nullish-coalescing | 7 | 9 | 0 | 16 |

- 直し方
  - 論理和 → null 合体: 左辺が空文字・0・false になりえない箇所だけ。なりうる箇所は、元の挙動を保つ明示的な比較にした
  - 不要とされた条件: 外部入力・Firestore の値・配列の添字を守る条件は残し、型に undefined を足した。消したのは、実行時にも起こらないと確かめたものだけ
  - 非 null アサーション: 既存の分岐での絞り込みに置き換え。絞り込めない箇所は明示的なエラーにした。tests の 178 件は `defined()`（値が null・undefined ならその場でテストを失敗させる）に置き換えた
- CI の実行時間・必須チェックへの影響: ワークフローと必須チェックの変更は無い。この PR での実行時間は Lint & TypeScript 1 分 24 秒、Unit 1 分 42 秒、E2E smoke 1 分 24 秒、E2E emulator 6 分 35 秒、Firestore Emulator Tests 56 秒。変更前との比較は測っていない
- `docs/lint規約一覧.md` に 3 ルールを追加した（正本仕様の外の文書）

## 人が確認すべき点

1. ログイン後の画面は誰も操作していない（上の 15 ファイル）。一次が手動確認要とした 5 項目
   - ダッシュボードを開いてほかの画面へ移る → コンソールにエラーが出ない
   - スケジュールの月・週表示で日付を押す → 押した日付で作成モーダルが開く。終日・複数日の予定が週表示の上段に出る
   - 既存の予定を開いて、右下のハンドルでリサイズ、「削除」で削除できる
   - コラボの回答フォームで OK / NG / 未定を選ぶ・選択を外す → 未選択の件数が変わる
   - Discord 連携の設定画面を連携済みのチームで開く → 「タスクのスレッドとダイジェスト」の節が出る
2. 上のうち CI の E2E（emulator）も通らない操作。自動でも手動でも未確認なので、優先して見る
   - 予定の削除
   - 予定モーダルのリサイズ
   - 週表示の終日の段
   - コラボ回答フォームの未選択件数
   - AI チャットからの予定・タスクの登録
3. 画像で確認できなかった部品と状態
   - `ThemeToggle`（サイドバーとモバイルのツールバーのテーマ切り替え）。未認証の画面に無い
   - ログイン画面のサインイン中の表示とエラー表示
4. 挙動が変わりうる箇所。どれも「ありえない」前提が崩れたときだけ。一次・二次とも、通常の操作では到達しないことをコードで確かめた
   - `functions/src/taskItems/digest.ts` の 2 箇所: 親の無い子タスクなどで、不正な文言（「undefined › タイトル」など）を投稿する代わりに例外にする。到達すると、そのチームのその回のダイジェストとリマインドは送られず、warn のログに残る。テスト 2 件を追加済み。「不正な文言でも送る」より「送らずログに残す」でよいかは、人の判断
   - `src/components/calendar/ScheduleModal.tsx` の 2 箇所、`src/components/calendar/WeekCalendar.tsx` の 1 箇所: TypeError になる代わりに、何もしない / その予定を描かない
   - `functions/src/videoRequests/videoRequests.ts`: 日付の解析結果が null のとき、null を渡す代わりに `invalid-argument` を返す。先に入力の検証が同じ内容で弾くため到達しない
   - ほかの明示的なエラーへの置き換えは、TypeError が Error に変わるだけで、同じ catch・同じ表示
5. `functions/src/notifications/taskItemNotifications.ts` の `as string` 2 つ（`columnId`・`assigneeId`）。Firestore の値（any）を string として扱う。`assigneeId` は実行時に null がありうるが、後ろの null 合体が残っており、結果は変更前と同じ。既存の書き方と同じため要修正にはしていない
6. tests の 178 件を `defined()` に置き換えた（`tests/helpers/defined.ts` を新しく追加）。今後、テストで非 null アサーションは書けない。このヘルパーを使う決まりになる
7. 他のブランチとの競合。115 ファイルを変えているため、作業中のほかのブランチと競合しやすい。アプリ本体の修正レーンは、この PR のマージ後に着手する予定。マージの時期はそれを踏まえて決める
8. 二次が個別には照合していないもの
   - テストケース T7・T11・T14・T16・T17・T19（差分は読んだが、根拠の行までは追っていない。一次は確認済み）
   - 画像 28 枚のうち 24 枚の中身（ハッシュで前後の一致だけ確認。レポート作成時に別の 3 枚を開き、個人情報が写っていないことを確かめた）
   - 一次の検証一式のローカル再実行（CI の成功で代えた）
