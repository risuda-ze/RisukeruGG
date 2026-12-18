# 最終レポート PR #588（lint の型情報つきルール・層の制限・TODO の Issue 番号必須）

## 二次レビュー結果まとめ

- 最終セットの結論: 1 セット目（scope=full）で一次合格（要修正 0 件）・二次 pass。一次は AC-1〜AC-5 ごとにテストケース T-01〜T-19 を作り、追加ルールが効くことを違反入りの一時ファイルで確認、`src/lib` へ移した Firestore 操作が同じパス・値・順序で書くことを一時ユニットテストで確認、CI 全 pass とローカルの `pnpm verify` 合格を確認した。二次は 4 件の指摘の事実（ファイル:行）をコードで確かめ、呼び出し元の差し替えと範囲外の起票を確認して妥当とした
- 二次が不適切と判定した一次の指摘: なし
- 別 Issue に切り出した指摘・関連 Issue:
  - #589 【Lint】firebase/firestore の層の制限が動的 import を検出せず、src/stores/auth.ts に Firestore の購読が残る
  - #587 【Lint】no-unnecessary-condition・no-non-null-assertion・prefer-nullish-coalescing を入れる
  - #584 E2E: スケジュール管理のログイン後のジャーニーが無い（schedule.spec.ts の TODO）

| セット | 範囲 | 一次判定 | 二次判定 | 主な指摘・判断 |
| ------ | ---- | -------- | -------- | -------------- |
| 1 | full | 合格（要修正 0） | pass | R-1 動的 import の見逃し（#589 へ）、R-2 不要な括弧、R-3 TODO 判定の見逃し、R-4 トグルが戻らない従来挙動。いずれも推奨・要確認で、二次も妥当と判定 |

### 残した推奨・要確認（この PR では直していない）

- R-2（推奨・任意）: 自動修正で `as` を外した跡に `(err).message`・`(snap.data())` のような不要な括弧が 4 か所残る（settings/contact/page.tsx、settings/profile/page.tsx、handleRisukerugg.ts、repositories/aiSettings.ts）。CI は Prettier を検査しないため通る。動作への影響なし
- R-3（推奨・任意）: `eslint-rules/todo-needs-issue.mjs` の Issue 番号判定 `/#\d+/` がコメント内のどこでも一致するため、`// TODO: 色を #333 にする` のようなコメントを見逃す。マーカーの直後に位置を絞れば防げる。今のコードに実害はない
- R-4（要確認・仕様判断）: Discord 設定の通知トグルの保存が失敗すると、トーストは出るがトグルは切り替えた状態のまま。前からの挙動で、この PR は無表示だった失敗にトーストを足しただけ。巻き戻すかどうかは仕様で決める

## 画面の変更

画面の見た目を変える変更は無い。変わるのは失敗したときの表示だけ。

- Discord 設定: 通知トグルの保存失敗で「保存に失敗しました。もう一度お試しください。」のトースト（前は無表示）
- Discord 設定: Bot 接続直後の設定の再読込失敗で「設定の読み込みに失敗しました」（前は無表示）
- 404 画面: Service Worker の更新チェック・一覧取得の失敗を `console.warn` に出す（見た目は同じ）

共有 Emulator が停止中で起動・seed ができないため、ログイン後の画面は撮影していない。撮れたのは未認証の画面だけ。

| 画面・操作 | 変更前 | 変更後 |
| ---------- | ------ | ------ |
| 存在しない URL を開く（404 画面。アプリ由来のエラー・警告なし、Service Worker 関連のエラーなし） | 見た目の変更なし | ![404 画面](after-not-found.png) |
| /login を開く（コンソールのエラー・警告 0） | 見た目の変更なし | ![ログイン画面](after-login.png) |

## lint / E2E 定義の変更

| 変更 | 内容 | 理由（finding Issue など） |
| ---- | ---- | -------------------------- |
| eslint.config.mjs | 型情報つきルールを error で追加: no-deprecated、no-floating-promises、no-misused-promises（JSX 属性の async は許す）、switch-exhaustiveness-check、consistent-type-imports、no-unnecessary-type-assertion、restrict-template-expressions | #356（AGENTS.md の要修正基準のうち機械で検査できるもの） |
| eslint.config.mjs | 空の `.catch(() => {})` / `.catch(function () {})` を禁止（lint 対象の全ファイル）。`src/**/*.tsx` は ui 部品ルールと同じ配列に並べて上書きで消えないようにした | 例外の握りつぶし防止（#356） |
| eslint.config.mjs | `firebase/firestore` の import を `src/lib/` 以外の src で禁止。`src/lib/**` は Base UI の制限だけ残す | 層の制限（#356）。動的 import は対象外で #589 |
| eslint-rules/index.mjs・todo-needs-issue.mjs（新規） | ローカルプラグイン。Issue 番号のない TODO / FIXME コメントを検出する | Issue 番号のない TODO 禁止（#356）。#335 も同じ基盤に足せる |
| tests/e2e/schedule.spec.ts | コメントの `TODO:` を `TODO(#584):` に変えただけ。テストの動きは同じ | 新ルールの既存違反の解消 |

- 違反したときのエラーメッセージ例（`src/components/` の既存ファイル名で一時コードを lint して出たもの）:
  - `TODO には対応する Issue 番号を書く（例: TODO(#123): …）。Issue が無ければ起票してから書く。` (local/todo-needs-issue)
  - `'firebase/firestore' import is restricted from being used by a pattern. firebase/firestore は src/lib/ の中だけで使う（src/lib/repositories/* など）。画面・store からはその関数を呼ぶ。` (no-restricted-imports)
  - `空の .catch(() => {}) で失敗を握りつぶさない。console.warn / console.error で記録する、画面に出す、呼び出し元に投げ返すのいずれかにする。` (no-restricted-syntax)
- 既存コードの違反件数と、この PR での修正件数（すべて修正済み、抑制コメントの追加 0 件）: no-deprecated 22、no-floating-promises 5、no-misused-promises 3、空 catch 7、consistent-type-imports 54、no-unnecessary-type-assertion 156、restrict-template-expressions 13、firebase/firestore の import 4 ファイル、TODO 1
- 規則が効くことのテスト: `tests/unit/eslint-rules/failureAndLayerRules.test.ts`（空 catch と層の制限、上書きで ui 部品ルール・Base UI 制限が消えないこと）、`tests/unit/eslint-rules/todoNeedsIssue.test.ts`
- CI の実行時間・必須チェックへの影響: 型情報つきルールで `pnpm lint` 全体が約 57 秒（決定どおり許容）。CI の Lint & TypeScript ジョブは 1 分 33 秒で pass。必須チェックの構成は変えていない

## 人が確認すべき点

ログイン後の画面は CI の E2E（emulator）と unit・typecheck でのみ確認していて、エージェントは実画面を動かしていない。マージ前に次を手で確かめる。

1. プロフィール設定で表示名を変えて保存 → 成功表示。サイドバーやメンバー一覧の名前も変わる（users と members の両方に書かれる）
2. チーム画面でチーム名を変えて保存 → モーダルが閉じ、新しい名前が出る
3. テーマを切り替える → 切り替わり、再読込後も保たれる
4. チーム設定の動画依頼の設定を開く → 保存済みの値が入っている。変更して保存 →「保存しました。次の動画依頼から適用されます。」
5. Discord 設定の通知トグルを、ネットワークを切った状態で切り替える →「保存に失敗しました。もう一度お試しください。」のトースト。このときトグルが戻らない（R-4）のを許すかを判断する

ほかに判断が要る点:

- R-2・R-3 をこの PR で直すか、後回しにするか（どちらも動作に影響なし）
- `/api/ai/extract` は生成結果が不正なときのエラー型が `NoObjectGeneratedError` から `NoOutputGeneratedError` に変わる（どちらも 500。src から呼ばれていないルート）
