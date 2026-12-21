# リリース作業の自動化 変更仕様

**作成日**: 2026-12-18
**状態**: 仕様のみ（Issue #380、親 #374）。未決事項はすべて決定済み
**正本**: [platform/requirements.md](../仕様・計画/platform/requirements.md)（PF-004・PF-010・PF-011・PF-023〜PF-025）、[platform/flows.md](../仕様・計画/platform/flows.md)「リリース準備フロー」「リリースフロー」

## 変更名

開発者の指示 1 回で、リリース準備 PR（`version` の更新と原稿）・リリース PR（`develop` → `main`）・パッチノートを揃える。

## 目的

開発者（運営）がリリースのたびに手で行っている、変更の洗い出し・`version` の更新・原稿の作成・リリース PR の作成を AI と CI に移す。開発者はパッチノートでパッチバージョンごとの変更内容を確認し、`main` へのマージだけを行う。

## 対象範囲

- 含む:
  - 前回のリリース以降にマージされた PR の一覧を出すスクリプト `scripts/agent/release-prep.mjs`
  - orchestrator のリリース準備の手順（バージョンの決定、リリース準備 PR、パッチノート、リリース PR）
  - `functions/package.json` の `version` を `package.json` に揃えることと、そのユニットテスト
  - `.github/workflows/release.yml` の Release 本文をリリース PR の本文に変える（下書き Release の扱いを廃止）
  - guard hook で、エージェントが `develop` → `main` の PR を作れるようにする
- 含まない:
  - リリース準備 PR・リリース PR のエージェントによるマージ（どちらも開発者がマージする。決定事項 1）
  - リリースフローのうち、Firebase へのデプロイ・キーの入れ替え・移行スクリプトの実行・片付け（手作業のまま）
  - マイナー・パッチのバージョンアップ時のレビュー（#381・#382）
  - ruleset の定義と実際のマージ方式の不一致（#527 に起票）

## 現状

| 項目                   | 事実                                                                                                                                                           |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| バージョン             | `package.json` は `0.2.4`、`functions/package.json` は `0.1.0`                                                                                                 |
| 下書き Release         | PF-010 は「`develop` へのマージごとに下書きに 1 行足す」と定めるが、下書き Release は 1 件も無い（`gh release list`）                                          |
| v0.2.4 の Release 本文 | 下書きが無かったため `--generate-notes` で作られ、リリース PR（#444）1 件だけが載っている。パッチで入った個々の PR は Release から分からない                   |
| リリース準備           | 開発者が `feature/release-v{version}` を切り、`package.json` と `src/lib/releaseNotes.ts` の 2 ファイルを変える PR を手で作っている（#315・#443）              |
| タグと公開             | `release.yml` が `main` への push でタグ `v{version}` の有無を見て、下書きを公開するか自動生成のノートで Release を作る（既に自動化済み）                      |
| マージの履歴           | `develop`・`main` とも最近のマージは squash で、タグ `v0.2.4` は `origin/develop` の祖先ではない。`git log` のマージコミットの件名から PR を拾う方式は使えない |
| エージェントの権限     | `gh api`・`gh release` は確認か拒否、`gh pr merge`・`gh workflow run` は拒否（ユーザー設定）。guard hook は `gh pr create` に `--base develop` を求める        |

## 仕様書変更箇所

- 参照: `docs/仕様・計画/platform/requirements.md` PF-004・PF-010・PF-011、`platform/flows.md`「リリースノートの原稿更新フロー」「リリースフロー」、`platform/model.md` の `ReleaseNote.body`
- 仕様変更の有無: あり。この PR で次の正本を更新した
  - `docs/仕様・計画/platform/requirements.md`: PF-004 に `functions/package.json` の `version` を同じ値にすることを追加。PF-010 を指示 1 回の準備・AI が `package.json` の現在の `version` から次の値を決める・準備済みのとき（再指示）に二重に上げず必要なときだけ上げ直す・open のリリース準備 PR を更新する・リリース準備 PR とリリース PR のマージは開発者・リリース準備 PR はレビューを経る・下書き廃止・Release 本文をリリース PR の本文にする内容に書き換え。PF-011 に `functions/package.json` との一致を追加。「リリースの自動化」節（PF-023 パッチノート（リリース準備 PR を除く・対象範囲に比較リンク）、PF-024 前回のリリース以降の定義（バージョンを上げないリリースの後の再掲）、PF-025 開発者・AI・CI の分担表）を追加
  - `docs/仕様・計画/platform/flows.md`: 「リリースノートの原稿更新フロー」を「リリース準備フロー」と「Release の公開」に置き換え。リリース準備フローに準備済み・open のリリース準備 PR があるときの扱いを追加。「リリースフロー」の 1・2・5・6・11 を新しいフローに合わせて変更し、5 にマージ前の比較リンクの確認を追加
  - `docs/仕様・計画/platform/model.md`: `ReleaseNote.body` の説明から下書きを除く
  - `docs/仕様・計画/platform/README.md`: 対象範囲から下書きを除き、リリースの準備と公開を追加
- 共通用語: `docs/共通用語/共通用語.md` に「リリース PR」「リリース準備 PR」（ブランチ名 `feature/release-v` で判定。未公開の原稿の書き換えだけの場合を含む）「パッチノート」（リリース準備 PR を除く PR の一覧）を追加

## 設計

- データモデル: Firestore は変更なし。`functions/package.json` の `version` を `package.json` と同じ値（実装時点の値）にする。`ReleaseNote` の型は変更なし
- アクセス制御: `firestore.rules` / `storage.rules` は変更なし。エージェントの権限は次のとおり
  - guard hook（`.agents/hooks/guard.mjs`）の `gh pr create` 判定: `--base develop` に加えて、`--base main` かつ `--head develop` の組だけを許す。`--base main` で `--head` が無い・`develop` 以外なら、今と同じく拒否する
  - `gh pr merge` の許可範囲（`scripts/agent/check-review.mjs`）は変えない
- インデックス: 変更なし
- 処理の流れ（正本 `flows.md`「リリース準備フロー」の実装）:
  1. 開発者が orchestrator に「リリースの準備」を指示する（バージョンの指定は任意。例「v0.3.0 でリリースの準備」）
  2. orchestrator が `node scripts/agent/release-prep.mjs` を実行する。スクリプトの動作:
     - `git fetch origin --tags` の後、`X.Y.Z` 形式のタグ `v*` のうち semver で最大のものを前回のタグとし、そのコミット時刻（`git log -1 --format=%cI`）を基準時刻にする
     - `gh pr list --base develop --state merged --search "merged:>{基準時刻を UTC の ISO 8601 にした値}" --limit 1000 --json number,title,labels,closingIssuesReferences,mergedAt,url,headRefName` で基準時刻以降に絞って取得し、`mergedAt` が基準時刻より後の PR を `mergedAt` の古い順に並べる（検索の条件で絞ったうえで、`mergedAt` でも比べ直す）。取得件数が 1000 件ちょうどなら取りこぼしの可能性があるため非 0 で終了する。1000 は GitHub の検索で取得できる件数の上限で、1 回のリリースで超える運用は想定しない
     - 上の一覧のうち `headRefName` が `feature/release-v` で始まる PR（リリース準備 PR）を `pulls[]` から除き、`prepPulls[]` に分けて出す（PF-023）
     - `gh pr list --base develop --state open --json number,headRefName,url` のうち `headRefName` が `feature/release-v` で始まるものを `openPrepPull`（`number`・`headRefName`・`url` と、`git show origin/<headRefName>:package.json` の `version`）として出す。無ければ `null`、2 件以上なら非 0 で終了する
     - `gh pr list --base main --head develop --state open --json number,url` を `openReleasePull`（無ければ `null`）として出す
     - `git diff --name-only <前回のタグ> origin/develop` のうち `firestore.rules`・`firestore.indexes.json`・`functions/` 配下・`scripts/migration-runbook.md` を「デプロイ・移行」として出す
     - 前回のタグの `version` を `tagVersion`、`origin/develop` の `package.json` の `version` を `currentVersion` として読む。`openPrepPull` があればその `version` を `currentVersion` にする（open の準備 PR の値を現在の値とみなす）。`currentVersion` が `tagVersion` より小さいときは非 0 で終了する
     - 出力は JSON 1 つ（`previousTag`・`tagVersion`・`since`・`developHead`・`currentVersion`・`pulls[]`・`prepPulls[]`・`openPrepPull`・`openReleasePull`・`deployFiles[]`）を標準出力へ。`gh`・`git` の失敗、タグが 1 つも無いときは非 0 で終了し、PR は作らない
  3. `pulls` が 0 件なら、orchestrator は PR を作らずに「リリースする変更が無い」と報告して終える
  4. バージョンの決定（PF-010、決定事項 2）: コード内（`package.json`）の現在の `version`（スクリプトの `currentVersion`）を読み、PF-010 の規則で次の `version` を決める。規則の当てはめは、一覧の PR（タイトル・ラベル・閉じた Issue）からリリースノートに載せる変更を分け、追加・変更があれば minor、修正・セキュリティだけなら patch、どちらも無ければ上げない。依存の更新・仕様だけの PR・エージェント基盤の変更は、利用者に見える変化が無ければ「載せない」に分ける。上げ幅は前回のタグからの全 PR で決めるため、次のとおり当てはめる
     - `currentVersion` = `tagVersion`（未準備）: 指示に指定があればその値、無ければ `currentVersion` から規則の上げ幅で上げた値
     - `currentVersion` > `tagVersion`（準備済み。リリース準備 PR がマージ済み、または open）: 必要な値 = 指示の指定値、無ければ `tagVersion` から規則の上げ幅で上げた値。必要な値が `currentVersion` より大きいとき（例: `0.2.5` を準備した後に追加の PR が入り `0.3.0` が要る）だけ、その値へ上げ直す。そうでなければ `currentVersion` のまま出し、`package.json` を変えない（二重に上げない）
  5. `version` か準備済みの原稿を変えるとき: orchestrator が implementer を起動し、`package.json`・`functions/package.json` の `version` と `src/lib/releaseNotes.ts` の先頭 1 件（PF-009、公開日は原稿を足す・書き換える当日の JST。決定事項 4）だけを変える。ブランチと原稿の扱いは次のとおり
     - `openPrepPull` が無い: `origin/develop` から `feature/release-v{version}` を切り（同名のブランチが origin に残っていれば `-2`・`-3` と末尾に足す）、`--base develop` でリリース準備 PR を作る。準備済み（マージ済み）なら原稿は 1 件足さず、先頭の未公開の 1 件（`version` = `currentVersion`）の `version`・`date`・本文を書き換える
     - `openPrepPull` がある: 新しいブランチ・PR を作らず、その PR のブランチ（`origin/develop` にリベースしてから）へコミットを足し、`gh pr edit --title "v{version}"` でタイトルを合わせる。原稿はそのブランチの先頭の 1 件を書き換え、`date` は更新した当日（JST）にする（PR の作成日のままにしない）。ブランチ名は作成時の `version` のまま
     - どちらも、通常のレビューセット（一次・二次・最終セット・最終レポート。一次は code-reviewer。決定事項 5）を行う。マージは開発者に依頼する（決定事項 1）
     - `version` は変えず、準備済みの原稿の本文に新しく入った変更を足すとき（例: 準備済みの patch の後に修正が 1 件増えた）も同じ扱いで、原稿の本文と `date` だけを書き換える
     - `version` も原稿も変えないとき（例: リリース準備 PR のマージだけが増えた）は、リリース準備 PR を作らない
  6. パッチノート（PF-023）を本文にして、orchestrator が `gh pr create --base main --head develop --title "v{version}"` でリリース PR を作る。バージョンを上げないときのタイトルは `release: {develop の HEAD の短い SHA}`。`openReleasePull` があれば、作らずに `gh pr edit --title <同じ規則のタイトル> --body-file` でタイトルと本文を書き換える。本文はスクラッチのファイルに書き、`--body-file` で渡す
  7. orchestrator が開発者に、リリース準備 PR とリリース PR の URL、マージの順（リリース準備 PR → リリース PR）を報告する
  8. 開発者はリリース PR のマージ前に、パッチノートの「対象範囲」の比較リンクで、対象範囲の HEAD から現在の `develop` までのコミットがリリース準備 PR のマージだけ（または 0 件）であることを確かめる（正本 `flows.md`「リリースフロー」5）。リリース準備 PR は `mergedAt` がタグのコミット時刻より前になり次回の一覧にも入らないが、PF-023 で一覧から除くため、載らないことは仕様どおり。それ以外の PR が入っていれば、再指示で 2 からやり直す
- パッチノートの書式（リリース PR の本文）:

  ```markdown
  ## 要約

  （利用者に見える変更・不具合の修正・運用に関わる変更を、箇条書きで 3〜10 行）

  ## バージョン

  v0.2.4 → v0.2.5（patch: 修正だけのため）

  ## マージされた PR（12 件）

  | PR   | タイトル                  | 閉じた Issue |
  | ---- | ------------------------- | ------------ |
  | #502 | feat(video-requests): ... | #405         |

  ## デプロイ・移行

  - functions/ に変更あり（Functions の再デプロイ）
  - 移行スクリプト: なし

  ## 対象範囲

  v0.2.4（2026-12-15T14:46:05Z）以降、develop 5960785 まで

  比較: https://github.com/risuda-ze/RisukeruGG/compare/5960785...develop （リリース準備 PR のマージ以外のコミットがあれば、マージ前にリリースの準備を再指示する）

  ## マージの順

  1. リリース準備 PR #NNN を develop へマージする
  2. この PR を main へマージする
  ```

  - 「マージされた PR」の件数と行は、スクリプトの `pulls[]` と一致させる（AI が選別して落とさない）
  - 「閉じた Issue」は PR の `closingIssuesReferences`（GitHub が PR に結び付けた Issue）だけを書き、無ければ `—` と書く。タイトル中の `(#123)` などから推測しない
  - バージョンを上げないときは「バージョン」に「上げない（理由）」、「マージの順」はこの PR だけを書く
  - 「バージョン」の変更前は `tagVersion`、変更後は 4 で決めた値（準備済みで変えないときは `currentVersion`）。準備済みの値から上げ直したときは「v0.2.4 → v0.3.0（minor: 追加を含むため。準備済みの v0.2.5 から上げ直し）」のように書く
  - リリース準備 PR（`prepPulls[]`）は表に載せない（PF-023）。「マージの順」には、open の `openPrepPull`、またはこの指示で作った（更新した）リリース準備 PR を書く。マージ済みなら「マージ済み」と書く
  - バージョンを上げないリリースの後は、そのリリースで `main` へ入った PR とデプロイ・移行の対象が次のパッチノートにも載る（PF-024）。開発者は「対象範囲」の前回のタグで判断する

- Release の公開（`release.yml`、正本 `flows.md`「Release の公開」）:
  - 下書き Release の検索・公開（`gh api ... releases` と `PATCH`）を削除する
  - タグ `v{version}` が無いとき、`gh api repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/pulls` で push されたコミットに結び付く PR のうち `base.ref == "main"` かつマージ済みのものを取り、その本文をファイルに書いて `gh release create "$tag" --target "$GITHUB_SHA" --title "$tag" --notes-file <file>` で公開する
  - PR が見つからない・本文が空なら `::error::` を出して失敗する。`--generate-notes` へのフォールバックはしない
  - `permissions` に `pull-requests: read` を足す（`contents: write` は今のまま）。`permissions` を明示したジョブでは書いていない権限は none になり、コミットに結び付く PR の取得（Pull requests の読み取り）が拒否されうるため、明示する
  - `version` の形式検査、タグの有無の確認、`concurrency` は今のまま
- 再利用:
  - `scripts/agent/lib.mjs` の `sh`・`ghJson`・`args`（`release-prep.mjs` で使う）
  - 既存の `tests/unit/releaseNotes.test.ts` に `functions/package.json` の一致のテストを足す
  - 既存のレビューループ・implementer・code-reviewer
  - 新規: `scripts/agent/release-prep.mjs`（一覧の取得は毎回同じ結果になるべき機械的な処理のため、AI に任せずスクリプトにする）。`node scripts/agent/*` は既に許可済み
- 互換性:
  - Release の本文が、利用者向けの原稿から開発者向けのパッチノート（PR 番号・タイトルを含む）に変わる（決定事項 3）。リポジトリは public で、PR 番号・タイトルは既に公開されている。利用者向けの `/release-notes`（PF-007・PF-009）は変わらない
  - 下書き Release が残っていても `release.yml` は見ない（今は 0 件）
  - 既存のタグ・Release は書き換えない

## 受入条件

| ID    | 入力・操作                                                                                                                                                                               | 期待結果                                                                                                                                                                                                                                                                                                                                                                                         |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AC-1  | 最新のタグのコミット時刻より後に `develop` へ 3 件の PR がマージされた状態で `node scripts/agent/release-prep.mjs` を実行する                                                            | 終了コード 0。JSON の `pulls` が 3 件で、各要素に `number`・`title`・`labels`・`closingIssues`・`mergedAt` があり、`mergedAt` の古い順。基準時刻以前にマージされた PR は含まれない。`gh pr list` の呼び出しに `--search "merged:>{基準時刻}"` と `--limit 1000` が付いている                                                                                                                     |
| AC-2  | AC-1 の状態で、前回のタグと `origin/develop` の間に `functions/src/` と `firestore.rules` の変更がある                                                                                   | JSON の `deployFiles` にその 2 つのパスが含まれ、`src/` だけの変更は含まれない                                                                                                                                                                                                                                                                                                                   |
| AC-3  | `gh` が失敗する状態（未認証など）で `release-prep.mjs` を実行する                                                                                                                        | 非 0 で終了し、標準出力に JSON を出さない                                                                                                                                                                                                                                                                                                                                                        |
| AC-4  | 基準時刻より後のマージが 0 件の状態で、orchestrator にリリースの準備を指示する                                                                                                           | PR は作られず、「リリースする変更が無い」と報告される                                                                                                                                                                                                                                                                                                                                            |
| AC-5  | 追加（feat）の PR を含む状態で、バージョンを指定せずに指示する（現在 `0.2.4`）                                                                                                           | `feature/release-v0.3.0` の `develop` 向け PR と、タイトル `v0.3.0` の `develop` → `main` の PR が作られる。追加の指示は要らない                                                                                                                                                                                                                                                                 |
| AC-6  | 修正（fix）の PR だけの状態で、バージョンを指定せずに指示する（現在 `0.2.4`）                                                                                                            | リリース準備 PR とリリース PR のバージョンが `0.2.5`                                                                                                                                                                                                                                                                                                                                             |
| AC-7  | 「v0.3.0 でリリースの準備」と指示する（修正だけの状態）                                                                                                                                  | バージョンは `0.3.0`                                                                                                                                                                                                                                                                                                                                                                             |
| AC-8  | AC-5 のリリース準備 PR の差分を見る                                                                                                                                                      | 変更ファイルは `package.json`・`functions/package.json`・`src/lib/releaseNotes.ts` の 3 つだけ。両方の `version` が新しい値で、`RELEASE_NOTES[0]` の `version` が同じ値・`date` が PR を作った当日（JST）・本文が PF-009 の見出しで書かれ PR 番号を含まない                                                                                                                                      |
| AC-9  | AC-5 のリリース PR の本文を見る                                                                                                                                                          | 「要約」「バージョン」「マージされた PR」「デプロイ・移行」「対象範囲」「マージの順」の見出しがある。「マージされた PR」の行数がスクリプトの `pulls` の件数と一致し（リリース準備 PR は載らない）、各行に PR 番号・タイトル・閉じた Issue がある                                                                                                                                                 |
| AC-10 | 依存の更新・仕様だけの PR しか無い状態で指示する                                                                                                                                         | リリース準備 PR は作られない。リリース PR が作られ、本文の「バージョン」に上げない理由がある                                                                                                                                                                                                                                                                                                     |
| AC-11 | open のリリース PR がある状態で、`develop` に PR を 1 件マージしてから、もう一度指示する                                                                                                 | 新しいリリース PR は作られず、既存の PR の本文が書き換わり、「マージされた PR」に追加した PR が載る                                                                                                                                                                                                                                                                                              |
| AC-12 | `functions/package.json` の `version` を `package.json` と違う値にして `pnpm test` を実行する                                                                                            | `tests/unit/releaseNotes.test.ts` が失敗する。同じ値に戻すと通る                                                                                                                                                                                                                                                                                                                                 |
| AC-13 | 実装後のリポジトリで `functions/package.json` の `version` を見る                                                                                                                        | `package.json` の `version` と同じ値                                                                                                                                                                                                                                                                                                                                                             |
| AC-14 | タグ `v{version}` が無い `version` を持つリリース PR を `main` へマージする                                                                                                              | `release.yml` が成功し、タグ `v{version}` がマージで作られたコミットを指し、Release `v{version}` が下書きでなく公開され、本文がリリース PR の本文と一致する                                                                                                                                                                                                                                      |
| AC-15 | タグ `v{version}` が既にある状態で `main` へ push される                                                                                                                                 | `release.yml` は Release を作らずに成功する                                                                                                                                                                                                                                                                                                                                                      |
| AC-16 | タグが無い `version` で、push されたコミットに `main` へマージされた PR が結び付かない（または本文が空）                                                                                 | `release.yml` が `::error::` を出して失敗し、タグも Release も作られない                                                                                                                                                                                                                                                                                                                         |
| AC-17 | エージェント（orchestrator）が `gh pr create --base main --head develop ...` を実行する                                                                                                  | guard hook が拒否しない                                                                                                                                                                                                                                                                                                                                                                          |
| AC-18 | エージェントが `gh pr create --base main --head feature/x ...`、または `--head` 無しで `--base main` を実行する                                                                          | guard hook が拒否する                                                                                                                                                                                                                                                                                                                                                                            |
| AC-19 | `gh pr list` の merged の取得結果が 1000 件ちょうどになる状態（モック）で `release-prep.mjs` を実行する                                                                                  | 非 0 で終了し、標準出力に JSON を出さない                                                                                                                                                                                                                                                                                                                                                        |
| AC-20 | 基準時刻より後に、通常の PR 2 件と `feature/release-v0.2.5` からの PR 1 件が `develop` へマージされた状態で `release-prep.mjs` を実行する                                                | `pulls` は 2 件、`prepPulls` は `feature/release-v0.2.5` の 1 件                                                                                                                                                                                                                                                                                                                                 |
| AC-21 | `release-prep.mjs` で、open のリリース準備 PR が 2 件ある状態、または `origin/develop` の `package.json` の `version` が最新のタグより小さい状態で実行する                               | 非 0 で終了し、標準出力に JSON を出さない                                                                                                                                                                                                                                                                                                                                                        |
| AC-22 | タグ `v0.2.4`、リリース準備 PR（`0.2.5`）を `develop` へマージ済み、open のリリース PR（`v0.2.5`）がある状態で、修正（fix）の PR を 1 件マージしてから、バージョンを指定せずに再指示する | ブランチ名が `feature/release-v0.2.5` で始まるリリース準備 PR が作られ、差分は `src/lib/releaseNotes.ts` の `RELEASE_NOTES[0]` の本文・`date` だけ（`package.json`・`functions/package.json` の差分なし、`RELEASE_NOTES[0].version` は `0.2.5`、件数は増えない）。既存のリリース PR のタイトルは `v0.2.5`、本文の「マージされた PR」に追加した PR が載り、マージ済みのリリース準備 PR は載らない |
| AC-23 | AC-22 の状態で、修正ではなく追加（feat）の PR を 1 件マージしてから、バージョンを指定せずに再指示する                                                                                    | `feature/release-v0.3.0` のリリース準備 PR が作られ、差分で `package.json`・`functions/package.json` が `0.2.5` → `0.3.0`、`RELEASE_NOTES[0].version` が `0.2.5` → `0.3.0` に変わり、`RELEASE_NOTES` の件数は増えず `0.2.5` の原稿は残らない。既存のリリース PR のタイトルが `v0.3.0` に変わる                                                                                                   |
| AC-24 | open のリリース準備 PR（`feature/release-v0.2.5`、`0.2.5`）とリリース PR がある状態で、追加（feat）の PR を 1 件マージしてから、バージョンを指定せずに再指示する                         | 新しいリリース準備 PR・ブランチは作られない。既存のリリース準備 PR のブランチにコミットが足され、`version` が `0.3.0`、PR タイトルが `v0.3.0` になり、`RELEASE_NOTES` の件数はそのブランチの作成時と同じ。リリース準備 PR を作った日と再指示の日が別の日（JST）のとき、`RELEASE_NOTES[0].date` は再指示した当日（JST）                                                                           |
| AC-25 | AC-24 の状態で、追加ではなく修正（fix）の PR を 1 件マージしてから再指示する                                                                                                             | 新しいリリース準備 PR は作られず、既存のリリース準備 PR の `version` は `0.2.5` のまま（二重に上がらない）。`RELEASE_NOTES[0].version` は `0.2.5` のまま本文に追加した PR の変更が足され、リリース準備 PR を作った日と再指示の日が別の日（JST）のとき、`RELEASE_NOTES[0].date` は再指示した当日（JST）                                                                                           |
| AC-26 | 実装後の `.github/workflows/release.yml` の `permissions` を見る                                                                                                                         | `contents: write` と `pull-requests: read` がある                                                                                                                                                                                                                                                                                                                                                |
| AC-27 | AC-5 のリリース PR の本文の「対象範囲」を見る                                                                                                                                            | 前回のタグとその時刻、`developHead` の短い SHA、`compare/{developHead}...develop` の比較リンクがある                                                                                                                                                                                                                                                                                             |

## 影響ファイル（想定）

- `scripts/agent/release-prep.mjs`（新規）
- `.agents/hooks/guard.mjs`（`gh pr create` の base 判定）
- `.agents/agents/orchestrator.md`（リリースの準備の手順を追加）
- `AGENTS.md`（開発フローにリリースの準備を 1 行追加）
- `.github/workflows/release.yml`（下書きの処理を削除し、リリース PR の本文で公開。`permissions` に `pull-requests: read`）
- `functions/package.json`（`version`）
- `src/lib/releaseNotes.ts`（先頭のコメントから下書きの記述を除く）
- `tests/unit/releaseNotes.test.ts`（AC-12）
- `tests/unit/agent/release-prep.test.ts`（新規。抽出・並べ替え・基準時刻の判定・デプロイ対象の絞り込みを関数に分けてテスト。AC-1〜AC-3・AC-19〜AC-21）
- `tests/unit/agent/guard.test.ts`（AC-17・AC-18）

## 制約・注意

- 権限: `gh pr merge` はユーザー設定で拒否されているため、リリース準備 PR・リリース PR とも開発者がマージする。`release-prep.mjs` は `gh api` を使わない（`gh pr list` と `git` だけ）。`release.yml` の `gh api` は Actions の `GITHUB_TOKEN` で動き、エージェントの権限とは関係ない
- リリース PR は CI が作らない。`GITHUB_TOKEN` が作った PR では `pull_request` のワークフローが動かず、`main` の必須チェックが揃わないため
- JST: 原稿の `date` は原稿を足す・書き換える当日の JST（NFR-010）。open のリリース準備 PR を更新するときも更新した当日にする。リリース PR のマージが別の日になっても直さない（決定事項 4）
- PF-018: パッチノート・Release にキーの値を書かない
- リリース PR は個々の PR のレビュー済みの内容を束ねるだけなので、レビューセットの対象にしない。リリース準備 PR は通常の実装 PR と同じくレビューセットを行う（決定事項 5）

## 根拠・仮定

- 根拠:
  - Issue #380 の完了条件（指示 1 回でリリース PR・バージョン更新・パッチノートが揃う、CI と AI の分担、`main` へのマージは人間、パッチバージョンごとの確認）
  - Issue #380 の決定（2026-12-15）: アプリと functions の `version` を揃える
  - 親 #374 の決定 3（人間の指示を起点に一部を CI、一部を AI）・決定 4（`main` へのマージと、パッチノートでの確認は人間）
- 比べた案（軸: 実現層 / 既存との関係）:
  - 案 A（採用）: 一覧の取得はスクリプト、判断と文章は AI、PR は AI が作る。Release の公開は既存の `release.yml` を流用し本文だけ替える。既存の自動化を残し、足りない部分だけを足す。変更は 1 スクリプト + 既存ファイルの小さな変更
  - 案 B: GitHub Actions の `workflow_dispatch` で一覧・`version` の更新・PR 作成まで行う。`gh workflow run` がエージェントに拒否されている、`GITHUB_TOKEN` の PR では CI が動かない、PAT・GitHub App を足すと入れ替えるキー（PF-015）が増える、要約は AI が要る、の理由で採らない
  - 案 C: 今の下書き Release の運用を AI に続けさせる（マージごとに下書きへ 1 行足す）。下書きの更新に `gh release`・`gh api` が要りエージェントでは確認・拒否になる、実際に下書きは保たれていない、マージ時点の追記はリリース時の一覧取得より取りこぼしやすい、の理由で採らない
- パッチノートの置き場をリリース PR の本文とした: 開発者が `main` へマージする時に必ず見る場所で、マージ後は Release としてバージョンごとに残るため
- 「前回のリリース以降」をタグのコミット時刻で区切った: squash の履歴ではタグが `develop` の祖先にならず、コミットの範囲で PR を拾えないため（PF-024）
- バージョンは AI がコード内（`package.json`）の現在の `version` を読み、PF-010 の既存の規則で次の `version` を決め、指示での指定があればそれを優先するとした（決定事項 2）
- 再指示（準備済み）の扱い: 上げ幅は前回のタグからの全 PR で決まるため、必要な値を `tagVersion` から計算し、準備済みの `currentVersion` より大きいときだけ上げ直すとした。`currentVersion` から毎回上げると、リリース準備 PR のマージ後の再指示（「リリースフロー」5 の確認で毎回起こりうる）で `0.2.6` へ二重に上がる。patch → minor の上げ直しは PF-010 の規則（追加・変更があれば minor）から決まり、未公開の原稿の書き換えは「公開済みの原稿は書き換えない」に当たらない。open の準備 PR の値を `currentVersion` とみなすのは、未マージのまま再指示したときに、開発者が先に指定した値を下げないため。open の準備 PR はブランチ名を変えずに更新する（閉じて作り直すとレビューの履歴が分かれる）
- 未公開の原稿を書き換えるときの `date`: 決定事項 4 の「作る当日」を原稿を作り直した日と読み、書き換えた当日（JST）にした。open のリリース準備 PR を更新するときも PR の作成日ではなく更新した当日にする。PF-010 の「公開日を書き換える」と合わせるためで、決定事項 4 の趣旨（準備した日を公開日にし、`main` へのマージ日には合わせない）の範囲（AC-24・AC-25）
- 一覧の取得: `--search "merged:>..."` で取得側を基準時刻以降に絞った。全件取得は `develop` への merged PR（現時点で約 230 件）が増え続け、`--limit` の値によりいずれ失敗し続ける。検索の上限 1000 件に達したら失敗にし、取りこぼしを成功扱いにしない。`merged:>` の日時指定は 2026-12-18 時点で `gh pr list` で動くことを確認した（v0.2.4 の基準時刻で 55 件、最古の `mergedAt` が基準時刻より後）
- リリース準備 PR をパッチノートから除いた: 準備 PR はリリース PR の作成後にマージされ、`mergedAt` がタグのコミット時刻より前になるため、含める定義にすると次回の一覧からも外れて PF-023 と矛盾する。内容（`version` と原稿）は「バージョン」で表せる。除外の判定はブランチ名 `feature/release-v` の接頭辞で、スクリプトで機械的に行う。準備 PR 以外のマージ漏れは、リリースフロー 5 の比較リンクの確認で防ぐ（再指示の回数を増やさずに済むよう、準備 PR のマージだけの差は許す）
- `release.yml` の `permissions`: `GET /repos/{owner}/{repo}/commits/{sha}/pulls` は Pull requests の読み取りを要する可能性があり、`permissions` を明示したワークフローでは書いていない権限は none になる。誤りは `main` への実際の push でしか分からないため、確実に通る側（`pull-requests: read` を足す）を採った
- バージョンを上げないリリースの後の再掲: 基準点を足す（`main` のマージコミット時刻などを別に持つ）と PF-024 の定義と取得が複雑になる。再掲は開発者が「対象範囲」の前回のタグで判断でき、デプロイは冪等（Functions は毎回再デプロイ、rules・indexes の再デプロイは結果が同じ）で、適用済みの移行スクリプトは runbook から削除済みのため、再掲を許容した（PF-024）

## 決定事項

PR #540 のコメントでリポジトリ所有者が回答した。

1. リリース準備 PR・リリース PR とも開発者（人間）がマージする。`check-review.mjs` の許可範囲と AGENTS.md の「エージェントがマージする PR」は変えない
2. バージョンは AI が決める。コード内（`package.json`）の現在の `version` を読み、PF-010 の規則で次の `version` を決める
3. Release の本文を、利用者向けの原稿から開発者向けのパッチノート（PR 番号・タイトル入り）に変える
4. 原稿の公開日（`RELEASE_NOTES[0].date`）は、リリース準備 PR を作る当日（JST）とする
5. リリース準備 PR は通常のレビューセット（一次・二次・最終セット・最終レポート）にかける
