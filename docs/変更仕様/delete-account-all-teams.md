# アカウント削除で、指名が必要なチームをすべて出す 変更仕様

**作成日**: 2026-12-01
**状態**: 実装済み（PR #343。Issue #310）
**正本**: [team/requirements.md](../仕様・計画/team/requirements.md)（TE-010-3）、[user/flows.md](../仕様・計画/user/flows.md)（アカウント削除フロー）

## 背景・目的

- #310: アカウント削除の画面は、新しいメンバーの指名をアクティブチームの分しか出さない。サーバー（`deleteAccount`）は所属する全チームについて、自分が最後のメンバーでほかに所属者がいるチームの指名を必須にしている。アクティブでないチームがこれに当たると削除が `failed-precondition` で失敗し、画面からは指名できない
- #309 の追記: 画面の変数 `isMemberWithOthers` と、コメント「メンバーが複数の所属者がいるチームを持つ場合は指名UIを表示」が、PR #307 より前の条件（メンバーで所属者が 2 人以上）を表す名前・文のまま残っている

## 現状（`origin/develop` 35d009f で確認）

| 対象 | 状態 |
| --- | --- |
| `src/app/(protected)/settings/profile/page.tsx` | 指名の要否は、アクティブチームの購読済み `members` だけで判定する（`isMemberWithOthers`）。`memberAssignments` は `currentTeam` の 1 件だけを送る |
| `functions/src/auth/deleteAccount.ts` | `teamIds` と `currentTeamId` の全チームを調べ、所属者ドキュメントが無いチームは飛ばす。最後のメンバーで、ほかに所属者がいて、指名の無いチームが 1 つでもあれば `failed-precondition`。全チーム分の `memberAssignments` を受け付ける |

## 決定事項

| 項目 | 決定 |
| --- | --- |
| 指名を出すチーム | `teamIds` と `currentTeamId` の全チームのうち、自分が唯一のメンバーで所属者が 2 人以上のチームをすべて。判定はサーバーと同じ（`isLastMember` かつ所属者 2 人以上） |
| 表示 | 削除の確認ダイアログに、該当チームごとにチーム名と、そのチームの自分以外の所属者の選択肢を出す。初期値は各チームの先頭の候補。アカウントタブの説明文は、読み込みが済んで該当チームが 1 つ以上あれば「削除前に新しいメンバーを選択してください。」、それ以外（該当なし・読み込み中・読み込み失敗）は「アカウント・チームデータ・スケジュールがすべて削除されます。」とする（文言は現状どおり） |
| 読み込み | アカウントタブを開いたときに、各チームのチーム文書と所属者を 1 回読む（`getTeam` / `getTeamMembers`）。読み込み中と読み込みに失敗したときは「削除する」を押せない。失敗したときはダイアログに失敗を出す |
| 所属していないチーム | チーム文書または所属者の読み取りが `permission-denied` になったチームは、所属していないものとして扱う（どちらも `isTeamMember` で守られている。サーバーも所属者ドキュメントの無いチームを飛ばす）。それ以外の失敗は読み込みの失敗とする |
| 送る指名 | 該当チームすべての `{ teamId, newMemberId }` を送る。1 つでも未選択なら「削除する」を押せない |
| サーバー | 変更しない |
| 名前とコメント（#309 追記） | `isMemberWithOthers` は無くし、該当チームの一覧（「最後のメンバーで、ほかに所属者がいるチーム」）を表す名前にする。指名 UI のコメントも同じ意味の文にする。#309 追記のほかの 2 か所（`LeaveTeamDialog.tsx` の `isMultiMember` とそのコメント、値を渡す `team/page.tsx`）は #309 の対応で直し、この変更では触らない |

## 仕様書変更箇所

| ファイル | 変更 |
| --- | --- |
| `docs/仕様・計画/team/requirements.md` | TE-010-3（アカウント削除の指名はすべての該当チームで行い、画面は該当チームをすべて出す）を追加 |
| `docs/仕様・計画/user/flows.md` | アカウント削除フローの手順 1 に、該当チームすべてでの指名を追記 |

## 受入条件

- **AC-1**: アクティブでないチームで自分が唯一のメンバーかつ所属者が 2 人以上のとき、削除の確認ダイアログにそのチームの指名欄が出て、削除が成功する
- **AC-2**: 該当チームが複数あるとき、すべてのチームの指名欄が出て、送る `memberAssignments` に全チーム分が入る
- **AC-3**: 該当チームが無いとき、指名欄は出ず、`memberAssignments` は空で送る
- **AC-4**: 読み込み中・読み込みに失敗したときは「削除する」を押せず、失敗したときはダイアログに失敗を出す
- **AC-5**: チーム文書または所属者の読み取りが `permission-denied` のチームは該当チームに入らず、削除を妨げない
- **AC-6**: `isMemberWithOthers` と旧条件のコメントがコードに残らない

## 影響ファイル

- `src/app/(protected)/settings/profile/page.tsx`
- `src/lib/utils/teamRoles.ts`（該当チームを求める純粋関数）
- `src/lib/repositories/teams.ts`（所属チームと所属者をまとめて読む。`permission-denied` のチームを除く。読み込みに使う `getTeamMembers` の `getDocs` を、同じファイルの他の関数と同じ静的 import にする。動的 import は同時に呼ぶとユニットテストのモックが効かず、静的 import 済みのモジュールなので分割の効果も無い）
- `tests/unit/teams/`（該当チームの判定、読み込みでの `permission-denied` の扱い）
- `tests/e2e/settings/delete-account-assignment.spec.ts` と `playwright.config.ts`（emulator プロジェクトの `testMatch` に追加）

## 確認方法

| 受入条件 | 確認 |
| --- | --- |
| AC-1・AC-2・AC-3 | emulator プロジェクトの E2E。シードの teamBeta でサポート里奈を一時的にスタッフにして（Emulator の管理者権限で書き、テストの最後に戻す）、運営花子（アクティブは teamAlpha）で削除の確認ダイアログに teamBeta の指名欄が出ることと、送る `memberAssignments` を確かめる。`deleteAccount` の呼び出しは横取りして成功を返し、実際には削除しない。配信太郎（該当なし）では指名欄が出ず空で送ることを確かめる。AC-2 の複数チームはユニットテストで確かめる |
| AC-1（削除の成功） | Emulator での手動確認。上と同じ状態（teamBeta でサポート里奈をスタッフにする）で運営花子として指名して削除し、`/login` に戻ること、teamBeta で指名した所属者がメンバーになっていること、`users/{運営花子の uid}` がゴーストになっていることを確かめる。確認後は `node scripts/seed.mjs` でシードを入れ直す |
| AC-4・AC-5 | ユニットテスト（読み込みの関数）と、Emulator での手動確認（読み込み中・失敗時に「削除する」が押せないこと） |
| AC-6 | `rg isMemberWithOthers src` が 0 件 |
