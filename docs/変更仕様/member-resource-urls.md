# 動画依頼のメンバー共有資料 変更仕様

**作成日**: 2026-12-18
**状態**: 仕様のみ（Issue #472）
**正本**: [video-request/flows.md](../仕様・計画/video-request/flows.md)、[video-request/requirements.md](../仕様・計画/video-request/requirements.md)（VR-004）、[video-request/model.md](../仕様・計画/video-request/model.md)、[task/flows.md](../仕様・計画/task/flows.md)、[team/model.md](../仕様・計画/team/model.md)

## 変更名

動画依頼の「オーナー共有資料」を「メンバー共有資料」に改め、画面文言・Firestore の項目名・callable 名を揃え、既存データを移す。

## 目的

ロールはメンバー / スタッフの 2 種だが、動画依頼の共有資料に旧ロール名「オーナー」が画面・データに残り、どのロールの資料か誤読される。名称をメンバーに揃える。

## 対象範囲

- 含む
  - 画面 `/video-requests` の依頼カードの見出し・ボタンの文言
  - Firestore `teams/{teamId}/videoRequests/{id}` の項目名、callable 名、クライアントの型・リポジトリ・state 名
  - 既存の依頼の項目を新しい名前へ移す一回性スクリプト
  - シードデータ、E2E のボタン名
- 含まない
  - 動画依頼以外に残る「オーナー」の語（例: `functions/src/teams/dissolveTeam.ts` のコメント）
  - 共有資料の登録の権限・URL の検証・納品扱いにしない挙動（変更なし）
  - 新旧の callable・項目名の併存（下記「移行」）

## 仕様書変更箇所

- 参照: `docs/仕様・計画/video-request/flows.md`「動画の納品」、`requirements.md` VR-004、`model.md` の `videoRequests/{id}`、`docs/仕様・計画/task/flows.md`「動画依頼との連動」、`docs/仕様・計画/team/model.md` の権限表
- 仕様変更の有無: あり（この PR で更新した正本）
  - `docs/仕様・計画/video-request/flows.md`: 「メンバーが登録する共有資料（画面表示は「オーナー共有資料」）」→「メンバーが登録する「メンバー共有資料」（プロジェクトファイル・素材などのURL）」
  - `docs/仕様・計画/video-request/requirements.md` VR-004: 「共有資料（画面表示は「オーナー共有資料」）の登録」→「メンバー共有資料の登録」
  - `docs/仕様・計画/video-request/model.md`: `videoRequests/{id}` の責務に「メンバー共有資料のURL（`memberResourceUrls`）」を追加
  - `docs/仕様・計画/task/flows.md`: 「メンバーが共有資料URLを追加しても」→「メンバーがメンバー共有資料のURLを追加しても」
  - `docs/仕様・計画/team/model.md`: 権限表と注記の「共有資料」を「メンバー共有資料」に揃える
- 共通用語: 変更なし（「メンバー共有資料」は追加しない。「用語追加候補」参照）

## 名称

ロール用語「メンバー」（共通用語。保存値 `member`）に合わせる。登録できるのはメンバーだけ（VR-004）で、スタッフや Discord の編集者が出す納品URLと区別するため、ロール名を付けたまま「オーナー」を「メンバー」に置き換える。

| 種類                    | 旧                                                                                                                        | 新                                                                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 画面: 見出し            | `オーナー共有資料（N件）`                                                                                                 | `メンバー共有資料（N件）`                                                                                                      |
| 画面: ボタン            | `オーナー用資料URLを追加`                                                                                                 | `メンバー共有資料URLを追加`                                                                                                    |
| Firestore 項目          | `ownerResourceUrls`                                                                                                       | `memberResourceUrls`                                                                                                           |
| callable                | `addVideoOwnerResourceUrl`                                                                                                | `addVideoMemberResourceUrl`                                                                                                    |
| 型 `VideoRequest`       | `ownerResourceUrls: string[]`                                                                                             | `memberResourceUrls: string[]`                                                                                                 |
| クライアントの関数      | `addVideoOwnerResourceUrl`（repository）                                                                                  | `addVideoMemberResourceUrl`                                                                                                    |
| page.tsx の state・関数 | `ownerResourceUrl` / `setOwnerResourceUrl` / `showOwnerResourceForm` / `setShowOwnerResourceForm` / `addOwnerResourceUrl` | `memberResourceUrl` / `setMemberResourceUrl` / `showMemberResourceForm` / `setShowMemberResourceForm` / `addMemberResourceUrl` |

変えないもの: 各リンクの表示「共有資料1」「共有資料2」…、入力欄のラベル「共有資料URL（プロジェクトファイル・素材など）」、エラー文言「共有資料のURLを入力してください」「共有資料のURLは http:// または https:// で入力してください」「共有資料URLの登録に失敗しました」。

## 設計

- データモデル: `teams/{teamId}/videoRequests/{id}` の `ownerResourceUrls`（string[]）を `memberResourceUrls`（string[]）に改名する。用途は同じ（メンバーが登録するプロジェクトファイル・素材などの URL。納品URL `deliveryUrls` とは別）。`createVideoRequest` は新規の依頼に `memberResourceUrls: []` を書く。`src/types/videoRequests.ts` の `VideoRequest` の項目を改名し、JSDoc の「オーナー」を「メンバー」にする。既存データは下記「移行」で移す
- アクセス制御: 変更なし。`firestore.rules` の `videoRequests` は `allow write: if false` のままで、書き込みは Functions だけ。callable は従来どおり `requireMemberRole` で強制する
- インデックス: 変更なし（この項目を条件にするクエリは無い）
- 処理の流れ: 変更なし。`addVideoMemberResourceUrl` は旧 `addVideoOwnerResourceUrl` と同じ入力（`teamId`・`videoRequestId`・`url`）・検証・エラーで、`memberResourceUrls` に `FieldValue.arrayUnion` で足す。納品状態・タスクの列は変えない。関数の JSDoc の「オーナー」を「メンバー」にする
- 読み取り: `src/lib/repositories/videoRequests.ts` は `memberResourceUrls` だけを読む（`?? []` は既存の挙動どおり）。旧項目 `ownerResourceUrls` は読まない
- 再利用: 既存の `onCall`・`getAuthContext`・`requireMemberRole`・`httpsCallable`、移行の接続処理は過去の一回性スクリプト（`migrate-operator-to-member.mjs`、Git 履歴）と同じ形（`FIREBASE_SERVICE_ACCOUNT_KEY`／`FIRESTORE_EMULATOR_HOST`、既定 dry-run、`--apply`、400 件ごとのバッチ）
- 互換性: 旧 callable は残さない。旧項目は読まない。移行の前後の影響は下記「移行」

### 移行

一回性スクリプト `scripts/migrate-member-resource-urls.mjs` を足す。

- 対象: `collectionGroup('videoRequests')` のうちパスが `teams/{teamId}/videoRequests/{id}` のドキュメントで、`ownerResourceUrls` を持つもの
- 書き込み（ドキュメントごと、1 回の `update`）
  - `ownerResourceUrls` が空でない配列: `memberResourceUrls: FieldValue.arrayUnion(...旧の配列)` と `ownerResourceUrls: FieldValue.delete()`
  - 空の配列: `ownerResourceUrls: FieldValue.delete()` だけ
  - 配列でない値: 書き換えずにパスと値を一覧に出し、終了コード 1
- `arrayUnion` を使う理由: デプロイから移行までの間にメンバーが新しい callable で `memberResourceUrls` に足した URL を消さず、同じ URL を重複させないため。この場合、旧の URL は新しく足した URL の後ろに並ぶ（「共有資料N」の番号が変わる）
- 出力: 1 行目に接続先（プロジェクト ID か `Emulator`）、対象件数・移す URL の件数・旧項目だけ消す件数・配列でない件数とそのパス
- 既定は dry-run。`--apply` を付けたときだけ書き込む。流し直しても、旧項目の無いドキュメントは対象外のため結果は同じ
- 旧項目は移行の `--apply` で消す。移行の後に旧項目を残す期間は設けない
- 実行の手順は実装 PR で `scripts/migration-runbook.md` の「適用待ちの一回性スクリプト」に足す。本番の適用が済んだらスクリプトとその行・テストを削除する（同 runbook の方針）

デプロイ順（この変更を含むリリースの当日、利用の少ない時間帯に間を空けずに行う）:

1. 前日まで: 本番で dry-run し、対象件数と「配列でない」件数を人が確かめる。「配列でない」が 1 件以上見つかった場合は、リリースを止めて扱いを決める
2. リリース PR をマージ（Vercel）し、すぐに Firebase へ Functions をデプロイする。CLI が `addVideoOwnerResourceUrl` の削除を確かめるので、削除を選ぶ
3. 移行を流す: dry-run → `--apply` → dry-run（対象 0 件を確かめる）
4. 代表のチームで、既存のメンバー共有資料が依頼カードに出ることを確かめる

新旧の併存を設けない理由と、その間の影響:

- 2 から 3 の間、新しい画面は旧項目を読まないため、既存のメンバー共有資料が依頼カードに出ない。3 の後に出る（再読み込み不要。`onSnapshot` で更新される）
- 2 の後も開いたままの旧画面で「登録する」を押すと、旧 callable が無いためエラーが出て登録されない。再読み込みで新しい画面になる
- 2 のうち Vercel の反映から Functions のデプロイまでの間、新しい画面で「登録する」を押すと、新しい callable がまだ無いためエラーが出て登録されない。Functions のデプロイ後に押し直せば登録される
- 同じ間に旧 Functions の `createVideoRequest` で作られた依頼には `ownerResourceUrls: []` が書かれる。3 の移行で空の配列として旧項目が消える
- どちらもデータを失わず、時間帯と手順で短くできるため、併存の callable や旧項目を読む互換コードは足さない。互換コードは後で消す作業と、移行が済んでいないことを隠す危険が残る

戻し方: リリースを戻す場合、前のリリースの画面・Functions は `ownerResourceUrls` だけを読むため、移行済みのメンバー共有資料は出なくなる（データは `memberResourceUrls` に残る）。戻した後に出す必要があれば、逆向き（`memberResourceUrls` → `ownerResourceUrls`）を同じ形で流す。逆向きのスクリプトは今回作らない（必要になったときに作る）。

## 受入条件

| ID    | 入力・操作                                                                                                                                                                                                                                                                                                | 期待結果                                                                                                                                                                                                                                                                    |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-1  | メンバーが、未完了で共有資料が 0 件の依頼カードを開く                                                                                                                                                                                                                                                     | ボタン「メンバー共有資料URLを追加」が出る。「オーナー」を含む文言は依頼カードに出ない                                                                                                                                                                                       |
| AC-2a | AC-1 のボタンを押し、`https://drive.google.com/x` を入れて「登録する」を押す                                                                                                                                                                                                                              | カードに見出し「メンバー共有資料（1件）」と「共有資料1」のリンク（`https://drive.google.com/x`）が出る。検証先: `tests/e2e/video-requests.spec.ts`（emulator プロジェクト）                                                                                                 |
| AC-2b | `memberResourceUrls: []` で `ownerResourceUrls` の無い依頼に、メンバーの uid で callable `addVideoMemberResourceUrl` を `url: "https://drive.google.com/x"` で呼ぶ                                                                                                                                        | 依頼に `memberResourceUrls: ["https://drive.google.com/x"]` が入り、`ownerResourceUrls` は作られない。`status` と、依頼に紐づくタスクの列は呼ぶ前と同じ。検証先: `tests/emulator/videoRequestMemberResourceUrls.test.ts`                                                    |
| AC-3  | スタッフが同じ依頼カードを開く                                                                                                                                                                                                                                                                            | 「メンバー共有資料URLを追加」は出ない（既存の E2E「スタッフの依頼カードに、メンバーのみの操作ボタンが出ない」がこの名前で通る）                                                                                                                                             |
| AC-4  | スタッフの uid で callable `addVideoMemberResourceUrl` を呼ぶ                                                                                                                                                                                                                                             | 権限エラーで、`memberResourceUrls` は変わらない（旧 callable と同じ判定）。検証先: `tests/emulator/videoRequestMemberResourceUrls.test.ts`（`members/{uid}` に `role: 'staff'` を置いて `.run`）                                                                            |
| AC-5  | `createVideoRequest` で依頼を作る                                                                                                                                                                                                                                                                         | ドキュメントに `memberResourceUrls: []` があり、`ownerResourceUrls` は無い。検証先: `tests/emulator/videoRequestMemberResourceUrls.test.ts`（`createVideoRequest.run`）                                                                                                     |
| AC-6  | Emulator に `ownerResourceUrls: ["https://a", "https://b"]` の依頼 A、`ownerResourceUrls: []` の依頼 B、`ownerResourceUrls: ["https://a"]` と `memberResourceUrls: ["https://c"]` の依頼 C、`ownerResourceUrls: "x"` の依頼 D、`ownerResourceUrls` の無い依頼 E を置き、スクリプトを `--apply` なしで流す | 対象 4 件・移す URL 3 件・旧項目だけ消す 1 件・配列でない 1 件（D のパス）を出し、終了コード 1。どのドキュメントも変わらない                                                                                                                                                |
| AC-7  | AC-6 の状態で `--apply` を付けて流す                                                                                                                                                                                                                                                                      | A は `memberResourceUrls: ["https://a", "https://b"]`、B は `ownerResourceUrls` が消え `memberResourceUrls` は作られない、C は `memberResourceUrls: ["https://c", "https://a"]`。A・B・C から `ownerResourceUrls` が消える。D・E は変わらない。終了コード 1（D が残るため） |
| AC-8  | AC-7 の後に `--apply` なしで流す                                                                                                                                                                                                                                                                          | 対象は D の 1 件だけ（配列でない）。A・B・C は対象に出ない                                                                                                                                                                                                                  |
| AC-9  | `src/`・`functions/src/`・`scripts/seed.mjs`・`tests/` を `ownerResourceUrls\|OwnerResourceUrl\|オーナー共有資料\|オーナー用資料` で grep する                                                                                                                                                            | 一致は移行スクリプト・そのテスト・`tests/emulator/videoRequestMemberResourceUrls.test.ts`（`ownerResourceUrls` が無いことの確認）だけ                                                                                                                                       |
| AC-10 | シード（`scripts/seed.mjs`）を入れて `/video-requests` を開く                                                                                                                                                                                                                                             | 共有資料のある依頼に「メンバー共有資料（1件）」が出る                                                                                                                                                                                                                       |

## 影響ファイル（想定）

- `functions/src/videoRequests/videoRequests.ts`（作成時の初期値、callable 名・書き込み項目・JSDoc）
- `src/types/videoRequests.ts`（項目名・JSDoc）
- `src/lib/repositories/videoRequests.ts`（読み取り、`httpsCallable` の名前）
- `src/app/(protected)/video-requests/page.tsx`（import、state・関数名、見出し・ボタンの文言）
- `scripts/seed.mjs`（4 か所の `ownerResourceUrls`）
- `scripts/migrate-member-resource-urls.mjs`（新規。一回性）
- `scripts/migration-runbook.md`（適用待ちの表と手順）
- `tests/emulator/migrateMemberResourceUrls.test.ts`（新規。AC-6〜AC-8。本番適用後にスクリプトと一緒に削除）
- `tests/e2e/video-requests.spec.ts`（`MEMBER_ONLY_BUTTONS` のボタン名。AC-2a の登録と表示の確認を足す。既存に登録の E2E は無い）
- `tests/emulator/videoRequestMemberResourceUrls.test.ts`（新規。AC-2b・AC-4・AC-5。`videoRequestTaskItems.test.ts` と同じく Admin SDK で Firestore を置き・読み、callable を `.run` で呼ぶ。移行後も残す）

## 制約・注意

- 権限: 変わらない（メンバーのみ。Functions で強制）
- デプロイ: Functions の再デプロイが必要（旧 callable の削除を含む）。`firestore.rules`・索引の変更は無い
- 外部サービス: Discord への投稿は無い（共有資料は Discord に送らない）。移行も Discord・通知に触れない
- 同時実行: 移行スクリプトを同時に 2 つ流さない（`arrayUnion` のため流し直しは安全だが、出力の件数が食い違う）

## 用語追加候補

- **メンバー共有資料**: メンバーが動画依頼に登録する、プロジェクトファイル・素材などの URL。納品URLとは別に並び、追加しても納品扱いにならない。共通用語には追加しない（仕様レビューで確定）。共通用語は「動画依頼（VideoRequest）」の粒度までで、同列の「納品URL」も載っていないため、定義は正本 `video-request/flows.md` に置く

## ユーザーへの質問

- 根拠: Issue #472 本文（正本・実装の該当箇所）、Issue のコメントのユーザー判断「表示名に加えて内部名（`ownerResourceUrls`・`addVideoOwnerResourceUrl`）も改名し、既存データを移行する」
- 比較した名称
  - 採用: `memberResourceUrls` / 「メンバー共有資料」。ロール用語「メンバー」に揃え、登録できるロールと名前が一致する。Issue の題「メンバーの共有資料に移行する」と一致する
  - 不採用: `resourceUrls` / 「共有資料」（ロール名を外す）。ロールの名前が変わっても改名が要らない利点はあるが、指示の「ロール用語に合わせる」と、納品URL（編集者が出す）との区別が名前から消えるため採らない
- 比較した移行の方式（patterns の軸「既存との関係」: 既存を置き換え / 併存）
  - 採用: 併存なし。デプロイ直後に一回性スクリプトで移し、旧項目を消す。過去の一回性移行（`scripts/migration-runbook.md` の削除済み一覧）と同じ形
  - 不採用: 新旧 callable の併存＋読み取りの互換（`memberResourceUrls ?? ownerResourceUrls`）。影響は画面の短時間の欠けと旧タブのエラーだけで、データを失わない。互換コードを後で消す PR が増え、移行漏れを隠す
- 仮定: 本番の `ownerResourceUrls` は配列だけで、件数は少ない（全件の読み取りで足りる）。前日の dry-run で確かめる
- 確定した点: 「メンバー共有資料」は共通用語に追加しない（仕様レビューで妥当と判断。理由は「用語追加候補」）
