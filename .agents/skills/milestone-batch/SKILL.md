---
name: milestone-batch
description: マイルストーン名を受け、配下の open Issue を仕分け・レーン分けし、レーンごとに orchestrator を並行起動して Issue 単位の PR を作るときに使う。結果一覧の形式は reference/result-list.md にある。
---

# milestone-batch

## 手順

1. `gh issue list --milestone "<名前>" --state open` で配下の open Issue を取得する
2. 各 Issue を読み、次に仕分ける。要判断・重複・解決済みは処理対象から外し、結果一覧に載せる。クローズは人間が行う
   - 着手可: 方針・仕様が決まっている
   - 要判断: 方針・仕様が決まっていない。何を決めればよいかを結果一覧に書く（ユーザーの回答を待たずに次へ進む）
   - 重複: 重複先の Issue 番号をその Issue にコメントする
   - 解決済み: `origin/develop` で既に解決している。根拠（ファイル・コミット）をその Issue にコメントする
3. 着手可の Issue を、同じファイルを触らない「レーン」に分ける。同じファイルを触る Issue は同じレーンに入れ、親 Issue の推奨順などに従って並べる
4. レーンごとに Agent ツールで orchestrator を worktree 分離で並行起動し、各レーンの work-report を返却として受け取る。起動指示にレーンの Issue 番号（順番どおり）と下記「レーンへの注意」を渡す
5. 各レーンは Issue を順に orchestrator の手順で処理する
   - レーンは自分の worktree の外で git を実行できない（worktree を追加できない）。1 つの worktree で Issue ごとに `origin/develop` から `feature/<issue番号>-<要約>` を切り替えて処理し、`develop` は checkout しない
   - Issue 単位の PR を base `develop` で作る
   - 前の Issue の PR が未マージでもスタックせず次へ進む。同じファイルへの変更が重なる場合は PR 本文に「#<前PR> のマージ後にリベースが要る」と書く
   - 失敗した・3 セットで終わらない・判断が要る Issue はスキップして次へ進み、理由を記録する（ユーザーへの確認待ちで止めない）
6. 全レーンの終了後、各レーンの work-report と手順 2 の仕分け結果を `reference/result-list.md` の形式で 1 つの一覧にまとめて報告する

## レーンへの注意

- 共有の Firestore Emulator を再起動・seed しない
- 範囲外の課題は file-issue で起票し、マイルストーンを付けない
- `gh pr merge` が拒否されることがある。bug ラベル付き Issue の PR もマージが拒否されたら、結果一覧の理由に書いて人間に依頼する
