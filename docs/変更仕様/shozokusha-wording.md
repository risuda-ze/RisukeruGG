# team 以外の正本の総称「メンバー」を「所属者」へ直す 変更仕様

**作成日**: 2026-12-04
**状態**: 仕様確定（Issue #278）。実装の変更なし
**正本**: `docs/仕様・計画/` の ai / integration / plan / production / schedule / task

## 目的

共通用語では「メンバー」はロール名（保存値 `member`）、「所属者」はロールを問わない総称（[two-roles.md](./two-roles.md) 仮決定 4）。team 以外の正本に総称の意味の「メンバー」が残っており、ロール名として読むと対象がメンバー（ロール）だけに見える。用語だけを直す。権限・宛先・データの読み書き範囲は変えない。

## 決定事項

| 項目 | 決定 |
| --- | --- |
| 総称の「メンバー」 | 正本では「所属者」と書く |
| schedule の「参加メンバー」（`participantIds`） | 正本では「参加者」と書く。画面文言は変えない |
| 「元メンバー」の画面文言（TE-009、`TaskCard.tsx`、`discordSync.ts`） | 変えない。文言の統一は #207 で扱う |
| 実装コード | 変えない |

## 変えた箇所

| ファイル | 箇所 | 変更 |
| --- | --- | --- |
| `ai/flows.md` | 手順 3 | コンテキストの「メンバー」→「所属者」 |
| `ai/requirements.md` | AI-009、AI-014 | 「メンバー」→「所属者」 |
| `integration/flows.md` | `/risukerugg` 手順 6 | チームデータの「メンバー」→「所属者」 |
| `integration/requirements.md` | IN-015-1 前半、IN-028 | 「メンバーが登録した」→「所属者が登録した」、「メンバーへのメンション」→「所属者へのメンション」 |
| `plan/model.md` | TeamMember の `plan` の説明 | 「メンバー」→「所属者」 |
| `plan/requirements.md` | PL-004 | 「チームオーナー等が他メンバーの」→「所属者が他の所属者の」 |
| `production/README.md`、`production/model.md` | 担当者・出演者の参照先 | 「メンバー UID / 情報」→「所属者の UID / 情報」 |
| `task/model.md` | `assigneeId`、参照先 | 「メンバー UID / 情報」→「所属者」 |
| `schedule/README.md`、`flows.md`、`requirements.md`（SC-003） | 参加メンバー | 「参加者」 |
| `schedule/model.md` | `participantIds`、参照先 | 「関連メンバー」→「参加者」、「メンバー所属」→「所属者」 |
| `schedule/requirements.md` | SC-008-8 | 「他メンバー」→「他の所属者」 |
| `画面遷移.md` | 1枚紙への遷移（自分の工程・詳細画面） | 「メンバー詳細」→ 画面名「メンバー・スタッフの詳細」 |

## 変えない「メンバー」

- ロール名としての「メンバー」（権限・操作者を定める箇所すべて）
- Discord サーバーの参加者: IN-015-1 後半の「完全一致するメンバー」、IN-016・`integration/model.md` の「全メンバー共有」
- `collab/model.md` の「内部メンバー」（参加者の `type: 'member'` の説明。two-roles.md 確定 6）
- 画面文言の引用: `画面遷移.md` の「チームメンバー」（ダッシュボード・チーム管理の見出し）、「メンバー・スタッフ」
- team カテゴリ（対象外）
