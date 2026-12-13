# 最終レポート（PR #440: 旧タスク・旧ブリーフの Functions・rules・索引・検査スクリプトの削除、#267 PR C2）

## 変更内容

旧タスク（`tasks`）と旧ブリーフ（`briefs`・`steps`）のサーバー側の残りを消した。画面は C1（#439）で消し済み。23 ファイル、+47 / −1542。

- **Functions**: `functions/src/tasks/*`（`createTask`・`deleteTask`・`deleteCompletedTasks`）、`functions/src/briefs/*`（旧ダイジェスト・Discord 同期・要約・トリガー）、`notifications/taskDiscordNotifications.ts` を削除した。`index.ts` から export を 3 行外した
- **担当外し**: 退出・Kick・アカウント削除で担当者を空にする `getAssignedTaskRefs` が、`taskItems` だけを読むようにした（AC-44）
- **firestore.rules**: `tasks`、`briefs`（配下の `steps`・`comments`・`briefEvents`）、コレクショングループの `steps`、関数 `isBriefCreator` を削除した。追加した行は無い。残る規則は変わっていない
- **firestore.indexes.json**: `steps.teamId` の上書き設定を削除した
- **検査スクリプト**: `check-step-comment-rules.mjs` を削除した。`check-role-rules.mjs` から、旧タスク・ブリーフ・工程の部分を外した。`check-task-item-rules.mjs` に、旧コレクションが読めないこと（AC-39）の確認を足した
- **仕様に無い削除**: `discord/teamContext.ts` の `memberLabelFn` を消した。使っていたのは消した旧ブリーフのコードだけで、使う所が無くなったため
- **ドキュメント**:
  - 正本 `基本設計書.md` の 1 語を変えた（`tasks` を `taskItems` に）
  - 変更仕様 `task-items-migration.md` の AC-36 の 1 行を直した（下記）
- **テスト**:
  - 旧コードだけを確かめていたテストを削除した（`discordSummary.test.ts`、`taskItemDigest.test.ts` の旧ブリーフのケース 1 件）
  - `assignedTasks.test.ts` の期待値を新タスクだけに変えた

## 二次レビュー結果まとめ

- **最終セットの結論**: 一次は PR 全体（develop 取り込み後の `c7c0107`）を確かめた。内容は次のとおり
  - 取り込みで C2 のコードが変わっていないこと
  - AC-36〜AC-40・AC-44
  - `pnpm verify`（ユニット 868 件）
  - rules の検査 4 本
  - Emulator のテスト 30 件（移行スクリプトのテストを含む）
  - 移行スクリプトが、消したコードに依らないこと

  二次は、差分が取り込みで変わっていないことと、ツリー全体の AC-36 の検索を自分でも確かめ、一次の結論を妥当とした。CI（Lint・TypeScript、Unit、E2E smoke、E2E emulator）は `c7c0107` ですべて pass した
- **二次が不適切と判定した一次の指摘**: 1 回目のセット（`e94c320`）で 2 点
  - 変更仕様の AC-36 と AC-39 の食い違いを「仕様確認要」に留めていた。AGENTS.md の「仕様と実装の食い違い」に当たるため、要修正とした
  - 削除したテスト（旧ブリーフのケース）の評価が抜けていた

  2 点とも、次のセット以降で解消した
- **別 Issue に切り出した指摘**: #320 Security Rules 自己チェック（check-*-rules.mjs）が CI で実行されていない（この PR で分かったことを追記した）

| セット | 範囲 | 一次判定 | 二次判定 | 主な指摘・判断 |
| ------ | ---- | -------- | -------- | -------------- |
| 1 | C2 の差分（e94c320） | pass | fail | AC-36 の食い違いを要修正にすべき。旧ブリーフのテストの削除を評価していない |
| 2 | AC-36 の修正（712ca1f） | fail | — | 除外が `tests/` の移行テストに掛かっていない（F1） |
| 3 | F1 の修正（10e7d3b） | pass | — | 移行テスト 2 本を除外に明記 |
| 最終 | PR 全体（c7c0107） | pass | pass | 要修正 0 件。R1・R3 は下記 |

## 人が確認すべき点

**デプロイのときに人が行う操作**（変更仕様のリリースの流れの 4）

- Functions: CLI が旧関数の削除を確かめる。削除を選ぶ。対象は次のとおり
  - `createTask`・`deleteTask`・`deleteCompletedTasks`
  - `briefDigest`
  - 旧ブリーフのトリガー
  - 旧タスクの通知
- 索引: `steps.teamId` の上書き設定の削除を確かめられる。削除を選ぶ
- rules: 画面の変更（C1）より先に出さない。C1・移行スクリプト（A）と同じリリースで出す。出した後に移行を流す
  - 移行は Admin SDK なので、rules を消した後でも動く

**rules を出した後のデータ**

- クライアントからは、旧 `tasks`・`briefs`・`steps` を読み書きできない。ただし旧データそのものは消さない
- 旧データは、次のリリースで削除スクリプトを使って消す（別 Issue）
- 旧データが残るため、戻し方 B（移行だけをやり直す）が使える

**戻し方との関係**

- 戻し方 A（リリースごと戻す）: `v0.2.3` のタグの rules・索引・Functions を出し直す。この PR で消した規則・関数・索引も、それで戻る
- 戻し方 B: Admin SDK だけを使うため、この PR の削除の影響を受けない

**変更仕様の AC-36 をこの PR の中で直した**

- AC-36 は「旧コレクションのパスが 0 件」と書いていた。一方、AC-39 の確認と移行スクリプトのテストには、そのパスが要る
- そこで、検索から除くものを明記した: 移行スクリプト（`scripts/migrate-task-items/`）、そのテスト 2 本、`check-task-item-rules.mjs` の AC-39 の確認
- 意図（旧コレクションを参照するコードを残さない）は変えていない。AC-39 も変えていない

**仕様に無い削除**

- `memberLabelFn` を消した。使っていたのは消した旧ブリーフのコードだけ
- 同じ所で使う `formatMemberMention` は残り、新タスクの Discord 同期が使う

**残した課題**

- R1（推奨）: 残る `diffCalendarDaysJst`（`functions/src/discord/dates.ts`）を直接確かめるテストが無くなった
  - 消したのは、旧ブリーフの要約のテストファイルの中にあった確認
  - JST の暦日の差が崩れる改変は、`taskItemDigest.test.ts` の AC-99 で落ちることを確かめた
  - `tests/unit/discord/dates.test.ts` へ移すかは任意
- R3（範囲外、#320）: rules の検査（`check-*-rules.mjs`）と Emulator のテスト（`tests/emulator/*`）は CI で流れない
  - AC-39 の確認は、手で流したときだけ効く
  - 1 つの Emulator で続けて流すと落ちる件も #320 に書いた
- `LIGHT_PLAN_LIMITS.monthlyTasks` は残した（#319「LIGHT プランのタスク作成数の上限に新タスクを数えるか決める」で決める）

**画面の変更**: 無い（Functions・rules・索引・検査スクリプト・仕様書だけ）

**未確認**

- 本番へのデプロイでの動き（旧関数・索引の削除の確認画面、rules の反映）は確かめていない
- E2E emulator は手元で流していない。CI の結果で確かめた
