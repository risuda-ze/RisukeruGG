# 最終レポート

## 概要

エージェント用の guard hook（`.agents/hooks/guard.mjs`）は、保護ブランチ（main / develop）への push を拒否します。従来はブランチ名の直後が空白か行末の形しか判定しておらず、`(… origin main)`・`echo $(… origin main)`・`… origin main>/dev/null`・`… HEAD:develop)` のように括弧やリダイレクトが続く形は、保護ブランチの判定を通り抜けていました（Issue #300）。

この PR では判定を「ブランチ名の直後がブランチ名に使える文字（英数字・`_` `.` `/` `-`）以外か行末」に広げました。`feature/main-menu`・`main-menu`・`develop.v2` のような名前は、これまでどおり拒否しません。あわせて、guard の拒否条件を説明している `.agents/skills/final-report/SKILL.md` の表の記述も新しい条件に合わせました。

変更ファイル: `.agents/hooks/guard.mjs`（正規表現 1 か所とコメント）、`tests/unit/agent/guard.test.ts`（拒否する 6 入力・拒否しない 4 入力のテスト）、`.agents/skills/final-report/SKILL.md`（説明 1 行）

## 二次レビュー結果まとめ

- 最終セットの結論: 一次は受入条件 (1)（Issue の表の入力を拒否する）・(2)（`feature/main-menu` などを誤って拒否しない）・(3)（ユニットテストで確かめる）を、変更前と変更後の guard に同じ 22 入力を与える比較と、追加したユニットテストで確認しました。さらに SKILL.md の記述と guard の判定条件を突き合わせています。二次はこれらが実際のコードと一致することを確かめ、pass と判定しました。CI（Lint & TypeScript / Unit Tests / E2E smoke）はすべて pass です
- 二次が不適切と判定した一次の指摘: なし。最初のセットでは、一次が SKILL.md の説明との同期を確認していなかったため、確認漏れとして二次が fail にしました。2 回目のセットで修正され、解消を確認しています
- 別 Issue に切り出した指摘: #352 guard.mjs の main / develop への push 拒否が、引用符付きや refs/heads/ 付きの形を通す

| セット | 範囲 | 一次判定 | 二次判定 | 主な指摘・判断 |
| ------ | ---- | -------- | -------- | -------------- |
| 1（a0283dc） | 全体 | pass | fail | 一次の指摘 F-1・F-2 は妥当。SKILL.md の guard 説明が旧条件のままである点の確認漏れ（G-1）で fail |
| 2（762e444、最終） | 全体 | pass | pass | G-1 は SKILL.md の 1 行修正で解消。F-3（表の閉じ括弧の後ろに余分な半角空白がある、見た目のみ）は推奨止まり |

## 人が確認すべき点

- 拒否する範囲が広がった影響（F-1）: `… origin main:feature/x` のようにローカルの main を別名で push する形や、`main+x`・`main@x` のような名前も新たに拒否されます。拒否側に倒れる変化で、エージェントの通常の運用（feature/* を同名で push する）には当たらないため、この PR ではそのままにしています。このような形を使う運用があれば見直しが必要です
- 引き続き通る形（#352）: push 先を `"main"`・`refs/heads/main` と書く形は、変更前と同じく guard では止まりません。最終的には GitHub の ruleset が止める前提です
- SKILL.md の表の余分な半角空白（F-3）は直していません。表示上の問題だけです
