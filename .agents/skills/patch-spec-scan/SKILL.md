---
name: patch-spec-scan
description: パッチバージョンアップ時に、正本仕様（docs/仕様・計画/* と docs/共通用語/共通用語.md）を一斉走査し、仕様書内の不統一・規約違反・仕様書とコードの不一致を検出して Issue に起票するときに使う。観点は reference/viewpoints.md、起票形式は reference/issue-format.md にある。
---

# patch-spec-scan

仕様もコードも直さない。検出と起票だけを行う。

## 準備

1. `git fetch origin && git switch -c spec-scan/<次のバージョン> origin/develop` で走査対象を固定し、`git rev-parse HEAD` を記録する（Issue 本文に書く。ブランチ名は file-issue が発見元として付ける）
2. `reference/viewpoints.md` の「機械検査」を先に実行し、ヒットを指摘候補に入れる

## 走査単位

1 単位 = 1 エージェント（Agent ツールで並列に起動してよい）。各単位は単位内のファイルと `docs/共通用語/共通用語.md` をすべて読み、`reference/viewpoints.md` の S・R・C を上から順に確認する。

| 単位                | 対象                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| カテゴリ（12 単位） | `docs/仕様・計画/<カテゴリ>/` の README・requirements・model・flows。カテゴリは `ls docs/仕様・計画` のディレクトリ |
| 横断                | `docs/仕様・計画/` 直下の `基本設計書.md`・`画面遷移.md`・`事業計画.md` と `docs/共通用語/共通用語.md`              |
| 境界                | 各カテゴリ README の「他カテゴリとの境界」と、そこから参照する相手側の節。全単位の結果がそろってから行う            |

各単位は指摘候補ごとに、分類と観点番号・該当箇所と引用・現象・根拠・影響・想定対応・確認していないこと（推測した部分、動かしていない条件）を返す。根拠（行の引用、コード位置）を示せない候補は捨てる。

## 起票

1. 候補をまとめ、同じ現象（同じ事柄の食い違いが複数ファイルにあるもの）は 1 件にする
2. `gh issue list --state open --limit 1000` で open Issue の一覧を取り、タイトルで照合する。似たタイトルは `gh issue view <番号>` で本文を開き、同じ内容なら起票しない
   - `--search`・`--label` などの絞り込みは付けない。検索 API に切り替わり、作成直後の Issue を見落とすことがある
   - 取れた件数が `--limit` と同じなら、増やして取り直す
3. 1 件ずつ本文を一時ファイルに書き、`node scripts/agent/file-issue.mjs --kind task|bug --title "<タイトル>" --body-file <本文> --priority 高|中|低 --reason "<理由>" [--label <ラベル>]` で起票する（file-issue スキル）。`--kind`・ラベル・本文の見出しは `reference/issue-format.md` に従う
4. 起票した URL を分類ごとに並べて報告する。0 件なら「指摘なし」と走査した SHA を報告する
