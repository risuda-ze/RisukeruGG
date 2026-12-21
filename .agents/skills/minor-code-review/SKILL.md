---
name: minor-code-review
description: マイナーバージョンアップ（v0.n）の前に、コード全体を範囲ごとに分けてバグとセキュリティリスクをレビューし、指摘を Issue に起票するときに使う。引数に対象バージョン（例 v0.3）を渡す。観点は reference/viewpoints.md、起票形式は reference/issue-format.md にある。
---

# minor-code-review

対象は `origin/develop` の HEAD のコード全体。コードは変更しない（直さずに起票する）。リリースを止める重大度の基準は定めない。重大度は対応の優先順位付けにだけ使う。

## 1. 準備

1. 作業ツリーに未コミットの変更が無いことを確かめ、`git fetch origin && git switch -c minor-review/<バージョン> origin/develop` で最新の develop から作業ブランチを切る。`develop` は checkout しない（worktree では別の作業ツリーが使っていて失敗する）。detached HEAD にもしない（`file-issue.mjs` が現在のブランチ名を記録する）。`git rev-parse HEAD` の SHA を控える（Issue 本文に書く）
2. `pnpm audit --prod`（workspace なので `functions` も含む）と、`workers/<名前>/` ごとに `npm audit --omit=dev` を実行する。high 以上を「設定・依存関係」単位の指摘にする

## 2. 範囲の分割

1 単位 = 下表の 1 行。テスト・開発用スクリプト（`tests/`・`scripts/`）と生成物（`node_modules`・`.next`・`functions/lib`）は対象外。1 単位が 2,500 行（`find <パス> -type f | xargs cat | wc -l`）を超えたらサブディレクトリで分ける。表に無いディレクトリ・ファイルが増えていたら、近い行に足して扱う。単位表を作ったら `src/`・`src/app/`・`src/components/`・`functions/src/`・`workers/` の `ls` と突き合わせ、どの単位にも入らないファイルが無いことを確かめる。

| 種別             | 単位                                                                                                                                                                                                                                                                            | 一覧の出し方                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Rules            | `firestore.rules`・`storage.rules`・`firestore.indexes.json` で 1 単位                                                                                                                                                                                                          | 固定                                               |
| Functions        | `functions/src/<機能>/` ごと。`functions/src/lib/` と `index.ts` で 1 単位                                                                                                                                                                                                      | `ls -d functions/src/*/`                           |
| API ルート       | `src/app/api/<機能>/` ごと。`src/proxy.ts` もここで 1 単位                                                                                                                                                                                                                      | `ls -d src/app/api/*/`                             |
| 画面             | `src/app/(protected)/<画面>/` と対応する `src/components/<名前>/` で 1 単位。対応は同名、名前が違うものは `collabs`↔`collab`・`chat`↔`ai`・`schedule`↔`calendar`                                                                                                                | `ls -d "src/app/(protected)"/*/ src/components/*/` |
| 認証・アプリ外枠 | `src/app/layout.tsx`・`src/app/(protected)/layout.tsx`（認証ガード）・`src/components/` 直下のファイル（`AuthProvider.tsx`・`BetaGate.tsx`・`ThemeProvider.tsx`・`AnalyticsListener.tsx` など）で 1 単位                                                                        | `ls -p src/components \| grep -v /`                |
| 公開ページ       | `src/app/` 直下の `layout.tsx` 以外のファイル（`page.tsx`・`not-found.tsx`・`robots.ts`・`sitemap.ts` など）と、`api`・`(protected)` 以外の `src/app/*/`（`(auth)`・`collab`・`terms`・`privacy-policy`・`tokushoho`・`release-notes`・`design-preview` など）をまとめて 1 単位 | `ls -p src/app`                                    |
| クライアント共通 | `src/lib/<機能>/` ごと。`src/lib/*.ts`・`src/stores/`・`src/hooks/`・`src/types/`・`src/instrumentation*.ts`・`src/sentry.*.config.ts` で 1 単位                                                                                                                                | `ls -d src/lib/*/`                                 |
| 共通 UI          | 画面に対応しない `src/components/<名前>/`（`ui`・`layout` など）ごと                                                                                                                                                                                                            | 画面の対応付けの残り                               |
| Workers          | `workers/<名前>/` ごと                                                                                                                                                                                                                                                          | `ls -d workers/*/`                                 |
| 設定・依存関係   | `next.config.ts`・`firebase.json`・`.github/workflows/`・`package.json`・`functions/package.json`・準備 2 の結果                                                                                                                                                                | 固定                                               |

単位の一覧を表にし、以降は単位ごとに 状態（未着手 / 完了）と指摘件数を記入していく。

## 3. 単位ごとのレビュー

1. 単位内のファイルを全行読む。外から呼ばれる関数は呼び出し元を grep し、単位の外との受け渡し（Rules と Functions、クライアントと API ルート）も確かめる
2. `reference/viewpoints.md` の観点を上から順にすべて当てる
3. 指摘は `reference/issue-format.md` の指摘表の 1 行にする。根拠（ファイル:行と、なぜ問題か）を必ず付ける。実際に起きるか確かめきれないものは 現象 に「要確認:」を付ける
4. 同じ原因が複数の箇所にあるものは 1 件にまとめ、該当箇所を全部並べる（症状ごとに分けない）

### 並列化

単位が多いときは、メインスレッドが下位エージェント（汎用、読み取りのみ）に 1 単位ずつ渡してよい。新しいエージェント定義は作らない。渡すもの: 単位のパス、`reference/viewpoints.md`、指摘表の形式、「起票しない・コードを変えない・指摘表だけ返す」。起票は重複を避けるため、メインスレッドが全単位の結果をまとめてから行う。

## 4. 起票

1. 全単位の指摘表を合わせ、単位をまたいで同じ原因のものを 1 件にまとめる
2. 1 件ごとに `reference/issue-format.md` の手順で既存 Issue を確認し、`node scripts/agent/file-issue.mjs` で起票する（分類 バグ は `--kind bug`、それ以外は `--kind task`）
3. 悪用できるセキュリティ指摘（重大度 高 の セキュリティ）は公開 Issue にしない（リポジトリは公開）。起票せず、結果報告の「未起票」にユーザーへ渡す

## 5. 結果報告

ユーザーに返す。

- 対象: バージョン・develop の SHA
- 単位表: 単位 / 状態 / 指摘件数
- 起票した Issue: URL・分類・重大度（新規 / 既存に追記 の別）
- 未起票: 公開しなかったセキュリティ指摘と、既存 Issue があり起票しなかったもの（「既存 #<番号>」）
