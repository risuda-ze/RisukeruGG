# チームの解散の削除 変更仕様

**作成日**: 2026-12-18
**Issue**: #338（決定 2026-12-15: 解散フローは正本でスコープ外のままとし、「チームを解散する」を画面から外す。Callable も削除する）
**正本**: [docs/仕様・計画/基本設計書.md](../仕様・計画/基本設計書.md)（フェーズ 1 スコープ外）、[docs/仕様・計画/team/model.md](../仕様・計画/team/model.md)（権限）、[docs/仕様・計画/team/requirements.md](../仕様・計画/team/requirements.md)（TE-015-2）

## 変更名

チームの解散（「チームを解散する」と Callable `dissolveTeam`）を削除する

## 目的

正本でスコープ外の解散が画面から実行でき、実行すると所属者の `users/{uid}.teamIds` に削除済みのチームが残り、新しいソロチームが入らない。解散の入口と処理を消して、仕様と実装を揃え、`teamIds` の食い違いがこれ以上生まれないようにする。

## 対象範囲

- 含む
  - `/team?tab=team` の「危険ゾーン」セクション（「チームを解散する」ボタン）と、チーム解散確認モーダルの削除
  - クライアントの Callable 呼び出し `dissolveTeam`（`src/lib/repositories/teams.ts`）の削除
  - Cloud Functions の `dissolveTeam`（`functions/src/teams/dissolveTeam.ts` と `functions/src/index.ts` の export）の削除
  - 本番にデプロイ済みの関数 `dissolveTeam` の削除（人の作業。「制約・注意」参照）
  - 正本の権限表・チームタブの構成から解散を外す
- 含まない
  - 解散フローの定義・実装（基本設計書のとおりスコープ外のまま）
  - 過去に本番で解散が実行されていた場合の `users/{uid}.teamIds` の修復（「ユーザーへの質問」参照）
  - `scripts/migrate-task-items/index.mjs` と `tests/emulator/migrateTaskItems.test.ts`。どちらも「チームのドキュメントが無いチームの旧データ（解散したチームの残り）は移さない」という移行の判定で、`dissolveTeam` を呼ばない。本番に過去の解散の残りがありうる限り判定は必要なので、変更しない
  - `src/components/ui/Icon.tsx` の `group_remove` アイコンの定義（使う箇所はなくなるが、アイコンの一覧の整理は範囲外）
  - `firestore.rules` の `teams/{teamId}` の `delete` 許可（メンバーがクライアントから直接削除できる）の見直し。#515 で扱う
  - `/settings/profile` の「危険ゾーン」（アカウント削除。別の機能）
  - `docs/変更仕様/*` の過去の変更仕様に残る「解散」の記述（当時の記録のため変更しない）

## 仕様書変更箇所

- 参照: `docs/仕様・計画/基本設計書.md` の「フェーズ 1 スコープ外（将来対応）」（「チームの削除・解散フロー」）、`docs/仕様・計画/team/model.md` の権限表、`docs/仕様・計画/team/requirements.md` の TE-015-2
- 仕様変更の有無: あり
  - `docs/仕様・計画/team/model.md`: 権限表の「チーム設定・解散・チームコードのリセット・ロール変更・Kick」から「解散」を外した
  - `docs/仕様・計画/team/requirements.md`: TE-015-2 のチームタブの構成から「危険ゾーン（メンバーのみ）」を外した
  - `docs/仕様・計画/基本設計書.md`: 変更なし（「チームの削除・解散フロー」はスコープ外のまま）
  - `docs/仕様・計画/team/flows.md`・`docs/仕様・計画/画面遷移.md`: 変更なし（解散の記述なし）
  - `docs/共通用語/共通用語.md`: 変更なし（「解散」の定義なし）

## 設計

- データモデル: 変更なし。型（`src/types/`）も変えない。既存データの移行はしない
- アクセス制御: 変更なし。Callable の削除で、Functions（Admin SDK）からチームを消す経路はなくなる。なお `firestore.rules` の `match /teams/{teamId}` は `allow update, delete: if isMemberRole(teamId)` で、メンバーはクライアントから `teams/{teamId}` を直接削除できる。アプリにこの削除を行う画面はない。rules の見直しは範囲外とし、#515 で扱う
- インデックス: 変更なし
- 処理の流れ
  - 画面: `/team?tab=team` は上から「チームの基本情報」「別のチームに所属する」「チームから退出」だけを出す。ロールによらず解散の入口を出さない
  - Functions: `dissolveTeam` を export しないため、デプロイ後は Callable `dissolveTeam` を呼ぶと Firebase の `not-found`（関数が存在しない）になる。アプリ内に呼び出し元は残らない
- 再利用: 新規に作るものはない。削除だけ
  - `src/app/(protected)/team/page.tsx`: 削除するのは `dissolveTeam` の import、state（`showDissolve`・`dissolving`・`dissolveError`・`dissolveConfirmName`）、`openDissolveModal`・`handleDissolve`、「危険ゾーン」セクション、チーム解散確認モーダル。`isMember`・`Icon`・`createTeam` は他で使うので残す
- 互換性
  - 画面・API: 解散の入口と Callable が消える。他の Callable（`leaveTeam`・`leaveSpecificTeam` など）・通知・Discord への影響なし
  - 段階リリース: 不要。フロントの公開と関数の削除はどちらが先でもよい。関数を先に消した場合、公開前の古い画面で解散を押すと、確認モーダルに「チームの解散に失敗しました（functions/not-found）」が出るだけで、データは変わらない

## 受入条件

| ID   | 入力・操作                                                                                        | 期待結果                                                                                                                                   |
| ---- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| AC-1 | メンバー（シードの taro@example.com）でログインし、`/team?tab=team` を開く                        | 「チームから退出」の見出しと「現在のチームから退出する」ボタンが表示され、「危険ゾーン」の見出しと「チームを解散する」ボタンは表示されない |
| AC-2 | `src/` と `functions/src/` を `dissolveTeam` で検索する                                           | 一致が 0 件                                                                                                                                |
| AC-3 | `functions/` で `pnpm build`（`tsc`）を実行し、出力の `functions/lib/index.js` を読む             | ビルドが成功し、`dissolveTeam` の export が含まれない                                                                                      |
| AC-4 | `pnpm verify` を実行する                                                                          | 成功する（未使用の import・変数による lint エラーがない）                                                                                  |
| AC-5 | `docs/仕様・計画/` と `docs/共通用語/` を「解散」で検索する                                       | 一致は `docs/仕様・計画/基本設計書.md` の「チームの削除・解散フロー」（スコープ外の一覧）だけ                                              |
| AC-6 | 人の作業（関数の削除）のあと、本番の Firebase プロジェクトで `firebase functions:list` を実行する | 一覧に `dissolveTeam` が無い                                                                                                               |

## 影響ファイル（想定）

- `src/app/(protected)/team/page.tsx`（危険ゾーン・確認モーダル・関連 state とハンドラの削除）
- `src/lib/repositories/teams.ts`（`dissolveTeam` の削除）
- `functions/src/index.ts`（export の削除）
- `functions/src/teams/dissolveTeam.ts`（ファイルの削除）
- `tests/e2e/team/team-tab.spec.ts`（新規。emulator プロジェクト。AC-1。`playwright.config.ts` の emulator プロジェクトの `testMatch` に足す）

## 制約・注意

- 権限: 変更なし。解散を除いた権限表の各操作はこれまでどおりメンバーだけ
- 本番の関数の削除（人の作業）: マージ後の Functions の再デプロイ（`firebase deploy --only functions`）で、Firebase CLI がソースに無い `dissolveTeam` の削除を確認するので、承認して削除する。承認せずにデプロイした場合は `firebase functions:delete dissolveTeam --region asia-northeast1` で削除する。完了は AC-6 で確かめる
- 関数を本番に残したままにしない。残すと、アプリから呼べなくても Callable を直接呼べば解散でき、`teamIds` の食い違いが起きる
- JST・プラン制限・外部サービス（Discord / Stripe / メール）は該当なし

## ユーザーへの質問

- 根拠: Issue #338 の決定コメント（2026-12-15）「解散フローは正本でスコープ外のままとし、『チームを解散する』を画面から外す（Callable も削除）」、仕様変更の判定コメント
- 比較した案（実現層の軸）
  - 案 A: 画面だけ外し、Callable を残す。差分は最小だが、Callable を直接呼べば解散でき、`teamIds` の食い違いが残る
  - 案 B（採用）: 画面と Callable の両方を削除し、本番の関数も消す。決定どおりで、解散の経路がなくなる
  - 案 C: `dissolveTeam` を直して（`teamIds` を更新して）残す。解散フローの定義が要り、スコープ外の決定と矛盾する
- 仮定
  - 「危険ゾーン」は解散だけを置くセクションなので、見出しごと消す（空のセクションを残さない）
  - 移行スクリプトの「解散したチームの残り」の判定は、解散ではなく「チームのドキュメントが無い」ことで決まるので、残す
- 確認が必要な点
  - 本番でこれまでに解散が実行されたか。実行されていれば、所属者の `users/{uid}.teamIds` に削除済みのチームが残り、新しいソロチームが入っていない可能性がある。本番の `teams` に無い ID を `teamIds` に持つユーザーの有無を確かめ、いれば修復を別 Issue にするか判断が必要

## 用語追加候補

なし
