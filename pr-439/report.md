# 最終レポート PR #439（#267 PR C1: 旧タスク画面・旧ブリーフ画面とクライアントの旧コードの削除）

## 変更内容

- 旧画面を消した: `/tasks`（カンバン）と `/briefs`（一覧・1枚紙・自分の工程）。旧 URL は新しい画面へ一時的に転送する
  - `/tasks` → `/gantt/list`
  - `/briefs` → `/gantt`
  - `/briefs/mine` → `/gantt/list`
  - `/briefs/playbooks` → `/settings/playbooks`
  - `/briefs/{id}` → `/gantt?item={id}`（同じ ID のタスクのドロワーが開く）
- ナビゲーション: サイドバーの「タスク管理」「タスク管理 v2」と、モバイルの「その他」の「タスク管理 v2（β）」を外した。モバイルの下部の「タスク」は `/gantt` へ移る
- クライアントの旧コードを消した: カンバン・ブリーフの部品・ロジック・状態・型、Discord の旧工程ボタンの処理、依存 `@hello-pangea/dnd`。緊急度の部品は `src/components/gantt/` へ移した
- 進め方の型と入力スキーマを `src/types/playbooks.ts`・`src/lib/validations/playbooks.ts` へ移した。新タスクが使わない項目（見出し項目・役割・先行工程・必要情報・リマインド日数・任意工程）を外した
- カテゴリ設定の「ステータスの管理」: 状態ごとの件数を新タスク（`taskItems`）の件数で出す。件数は集計クエリで数え、失敗したらエラーを出す（0 件では代えない）。状態・カテゴリの削除は、旧 `tasks` を読まなくなった
- 開発用のシード: 旧 `tasks`・`briefs` を作らない。動画依頼のタスクは `taskItems` に作る
- 正本の同期: `production/` を削除し、進め方の仕様を `task/`（TA-056〜059）へ移した。旧タスク・ブリーフ・工程の要件と用語を外した
- Functions・rules・索引・検査スクリプトの削除は別の PR C2（#440）で行う

## 二次レビュー結果まとめ

- 最終セットの結論: 一次は、受入条件 AC-30-2・AC-33〜AC-47（AC-44 は C2 の範囲）を、ユニット・E2E・Emulator での手動確認・検索で確かめた
  - 取り込み後の確認: `pnpm verify`（unit 876 件）と CI 全件 pass。A の移行テストは Emulator で 11 件 pass
  - 動作確認: メンバー・スタッフ × PC・モバイル幅で行い、コンソールのエラーと 4xx・5xx は 0 件
  - 二次の確認:
    - 削除の範囲が仕様の表と一致すること
    - 正本から消した要件に、新タスクで今も成り立つ機能が混ざっていないこと
    - 消したテストに、残る機能の確認が混ざっていないこと
    - 整形の差分に中身の変更が紛れていないこと
    - develop の取り込みでパッチが変わっていないこと（取り込みの前後で C1 のパッチが一致）
- 二次が不適切と判定した一次の指摘: なし
- 別 Issue に切り出した指摘:
  - #438 ガントチャート(β)の説明文「ここで作ったタスクだけが表示されます」が、今の動きと合わない
  - #441 旧画面の削除後も、LP・法務文書・Discord 設定のコメントに「ブリーフ」「カンバン」が残る
  - #440 PR C2（Functions・rules・索引・検査スクリプトの削除）

| セット | 範囲 | 一次判定 | 二次判定 | 主な指摘・判断 |
| ------ | ---- | -------- | -------- | -------------- |
| 1 | C1 の差分（delta、c6411d2） | pass | pass | N-1・N-2 は推奨。N-3 は C2 で扱う |
| 最終 | PR 全体（full、a1a0114） | pass | pass | 取り込みは A の 6 ファイルだけで、C1 のパッチは変わらない。N-4（シードの例外時）は推奨 |

## 画面の変更

確認の手順: シードを入れた Emulator で、メンバー（taro）とスタッフでログインし、各画面を開いた。

| 画面・操作 | 変更前 | 変更後 |
| ------------- | --------------------------- | ------------------------- |
| サイドバー（旧タスク画面）| ![before](before-develop-B-pc_tasks.png) | ![after](after-member-pc_gantt.png) |
| 旧ブリーフ一覧 | ![before](before-develop-B-pc_briefs.png) | ![after](after-member-pc_gantt_list.png) |
| 旧ブリーフの URL を開く | （1枚紙） | ![after](after-member-pc_old-brief-url-drawer.png) |
| カテゴリ設定の状態の件数 | ![before](before-develop-B-pc_settings_categories.png) | ![after](after-impl-pc_settings_categories_counts.png) |
| 進め方設定 | ![before](before-develop-B-pc_settings_playbooks.png) | ![after](after-member-pc_settings_playbooks.png) |
| 旧い形の進め方を保存した後 | — | ![after](after-member-pc_settings_playbooks_legacy.png) |
| モバイルのガント・ドロワー | ![before](before-develop-B-mobile_gantt.png) | ![after](after-member-mobile_drawer.png) |
| スタッフのカテゴリ設定 | — | ![after](after-staff-pc_settings_categories.png) |

## lint / E2E 定義の変更

| 変更 | 内容 | 理由（finding Issue など） |
| ---- | ---- | -------------------------- |
| `eslint.config.mjs` | `src/components/kanban/TaskCard.tsx` だけに効いていた例外（カードの手書きを認める UI-022 の例外）を外した | 対象のファイルを消したため。抑制コメントの追加は無い |
| `playwright.config.ts` | smoke から `tasks.spec.ts`・`tasks/task-control-bar.spec.ts` を、emulator から `tasks/task-settings-icon.spec.ts` を外した。emulator に `settings/categories.spec.ts`・`navigation.spec.ts` を足した | 旧画面のテストを消し、AC-35（ナビ）・AC-42（状態の件数と削除）を足したため |
| `tests/e2e/` | `redirects.spec.ts` に旧 URL の転送（AC-34）を足した。`gantt.spec.ts` から旧モーダルの確認を外した。`list.spec.ts` のダッシュボードの確認を、締切のある動画依頼のタスクに替えた。`visual.spec.ts` から `/tasks` を外した | 旧画面の削除と、シードの変更のため。確かめる内容は弱めていない |

- 違反したときのエラーメッセージ例: 新しいルールは足していないので無い
- 既存コードの違反件数: `eslint-suppressions.json` から、消したファイルの行が減っただけ
- CI の実行時間・必須チェックへの影響: 必須チェックは変えていない。最終の CI は emulator 5 分 41 秒、smoke 1 分 19 秒で、すべて pass

## 人が確認すべき点

- **進め方の保存で値が消える**: 以後、進め方を保存すると、外した項目（見出し項目・役割・先行工程・必要情報・リマインド日数・任意工程）の値が消える。保存していない進め方には値が残るが、読まれない（仮決定 34）。前のリリースに戻すと、保存し直した進め方から作るブリーフには先行工程・必要情報が入らない
- **旧 URL の転送**: 上の表のとおり、一時的な転送（307）。ブックマークや Discord の古いリンクは新しい画面に移る
- **ナビゲーションの変更**: 「タスク管理」「タスク管理 v2」が無くなり、モバイルの下部の「タスク」はガントチャートへ移る
- **CSV エクスポート（#264）**: 旧タスク画面と一緒に、CSV エクスポートの画面も無くなる。新タスクの画面には CSV エクスポートが無い
- **由来の表示名**: 進め方の由来 `derived` の表示名は、実装者が「ブリーフから作成」から「既存の流れから作成」に変えた。仕様に表示名の定めは無い
- **開発用シードの変更**:
  - データを消去する間だけ、Emulator のバックグラウンドトリガーを止める（流し直すと、削除のトリガーが書き直した動画依頼のデータを消していたため）
  - Emulator の Hub のポートは既定の 4400 を固定で書いている
  - 停止と再開を try/finally で囲んでいない。Emulator につながらずシードが失敗したときは、トリガーが止まったままになる。Emulator を起動し直すと戻る（開発環境だけの話）
- **N-1**: 状態の件数を数え終わる前に削除の確認を開くと、件数も移動先の案内も出ない。削除そのものは、その状態のタスクを先頭の状態へ正しく移す。数え終われば件数が出る。直すかどうかは人が判断する
- **別 Issue**: #438（ガントの β の説明文）、#441（LP・法務・Discord 設定の文言）。法務文書をいつ改定するかは人の判断が要る
- **リリース**: 本番へは、移行（PR A）と同じリリースで出す。rules・Functions・索引の削除は別の PR C2（#440）で、そのデプロイは人が行う。C1 を C2 より先に入れる
- **未確認**: AI 相談の実際の応答と、Discord への実際の送信
