# 最終レポート

対象: PR #706（Issue #515 を閉じる）。HEAD `69c51dadb8b5d757749416d2a37d187663c179ad`。

## 変更の概要

- `firestore.rules`: `teams/{teamId}` ドキュメントの `delete` を `if false` にした。クライアントからチームのドキュメントを直接削除できなくなる。更新（`update`）の条件は変えていない
- `scripts/check-role-rules.mjs`: メンバー・スタッフ・非所属者のトークンでの削除が拒否されることの検査を 3 行足した
- 仕様変更なし。正本に `teams/{teamId}` の rules を定める記述が無く、チームのドキュメントの削除は退出・Kick・アカウント削除に伴う Functions（Admin SDK、rules を通らない）だけが行う。判定理由は Issue #515 のコメントにある
- 画面の変更なし。lint / E2E 定義の変更なし

## 二次レビュー結果まとめ

- 最終セットの結論: 一次は合格（要修正 0 件）、二次は pass
  - 一次の確認範囲: 受入条件 AC-1〜4 に対するテストケース T1〜T9、クライアントの参照箇所（`src/lib/repositories/teams.ts` に削除は無い）、Functions での削除 4 箇所（`leaveTeam.ts`・`leaveSpecificTeam.ts`・`removeTeamMember.ts`・`deleteAccount.ts`）、`firestore.rules` に上書きする別の規則が無いこと、他の rules 検査への影響、正本との照合
  - 二次が妥当とした根拠: 上記の記述をコード・正本・CI ログと突き合わせ、行番号まで一致した。変更前の規則では追加した検査が失敗すること（検査が有効であること）も規則の読み取りで確かめた。受入条件・呼び出し元・正本の同期に確認漏れは無い
- 二次が不適切と判定した一次の指摘: なし
- 別 Issue に切り出した指摘: なし

| セット | 範囲 | 一次判定 | 二次判定 | 主な指摘・判断 |
| ------ | ---- | -------- | -------- | -------------- |
| 1 | full | 合格 | pass | 要修正 0 件。推奨 1 件（N1、下記）。二次は N1 を妥当と判定 |

### 実行済みの検査

- 実装者: `pnpm test:rules` と `pnpm verify` が成功。変更前の rules に戻すと追加した検査が失敗することを確認した
- CI: 全ジョブ pass（run 51685677832。Lint & TypeScript / Unit Tests / Firestore Emulator Tests / E2E smoke / E2E emulator）。rules ジョブのログに `role rules: OK` がある

### 未対応の推奨

- N1: `firestore.rules:151` のコメントは、削除する経路として「ソロチームの退出・アカウント削除」だけを挙げている。Kick 後に所属者 0 人になったときの削除（`functions/src/teams/removeTeamMember.ts:59`）が列挙に無い。コメントだけの話で、規則の動作には影響しない

## 人が確認すべき点

- 本番への反映には rules のデプロイが要る。マージだけでは本番の規則は変わらない。デプロイ後の確認はレビューの対象外
- ブラウザ（クライアント SDK）経由の操作確認はしていない。UI にチームを削除する導線が無いため。削除の拒否は Emulator の REST を使う rules 検査と CI の rules ジョブで確かめた
- 一次・二次レビューはローカルで Emulator を起動していない。動作の確認は実装者の実行結果と CI の結果による
- N1（コメントの列挙の不足）を直すかどうか。この PR では未対応
