# 最終レポート

## 変更の概要

Issue #303 の決定に合わせて、E2E テストの置き場所の規約を直した。ドキュメントだけの変更（4 ファイル・5 行）。

- AGENTS.md: 「UI 変更は smoke で通る spec」を、「未認証で確かめられる変更は smoke プロジェクト、ログイン後の画面の変更は emulator プロジェクト（`playwright.config.ts` の `testMatch` に足す）。emulator は CI で実行されないので、ローカルで `pnpm test:e2e:emulator` を流した結果を PR に書く」に改めた
- 同じ規約を写している `.agents/agents/implementer.md`・`.agents/skills/regression-check/SKILL.md`・`.agents/skills/lint-from-findings/SKILL.md` を AGENTS.md に揃えた。lint-from-findings では、emulator の spec は CI で動かず機械検査にならないので、ユニットテストで書けるならそちらを選ぶ、とした
- ci.yml・playwright.config.ts・tests/e2e は変えていない。アプリの画面とコードの変更もない

## 二次レビュー結果まとめ

- 最終セットの結論: 一次（code-reviewer）は受入条件 (A) 規約を未認証→smoke・ログイン後→emulator に合わせる、(B) ci.yml を変えない、(C) 写しを揃える、のそれぞれについて実態と突き合わせた。smoke の 7 spec はどれもサインインせず、サインインする 8 spec はすべて emulator の `testMatch` にあり、未登録の spec はない。CI は smoke だけを実行し（ci.yml:65）、package.json:26 に emulator 用のスクリプトがある。旧規約の写しも残っていない。二次（review-auditor）は同じ点を検索し直して一致を確かめ、pass とした
- 二次が不適切と判定した一次の指摘: なし。一次が対象外とした `docs/変更仕様/comment-policy.md` の AC-33（smoke だけを挙げている）は、過去の変更単位の受入条件で規約の写しではないため書き換えない、という判断を二次も妥当とした
- 別 Issue に切り出した指摘: なし

| セット | 範囲 | 一次判定 | 二次判定 | 主な指摘・判断 |
| ------ | ---- | -------- | -------- | -------------- |
| 1（最終） | full | 合格（要修正 0） | pass | 規約の記述と playwright.config.ts・ci.yml・package.json・tests/e2e の実態が一致。写しの漏れなし。CI（Lint & TypeScript / Unit Tests / E2E smoke）は全件 pass |

## 人が確認すべき点

- ログイン後の画面の E2E は CI で実行されず、実装者がローカルで流した結果を PR に書くことに頼る運用になる。Issue #303 で決めた方針どおりだが、この記載が抜けた PR をレビューで止められるかは運用で見ていく必要がある
