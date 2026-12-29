---
name: release-prep
description: orchestrator が「リリースの準備」の指示を受けたときに使う。次のバージョンを決め、リリース準備 PR とリリース PR（パッチノート）を用意する。マージはしない。
---

# リリースの準備

「リリースの準備」の指示（例「v0.3.0 でリリースの準備」。バージョンの指定は任意）では、次を行う。1〜3・5・6 は自分で行い、4 は lane-owner に任せる。正本は `docs/仕様・計画/platform/requirements.md` PF-010・PF-023〜PF-025 と `flows.md`「リリース準備フロー」。

1. `node scripts/agent/release-prep.mjs` を実行する。非 0 なら標準エラーの内容をユーザーに報告して止める
2. `pulls` が 0 件なら、PR を作らずに「リリースする変更が無い」と報告して終える
3. バージョンを決める。`pulls` の各 PR（タイトル・ラベル・閉じた Issue）を、リリースノートに載せる変更（追加・変更・修正・セキュリティ）と載せない変更（脆弱性対応でない依存の更新・仕様だけ・エージェント基盤など、利用者に見える変化が無いもの）に分ける。上げ幅は、追加・変更があれば minor、修正・セキュリティだけなら patch、どちらも無ければ上げない
   - 依存の更新は、PR ごとにセキュリティアラートの解消（脆弱性対応）かを PR 本文・差分で確かめる。脆弱性対応なら、経路が本番用でも開発用でも「セキュリティ」に載せる。経路を「開発用」と判断するときは、`pnpm why <パッケージ> --prod` の結果を根拠にする
   - `currentVersion` = `tagVersion`（未準備）: 指定があればその値、無ければ `currentVersion` を上げ幅で上げた値
   - `currentVersion` > `tagVersion`（準備済み）: 必要な値 = 指定の値、無ければ `tagVersion` を上げ幅で上げた値。必要な値が `currentVersion` より大きいときだけその値へ上げ直し、そうでなければ `currentVersion` のまま（二重に上げない）
4. `version` か準備済みの原稿を変えるときだけ、lane-owner を起動してリリース準備 PR を作る（または更新する）。起動指示に、決めた `version`・手順 3 で分けた載せる変更の一覧（PR 番号・タイトル・区分）・`previousTag`・下の変更範囲と原稿の書き方・ブランチとタイトルを渡す。変えるのは `package.json`・`functions/package.json` の `version` と `src/lib/releaseNotes.ts` の先頭 1 件（PF-009 の見出し、PR 番号を書かない、`date` は作業した当日の JST）だけ
   - `openPrepPull` が無い: `origin/develop` から `feature/release-v{version}` を切る（origin に同名があれば `-2`・`-3` を足す）。準備済み（`currentVersion` > `tagVersion`）なら原稿を足さず、先頭の 1 件の `version`・`date`・本文を書き換える。push 後に `gh pr create --base develop --title "v{version}"` で作る
   - `openPrepPull` がある: 新しいブランチ・PR を作らない。そのブランチに `origin/develop` をマージで取り込んでコミットを足し（先頭の 1 件を書き換える）、`gh pr edit <番号> --title "v{version}"` でタイトルを合わせる。リベースと force push はしない。push 済みの PR なので、AGENTS.md「push前に`develop`でリベースを行う」の例外であることも起動指示に書く
   - どちらも lane-owner がレビューループを行い、返却する。マージはせず、ユーザーに依頼する
   - 原稿の書き方: 「修正」の行は、PR のタイトル・要約から書かない。修正の差分と `previousTag` のコードから不具合の起きる条件を読み取り、その条件を利用者の操作の言葉で書く（内部の名称・コードの詳細は書かない。PF-009）
5. パッチノート（下の書式）をスクラッチのファイルに書き、`openReleasePull` が無ければ `gh pr create --base main --head develop --title <タイトル> --body-file <ファイル>`、あれば `gh pr edit <番号> --title <タイトル> --body-file <ファイル>`。タイトルは `v{version}`、バージョンを上げないときは `release: {developHead の短い SHA}`。リリース PR はレビューループにかけず、マージもしない
6. リリース準備 PR とリリース PR の URL、マージの順（リリース準備 PR → リリース PR）、マージ前に「対象範囲」の比較リンクを確かめることをユーザーに報告する

パッチノートの書式（キーの値は書かない。PF-018）:

```markdown
## 要約

（利用者に見える変更・不具合の修正・運用に関わる変更を、箇条書きで 3〜10 行）

## バージョン

v{tagVersion} → v{version}（minor: 追加を含むため）

## マージされた PR（{pulls の件数} 件）

| PR   | タイトル | 閉じた Issue |
| ---- | -------- | ------------ |
| #502 | ...      | #405         |

## デプロイ・移行

（deployFiles から。例: functions/ に変更あり（Functions の再デプロイ）、移行スクリプト: なし）

## 対象範囲

{previousTag}（{since}）以降、develop {developHead の短い SHA} まで

比較: https://github.com/risuda-ze/RisukeruGG/compare/{developHead の短い SHA}...develop （リリース準備 PR のマージ以外のコミットがあれば、マージ前にリリースの準備を再指示する）

## マージの順

1. リリース準備 PR #NNN を develop へマージする
2. この PR を main へマージする
```

- 「マージされた PR」の行は `pulls` と同じ件数・順で、選別して落とさない。`prepPulls` は載せない
- 「閉じた Issue」は `closingIssues` だけを書き、無ければ `—`。タイトル中の番号から推測しない
- 「バージョン」: 上げないときは「上げない（理由）」。準備済みで変えないときは v{tagVersion} → v{currentVersion}。上げ直したときは「v0.2.4 → v0.3.0（minor: 追加を含むため。準備済みの v0.2.5 から上げ直し）」
- 「マージの順」: open の `openPrepPull`、またはこの指示で作った・更新したリリース準備 PR を書く。どちらも無く `prepPulls` にあれば「#NNN はマージ済み」と書く。バージョンを上げないときはこの PR だけを書く
