---
name: milestone-batch
description: マイルストーン名を受け、配下の open Issue を仕分け・レーン分けし、レーンごとに lane-owner を並行起動して Issue 単位の PR を作るときに使う。結果一覧の形式は reference/result-list.md にある。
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
4. レーンごとに lane-owner を並行起動し、`.agents/agents/orchestrator.md`「レーンの進行」「マージ」に従って全レーンを終える
5. 全レーンの終了後、各レーンの返却（work-report を含む）・マージの結果と手順 2 の仕分け結果を `reference/result-list.md` の形式で 1 つの一覧にまとめて報告する
