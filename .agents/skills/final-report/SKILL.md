---
name: final-report
description: 最終レビューセット合格後に、人間がマージ内容を確認するための Markdown レポート（二次レビュー結果のまとめ・画面のスクリーンショット・lint/E2E 定義の変更レポート）を書いて投稿するときに使う。
---

# final-report

読み手は PR を詳しく追っていない人間。エージェント間のやり取りではなく「何が変わり、何を確認済みで、人が見るべき点はどこか」を書く。

## 材料の集め方

- レビュー経緯: `gh pr view <番号> --comments` の全セットの一次・二次コメント
- 変更ファイル: `gh pr diff <番号> --name-only`
- スクリーンショット: code-reviewer が `review-artifacts/pr-<番号>/` に保存したもの。足りなければ報告せず lane-owner に差し戻す
- 公開されるのは `report.md` と画像だけ（リポジトリは公開）。同じディレクトリのログや確認用スクリプトは `review-reports` ブランチに置かれないので、本文からリンクしない。本文にプライベート IP・ユーザーのホームのパス・メールアドレス・鍵があると、スクリプトが投稿を拒否する。パスを説明するときは名前を `<名前>` の形で書く。画像は検査されないので、URL バーや端末の情報が写っていないことを自分で確かめる
- 定義の変更: `gh pr diff <番号> -- eslint.config.mjs eslint-rules tests/e2e playwright.config.ts .github`

## 手順

1. レポート本文を `reference/template.md` の形式で書く。画像は `review-artifacts/pr-<番号>/` にあるファイル名で参照する（`![変更後](after-tasks.png)`）
2. 本文を Bash ツールのヒアドキュメントで渡して投稿する。スクリプトが本文を `review-artifacts/pr-<番号>/report.md` に保存する（サブエージェントは Write ツールで `report.md` を作れない）

   ```bash
   node scripts/agent/publish-report.mjs --sha <SHA> --dir review-artifacts/pr-<番号> --stdin <<'EOF'
   # 最終レポート
   ...
   EOF
   ```

   - 区切り語は引用符で囲む（`<<'EOF'`）。囲まないと本文中の `$` やバッククォートがシェルに展開される
   - 本文に `EOF` だけの行を書かない（そこで本文が終わる）
   - PowerShell ツールでは渡さない（ヒアドキュメントを使えない）

   guard hook はヒアドキュメントの本文をコマンドとして判定しない。本文に `gh pr merge`・`git push` などのコマンドをそのまま書いてよい。判定するのは本文の外（スクリプトを起動する行と、終端行より後ろの行）。
   - review マーカー（`<!-- review:` で始まるコメント）は本文に書かない。gh に渡す本文にあると guard hook が拒否する。このスクリプトに渡す本文では拒否されないが、スクリプトが PR コメントから取り除く
   - guard hook に拒否されたら、表示された理由に当たる記述を直して再実行する。迂回しない（別のスクリプトやファイルを経由して渡す、など）

   画面に影響する変更なのに「画面の変更」節や画像がない、定義ファイルを変えたのに「lint / E2E 定義の変更」節がない場合は、スクリプトが投稿を拒否する
