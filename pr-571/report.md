# 最終レポート

## 変更内容

マイルストーン名を指定して、配下の open Issue を Issue 単位の PR（base `develop`）として処理する手順を、新規 skill `milestone-batch` として定義した。orchestrator の入力にマイルストーン名を追加し、この skill を参照させた。ドキュメント（エージェント定義・skill）だけの変更で、アプリのコードと画面は変わらない。

- `.agents/skills/milestone-batch/SKILL.md`（新規）: 取得 → 仕分け（要判断・重複・解決済みを除外）→ 同じファイルを触らないレーンに分割 → レーンごとに Agent ツールで orchestrator を worktree 分離で並行起動 → Issue 単位 PR → 結果一覧
- `.agents/skills/milestone-batch/reference/result-list.md`（新規）: 結果一覧の分類（完了・失敗・スキップ・要判断・重複・解決済み）と、それぞれに書く内容
- `.agents/agents/orchestrator.md`: 入力にマイルストーン名、skills に milestone-batch を追加

## 二次レビュー結果まとめ

- 最終セットの結論: 一次は受入条件 AC-1〜AC-5 ごとの手動確認（T-1〜T-10）、v0.2.5 の実運用との一致、orchestrator.md の手順（`origin/develop` からブランチを切る）との整合、skill の配置・frontmatter を既存 skill と照合、CI 全件 pass を確認して合格とした。二次はこれらを実ファイルの行と照合し、妥当と判定した。ドキュメントだけの変更なのでアプリは起動していない
- 二次が不適切と判定した一次の指摘: なし
- 別 Issue に切り出した指摘: #572 サブエージェントとして起動した orchestrator で PR のマージが拒否され bug PR が自動マージされない

| セット | 範囲 | 一次判定 | 二次判定 | 主な指摘・判断 |
| ------ | ---- | -------- | -------- | -------------- |
| 1 | full | 要修正 | pass | F-1: レーンの起動を `claude --agent` の別セッションとしており、起動主体・worktree の作り方・work-report の回収手段が無く、実運用（Agent ツールで worktree 分離起動）とも違う。F-2: マージ拒否の原因を guard hook と断定していたが、guard は orchestrator に許可しており事実と違う。N-2 は #572 に起票 |
| 2 | delta | 合格 | pass | F-1・F-2・N-1 の解消を確認 |
| 3 | full（最終） | 合格 | pass | 修正の積み重ねによる不整合なし。推奨 N-1（仕様 PR のマージ拒否も明記）を挙げたが要修正にはしない |

## 人が確認すべき点

- orchestrator.md の description は「`claude --agent` でメインスレッドとして起動する」のままで、この skill がレーンを Agent ツールのサブエージェントとして起動することと食い違う。また、レーンで PR のマージが拒否される原因は特定できていない（guard hook は orchestrator にマージを許可している）。どちらも #572 で扱う
- 推奨 N-1 は未反映。レーンへの注意はマージが拒否されうる対象として「bug ラベル付き Issue の PR」だけを挙げており、仕様 PR は書いていない。仕様 PR のマージが拒否されたときも、手順 5 の「失敗はスキップして理由を記録」と結果一覧の「人間に依頼すること」で扱える
- #558 も `.agents/agents/orchestrator.md` を変更している（別の行）。先にどちらかがマージされたら、もう一方はリベースが要る
- skill を実際に起動して、マイルストーンの一括処理を最後まで動かす確認はしていない。確認は記述と v0.2.5 の実運用との照合だけ
