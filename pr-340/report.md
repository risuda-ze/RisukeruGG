# 最終レポート

## 変更の概要

ログイン後の画面の E2E（Playwright の emulator プロジェクト）を、CI で Firebase Emulator を起動して実行するようにした。あわせてテスト規約を「未認証の画面は smoke、ログイン後の画面は emulator。どちらも CI で実行する」に改めた。アプリの画面とコードの変更はない。

- `.github/workflows/ci.yml`: `E2E Tests (Playwright / emulator)` job を追加。プロジェクト ID `demo-risukeru` の Emulator を起動し、シード投入のあとで emulator プロジェクトの spec を流す。実 Firebase と GitHub の Secrets には接続しない。Functions の `defineSecret` にはダミー値を与える（対象の spec は Discord・メール・Stripe を通らない）
- `playwright.config.ts`: CI では、リトライで通ったテスト（flaky）も失敗にする（`failOnFlakyTests`）。既存の smoke job にも効く
- AGENTS.md と、同じ規約を写している implementer・regression-check・lint-from-findings の記述を揃えた
- Issue #303 の決定は「CI で Emulator を動かすのは #296・#304 の解消後に検討」だった。両 Issue が close 済みのため、ユーザーの指示で CI での実行まで入れ、#303 に決定の更新を記録した

## 二次レビュー結果まとめ

- 最終セットの結論: 一次（code-reviewer）は受入条件 (A) emulator の spec が CI で実行され、実 Firebase・Secrets に依存しない、(B) flaky が CI で失敗になる、(C) 規約の記述が実態と一致する、(D) #303 の決定と一致する、のそれぞれを確かめた。CI の実行件数とローカルの一覧が 40 件で一致した。一時 spec で、flaky のとき CI では終了コード 1、ローカルでは 0 になることも確かめた。旧記述の残りもない。二次（review-auditor）は差分・Issue・PR 本文を見直して一致を確かめ、pass とした
- 二次が不適切と判定した一次の指摘: なし。前のセットの一次指摘 F1（#303 の決定と PR のタイトル・本文が実装と食い違う）も、二次は妥当と判定した。#303 へのコメントと PR 本文の更新で解消した
- 別 Issue に切り出した指摘: なし

| セット | 範囲 | 一次判定 | 二次判定 | 主な指摘・判断 |
| ------ | ---- | -------- | -------- | -------------- |
| 1（5fc2a5f、規約のみの変更） | full | 合格 | pass | 規約と設定の実態が一致。その後 CI 実行を上乗せしたため、内容が変わった |
| 2（d2dab07） | full | 要修正 1 | pass | F1: #303 の決定と PR のタイトル・本文が CI 実行の実装と食い違う |
| 3（d2dab07、最終） | full | 合格 | pass | F1 の解消を確認。規約・ci.yml・playwright.config.ts・#303・PR 本文の 5 つが一致 |

## lint / E2E 定義の変更

| 変更 | 内容 | 理由（finding Issue など） |
| ---- | ---- | -------------------------- |
| ci.yml に `E2E Tests (Playwright / emulator)` job を追加 | Emulator を起動し、シード投入後に emulator プロジェクトを実行する。Java と Emulator 本体はキャッシュする | #303（ログイン後の画面の E2E が CI で実行されていなかった） |
| playwright.config.ts に `failOnFlakyTests: !!process.env.CI` | CI ではリトライで通ったテストも失敗にする。ローカルは従来どおり | 不安定をリトライで隠さない（AGENTS.md の負債ゼロ基準） |

- 違反したときの出力例: 1 回目だけ失敗する一時 spec を CI=1 で実行すると、結果が「1 flaky」となり終了コード 1 で終わった（確認後に spec は削除）
- 既存の spec の状況: emulator の 9 spec・40 tests は CI で全件 pass（flaky 0）。修正が要った spec はない
- CI の実行時間: 新しい job は約 4 分（run 46524258176 で 22:09:56〜22:13:59）。他の job と並列に動くため、CI 全体の待ち時間は smoke の約 1 分半から約 4 分に延びる。Emulator 本体のキャッシュは初回ミスで保存済みのため、次回からはダウンロード分が縮む見込み
- 必須チェックへの影響: この PR では必須チェックを変えていない。新しい job が落ちても、現状ではマージは止まらない

## 人が確認すべき点

- develop の必須チェック（branch protection）への `E2E Tests (Playwright / emulator)` の追加は、ユーザーの手作業になる（PR 本文の「マージ前後の作業（人）」）。追加するまでは、この job が落ちてもマージを止められない。安定を確かめてから追加する方針
- `failOnFlakyTests` で、CI の smoke と emulator のどちらでも、リトライで通ったテストが失敗扱いになる。以後 CI が flaky で落ちたら、再実行で通すのではなく Issue にして直す運用になる
