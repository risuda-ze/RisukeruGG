# RisukeruGG

配信者向けのタスク管理・スケジュール管理アプリ「RisukeruGG」を開発する。

次のファイルは、必要なときに必要な分だけ読む。

- 技術スタック・構成: `docs/仕様・計画/基本設計書.md`
- セットアップ・コマンド: `docs/開発手順書.md`
- エージェント定義・スキルを変更する規約: `.agents/README.md`

## 開発フロー

1. 作業開始: orchestrator が指示を受け、lane-owner に割り振る（起動方法は `.agents/agents/orchestrator.md`）
2. 仕様変更: 仕様が変わるときだけ、spec-author が仕様だけの PR を作る → レビューセット → マージ
3. 実装: implementer が実装 PR を作る → レビューセット → 最終レポート → 共通指摘の記録 → マージ
4. リリース: 「リリースの準備」の指示で release-prep スキルを使う

## レビューセット

- 一次レビュー（spec-reviewer / code-reviewer）と二次レビュー（review-auditor）で 1 セット
- PR を作る・レビューする・マージする前に `.agents/skills/review-rules/SKILL.md` を読む

## Git運用

### マージ権限

- orchestratorがマージできるPR:
  - 仕様 PR
  - `bug` ラベル付き Issue への対応 PR
- 人間がマージするPR:
  - orchestratorがマージできるPR以外の実装 PR
  - リリースの PR

### ブランチ

- `develop` から `feature/` ブランチを切る
- push前に`develop`でリベースを行う
  - 例外: 手順が「マージで取り込む」と定める push 済みの PR は、`origin/develop` をマージで取り込む（レビュー済みのコミットを変えないため）

## PR規約

- 関連する Issue を Development に入れる
- レビュー結果は `node scripts/agent/post-review.mjs`、最終レポートは `node scripts/agent/publish-report.mjs` で投稿する
- スクリーンショットなどの素材は `review-artifacts/pr-<番号>/`（git 管理外）に置く

## コマンド

```bash
pnpm verify                          # push 前検証。hook と CI が使う
pnpm vitest run <テストファイル>      # 単一ファイルのテスト
node scripts/agent/dev-up.mjs        # 環境確認と dev サーバー起動
node scripts/agent/file-issue.mjs    # 範囲外の課題の起票（file-issue スキル）
```

## ドキュメントについて

- 仕様書/用語 : `docs/仕様・計画/*`、`docs/共通用語/共通用語.md`
- 変更仕様・実装計画: `docs/変更仕様/*`
- 仕様書には今の仕様だけを書く。次は変更仕様か Issue・PR に書く
  - Issue・PR の番号と URL
  - 経緯（「2026-12 改定」「旧仕様では〜」など）

## コーディング規約

- コメントは日本語で記述する
- 外部入力は zod で検証してから型付けする
- Firestore の型は `src/types/` の既存定義を使う
- 日時は JST 基準（NFR-010）、演算は date-fns

| 内容                     | 場所                               |
| ------------------------ | ---------------------------------- |
| ページ                   | `src/app/`                         |
| UI                       | `src/components/`                  |
| 状態（zustand）          | `src/stores/`                      |
| 副作用のないロジック     | `src/lib/`                         |
| 共有 hooks               | `src/hooks/`                       |
| 型                       | `src/types/`                       |
| サーバー処理             | `functions/src/<機能>/`            |
| ユニットテスト           | `tests/unit/<機能>/<対象>.test.ts` |
| E2E（UI を変えたら必須） | `tests/e2e/`                       |

- ユニットテストの Firebase は `tests/unit/setup.ts` の方式でモックする
- E2E は `playwright.config.ts` の `testMatch` にも足す。未認証の画面は smoke、ログイン後の画面は emulator

## アンチパターン

- XY 問題
- stringly typed
- change-detector test
- 車輪の再発明

## コードを書くとき

- シンプルさを何よりも優先する。
- 分岐・状態・ルールは追加せず、既存のものを削減して解決する。追加するのは削減で解決できないときだけにする。ルールを追加するなら、リンター (`.editorconfig` の `dotnet_diagnostic`) で強制できるものはリンターで設定する。
- 挙動を変えるために、症状の出た入力の形 (英字だけ・読みがすべてひらがな・文節が 2 つ以上) を並べた条件の `if` を足さない。その入力で誤った結果を出している処理を直す。
- 同じ機能に複数の経路を作らない。
- 不具合の原因のある構造の整理は、利用者から見える動きを変えず、1 つの機能の中ならそのまま PR にしてよい。

### コメント

既存のコメントがこの決まりに合っていなければ、模倣せずにこの決まりで書く。

コードから読めないことは、必ずコメントに書く。数値・分岐・順序には、たいてい読めないことがある (なぜその値か・どの入力のためか)。

- ファイルに決まりを入れるときは、そのファイルのコメントに理由も書く。
- ワークアラウンドには `ワークアラウンド:` を付ける。利用者から見える設定や機能は、ワークアラウンドでも、無くすときは「機能を無くすとき」に従う。
- コードを削除したら、そのコードに言及したコメントも削除する。「〜はもう無い」とだけ書いたコメントに置き換えない。
- Issue 番号は、不具合を修正したコードにだけ書く。機能を追加したコードには書かない。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
