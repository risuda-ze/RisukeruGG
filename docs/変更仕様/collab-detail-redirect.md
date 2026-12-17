# コラボ詳細ページの廃止（`/collabs/{sessionId}` を `/collabs` へリダイレクト） 変更仕様

**作成日**: 2026-12-18
**状態**: 仕様確定・実装前（Issue #348）
**正本**: [docs/仕様・計画/画面遷移.md](../仕様・計画/画面遷移.md)、[docs/仕様・計画/collab/requirements.md](../仕様・計画/collab/requirements.md)（CO-031）

## 変更名

コラボ詳細ページの廃止

## 目的

`/collabs/{sessionId}` はアプリ内からのリンクが無く、URL の直接入力でしか開けない。同じ操作（回答の確認・確定・キャンセル）はコラボ調整画面の詳細モーダルにあるため、ページを廃止して `/collabs` へリダイレクトし、`/schedule/{id}` と同じ扱いにする（オーナー決定、Issue #348 のコメント）。

## 対象範囲

- 含む: `/collabs/{sessionId}` のリダイレクト化、ページ専用のテストの削除、正本の画面遷移・CO-031 の更新
- 含まない: コラボ調整画面（`/collabs`）と詳細モーダル（`CollabDetailModal`）の挙動、URL でモーダルを開く機能（`/collabs?session={id}` など）、公開回答フォーム（`/collab/{token}`）

## 仕様書変更箇所

- 仕様変更の有無: あり。この PR で次の正本を更新した
- `docs/仕様・計画/画面遷移.md`
  - 画面一覧から「コラボ詳細 `/collabs/{sessionId}`」の行を削除
  - 画面一覧の下の注記に「`/collabs/{sessionId}` も個別画面を持たず、`/collabs` へリダイレクトする」を追加
  - アカウントメニューの注記の「TopBar を持たない」画面から `/collabs/{sessionId}` を削除（`/chat` だけにする）
  - コラボ調整の操作表から `/collabs/{sessionId}` の 2 行、図から `Page` ノードを削除
- `docs/仕様・計画/collab/requirements.md` CO-031: 「コラボ詳細ページの確定・キャンセル」の失敗表示を削除
- `docs/共通用語/共通用語.md`: 変更なし（「コラボ詳細ページ」「`/collabs/{sessionId}`」の記述は無い。「コラボ詳細画面」は詳細モーダルを指すので残す）

## 設計

- データモデル: 変更なし
- アクセス制御: 変更なし。リダイレクトは Route Handler で認証より先に返る。転送先の `/collabs` は既存の `(protected)` の認証で守られる（`/schedule/{id}` と同じ）
- インデックス: 変更なし
- 処理の流れ: `GET /collabs/{sessionId}` → Route Handler が `redirect('/collabs')` → `/collabs`。`sessionId` の存在確認はしない（存在しない ID も同じく転送する）
- 再利用: `src/app/(protected)/schedule/[id]/route.ts` と同じ形で `src/app/(protected)/collabs/[id]/route.ts` を作る（`next/navigation` の `redirect`）。同じセグメントに `page.tsx` と `route.ts` は置けないため、`page.tsx` は削除する
- 消す部品: `src/app/(protected)/collabs/[id]/page.tsx` 内のローカル定数 `STATUS_BADGE` とページ本体だけ。ページが import している `subscribeCollabSessions` / `confirmCollabDate` / `cancelCollabSession`（`src/lib/repositories/collabs.ts`）、`COLLAB_STATUS_LABELS`、`firebaseFunctionsErrorMessage`、`trackEvent('collab_confirm')`、`isMemberRole`、UI 部品は `src/app/(protected)/collabs/page.tsx`・`src/components/collab/CollabDetailModal.tsx`・`src/app/(protected)/dashboard/page.tsx` でも使っているので残す（grep で確認済み）
- テスト: ページ専用の `tests/unit/collab/collabIdPageErrors.test.tsx`（ページの確定・キャンセルの失敗表示）は削除する。モーダル側の失敗表示は `tests/unit/collab/collabDetailSave.test.tsx` が引き続き確かめる。リダイレクトは `tests/e2e/redirects.spec.ts`（smoke プロジェクト、既に `testMatch` 済み）にテストを足す
- 互換性: ブックマークや外部に貼られた `/collabs/{sessionId}` はコラボ調整画面に着く。個別のセッションは開かない（一覧から選び直す）。通知・Discord の本文に `/collabs/{sessionId}` を出している箇所は無い（`src/` `functions/src/` を grep で確認）。段階リリース不要

## 受入条件

| ID   | 入力・操作                                                                                 | 期待結果                                                                                                         |
| ---- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| AC-1 | 未ログインで `GET /collabs/abc123` をリダイレクトを追わずに送る                            | 応答が 307 で、`Location` のパスが `/collabs`（クエリなし）                                                      |
| AC-2 | ログイン済みでブラウザから `/collabs/{存在するセッションの ID}` を開く                     | URL が `/collabs` になり、コラボ調整画面（一覧）が表示される。旧ページの「← 一覧」ボタン・候補日程カードは出ない |
| AC-3 | `src/app/(protected)/collabs/[id]/` を見る                                                 | `route.ts` だけがあり、`page.tsx` は無い                                                                         |
| AC-4 | `pnpm verify`                                                                              | 成功する（削除したページを import するテストが残っていない）                                                     |
| AC-5 | `docs/仕様・計画` と `docs/共通用語` を `/collabs/{sessionId}`・「コラボ詳細ページ」で検索 | 画面遷移.md の画面一覧の下の注記（リダイレクトの記述）1 か所だけが当たる                                         |

## 影響ファイル（想定）

- 削除: `src/app/(protected)/collabs/[id]/page.tsx`、`tests/unit/collab/collabIdPageErrors.test.tsx`
- 追加: `src/app/(protected)/collabs/[id]/route.ts`
- 変更: `tests/e2e/redirects.spec.ts`

## 制約・注意

- 権限・プラン・JST・外部サービス: 該当なし
- Next.js のバージョン差異に注意し、実装前に `node_modules/next/dist/docs/` の Route Handler と `redirect` の記述を確認する。`/schedule/[id]/route.ts` が同じ書き方で動いている
- AC-1 の `Location` は絶対 URL で返る可能性があるため、テストはパス部分（`new URL(location, baseURL).pathname`）で比べる

## 根拠・仮定

- 根拠: Issue #348 のオーナー決定コメント「`/collabs/{sessionId}` を廃止し `/collabs` へリダイレクトする（`/schedule/{id}` と同じ扱い）」
- 比較した案（リダイレクトの置き場所）
  - A. Route Handler（`collabs/[id]/route.ts`）: `/schedule/{id}` と同じ実装。採用
  - B. `next.config.ts` の `redirects`（`/briefs/*` などの旧 URL 転送と同じ）: 1 エントリで済むが、「`/schedule/{id}` と同じ扱い」の指示に合わせ A を採る。差は実装の置き場所だけで、観測できる挙動（307・転送先）は同じ
- 仮定: リダイレクト先でセッションのモーダルを自動で開く必要は無い（オーナー決定の文言が `/collabs` への転送だけのため）。必要なら別 Issue

## 用語追加候補

なし
