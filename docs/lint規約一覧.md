# lint 規約一覧

CI（`pnpm verify`）で機械的に弾いている項目と、その理由の一覧。設定の正本は `eslint.config.mjs`。
ルール・`no-restricted-syntax` などの項目を追加・削除・変更したら、同じ PR でこの表を更新する（lint-from-findings スキル）。
テスト（`tests/unit/eslint-rules/lintRuleDoc.test.ts`）が検出するのは、ルール名の食い違いと、`no-restricted-syntax`・`no-restricted-imports` の項目数の違いだけ。表の中身や、項目を 1 つ足して 1 つ消した場合は人が確かめる。

## プロジェクト独自ルール

`eslint.config.mjs` でプロジェクトが明示的に設定しているルール。特記のないものは error。由来は元になった Issue 番号。

### 自作ルール（`eslint-rules/*.mjs`）

| ルール                                                                   | 弾くもの                                                                                                                                           | 理由                                       | 由来      |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | --------- |
| `local/todo-needs-issue`                                                 | 直後に Issue 番号（`(#123)` か ` #123`）のない `TODO`・`FIXME` コメント                                                                            | 番号のない印は放置される                   | #356      |
| `local/max-comment-lines`（warn。`--max-warnings 0` で lint は失敗する） | 行を空けずに 3 行以上続くコメント（`//`・`/* */`・JSX のコメント）。宣言・プロパティ・型のメンバーの直前の JSDoc（`/**`）と 1 行目の `#!` は対象外 | 長い説明は読まれず、コードとずれたまま残る | #335 #597 |

### `no-restricted-syntax` の項目

| 項目                    | 対象                                                                      | 弾くもの                                                                                                                              | 理由                                                                                       | 由来 |
| ----------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ---- |
| 空の catch              | リポジトリ全体                                                            | 空の `.catch(() => {})`                                                                                                               | 失敗を握りつぶさない。記録する・画面に出す・呼び出し元に投げ返す                           | #356 |
| Firestore の動的 import | `src/`（`src/lib/` を除く）                                               | `import('firebase/firestore')`（サブパス、式のないテンプレート文字列も含む）                                                          | Firestore の読み書きを `src/lib/` に集める。`no-restricted-imports` は動的 import を見ない | #589 |
| 素のボタン              | `src/**/*.tsx`（`src/components/ui/` を除く。以下の ui 部品の項目も同じ） | `<button>`・`<motion.button>`                                                                                                         | `src/components/ui` の Button を使う（UI-024）                                             | #357 |
| 手作りのダイアログ      | 同上                                                                      | `<dialog>`、`role="dialog"`・`role="alertdialog"`                                                                                     | Modal / DialogShell にフォーカストラップ・Esc・スクロールロックを任せる（UI-025）          | #357 |
| 手書きのオーバーレイ    | 同上                                                                      | className の `fixed inset-0`                                                                                                          | Modal / DialogShell を使う（UI-025）                                                       | #357 |
| 手書きのバッジ          | 同上                                                                      | className の `rounded-full` + `text-xs`（`text-[10px]`・`text-[11px]`）+ `px-*`                                                       | Badge、押せるものは Button を使う（UI-024）                                                | #357 |
| 手書きのカード          | 同上                                                                      | className の `bg-card` + `border` + `rounded*`。`absolute`・`fixed` で浮かせるもの、DialogShell の className とその直下の要素は対象外 | Card の variant で表す（UI-022）                                                           | #357 |

### `no-restricted-imports` の項目

| 項目      | 対象                                  | 弾くもの                                       | 理由                                                | 由来 |
| --------- | ------------------------------------- | ---------------------------------------------- | --------------------------------------------------- | ---- |
| Base UI   | `src/`（`src/components/ui/` を除く） | `@base-ui/react`・`@base-ui/react/*` の import | Base UI は ui 部品の中だけで使う（UI-024 / UI-025） | #357 |
| Firestore | `src/`（`src/lib/` を除く）           | `firebase/firestore` の import                 | Firestore の読み書きを `src/lib/` に集める          | #356 |

### ESLint 本体のルール・設定

| ルール                                                                | 弾くもの                              | 理由                                                                       | 由来 |
| --------------------------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------- | ---- |
| `eqeqeq`（`smart`）                                                   | `==`・`!=`（null との比較などを除く） | 暗黙の型変換による誤判定を防ぐ                                             | #356 |
| `no-empty`（`allowEmptyCatch: false`）                                | 空のブロック、空の `catch {}`         | 例外を握りつぶさない                                                       | #356 |
| `prefer-const`                                                        | 再代入しない `let`                    | 再代入の有無を宣言で示す                                                   | #356 |
| `no-param-reassign`                                                   | 引数への再代入                        | 呼び出し元から見た値と食い違わせない                                       | #356 |
| `no-console`（`src/`・`functions/src/` だけ。`warn`・`error` は許す） | `console.log` など                    | アプリ・Functions のログは warn / error だけにする。調査用の出力を残さない | #356 |
| `reportUnusedDisableDirectives`                                       | 効いていない `eslint-disable`         | 不要になった抑制を残さない                                                 | #356 |

### typescript-eslint のルール（`*.ts`・`*.tsx`・`*.mts`・`*.cts`）

| ルール                                                         | 弾くもの                                                                                  | 理由                                                                                                                                                       | 由来      |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `@typescript-eslint/no-unused-vars`（引数の `_` 始まりは許す） | 未使用の変数・import・引数                                                                | 死んだコードを残さない                                                                                                                                     | #356      |
| `@typescript-eslint/no-explicit-any`                           | 明示的な `any`                                                                            | 型検査を外さない                                                                                                                                           | #356      |
| `@typescript-eslint/ban-ts-comment`                            | `@ts-ignore`・`@ts-nocheck`・`@ts-expect-error`（説明付きも）                             | 型エラーを抑制で隠さない                                                                                                                                   | #356 #469 |
| `@typescript-eslint/only-throw-error`                          | Error 以外の値の `throw`                                                                  | スタックトレースと `instanceof Error` の判定を保つ                                                                                                         | #356      |
| `@typescript-eslint/await-thenable`                            | Promise でない値への `await`                                                              | 待つ必要のない値への await は、待ち忘れ・取り違えの印                                                                                                      | #356      |
| `@typescript-eslint/no-deprecated`                             | 非推奨（`@deprecated`）の API の使用                                                      | 非推奨 API を新しく使わない                                                                                                                                | #356      |
| `@typescript-eslint/no-floating-promises`                      | 待たず、失敗も処理しない Promise                                                          | 失敗を未処理のまま捨てない                                                                                                                                 | #356      |
| `@typescript-eslint/no-misused-promises`（JSX の属性は許す）   | 条件式や、戻り値を使わない場所に渡す Promise・async 関数                                  | 常に真になる条件と、待たれない失敗を防ぐ                                                                                                                   | #356      |
| `@typescript-eslint/switch-exhaustiveness-check`               | union の値を網羅しない `switch`                                                           | 値を足したときの分岐漏れを防ぐ                                                                                                                             | #356      |
| `@typescript-eslint/consistent-type-imports`                   | 型だけの import を `import type` にしないもの                                             | 型のためだけに実行時の読み込みを作らない                                                                                                                   | #356      |
| `@typescript-eslint/no-unnecessary-type-assertion`             | 型を変えない `as`・`!`                                                                    | 不要な型の上書きを残さない                                                                                                                                 | #356      |
| `@typescript-eslint/restrict-template-expressions`             | テンプレート文字列へのオブジェクトなどの埋め込み                                          | `[object Object]`・`undefined` の出力を防ぐ                                                                                                                | #356      |
| `@typescript-eslint/no-unnecessary-condition`                  | 型の上で結果が決まっている条件（常に真・常に偽の `if`、null にならない値への `?.`・`??`） | 死んだ分岐を残さない。実行時にありうる値を守る条件は消さず、型を実態に合わせる（`\| undefined` を足す・zod で検証する）                                    | #587      |
| `@typescript-eslint/no-non-null-assertion`                     | 非 null アサーション（`value!`）                                                          | null / undefined のときの扱いを型検査から隠さない。絞り込むか、明示的にエラーにする。テストでは `tests/helpers/defined.ts` の `defined()` で存在を検証する | #587      |
| `@typescript-eslint/prefer-nullish-coalescing`                 | null / undefined の既定値に使う `\|\|`（`??` で書けるもの）                               | 空文字・0・false を既定値に置き換えない。空文字・0 でも右辺を使いたいときは、明示的な比較で書く                                                            | #587      |

## 採用しているプリセット

| プリセット                                            | 主に弾くもの                                                                 | 理由                                    |
| ----------------------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------- |
| `eslint-config-next/core-web-vitals`                  | React Hooks の規則違反、`<img>`・`<a>` の直書きなど Next.js の非推奨パターン | 描画バグと Core Web Vitals の劣化を防ぐ |
| `eslint-config-next/typescript`                       | typescript-eslint 推奨（明示的な `any`、未使用変数など）                     | 型安全性を保ち、死んだコードを残さない  |
| `tsconfig.json` の `strict: true`（`pnpm typecheck`） | 暗黙の `any`、null 未チェック                                                | 実行時の undefined 参照を型で防ぐ       |
| Prettier（`.prettierrc`）                             | 書式の差異                                                                   | レビューを書式の議論に使わない          |
