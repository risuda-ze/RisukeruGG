import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

// className の文字列（cn() の引数・テンプレート文字列も含む）が、空白区切りのクラス名をすべて含むか。
// esquery のセレクターの正規表現では \b が効かないため、空白か端で区切る。
// テンプレート文字列は改行を含むため、. ではなく [\s\S] で先を読む
const hasClasses = (...patterns) =>
  patterns.map((p) => String.raw`(?=[\s\S]*(^|\s)${p}(\s|$))`).join('');
const lacksClasses = (...patterns) =>
  patterns.map((p) => String.raw`(?![\s\S]*(^|\s)${p}(\s|$))`).join('');
const classNameMatches = (regex, message, attribute = "JSXAttribute[name.name='className']") => [
  { selector: `${attribute} Literal[value=/${regex}/]`, message },
  { selector: `${attribute} TemplateElement[value.raw=/${regex}/]`, message },
];

// UI は src/components/ui/* の部品を使い、独自のボタン・カード・バッジ・モーダルを実装しない（UI-022 / UI-024 / UI-025）。
// ponytail: 既存の違反は eslint-suppressions.json でファイルごとの件数を抑制している（件数は no-restricted-syntax
// 全体で数えるため、同じファイルで 1 件直して別の種類を 1 件足すと通る）。#357 で部品に置き換えて抑制を無くす
const uiPartsRulesExceptCard = [
  {
    selector:
      "JSXOpeningElement[name.name='button'], JSXOpeningElement[name.property.name='button']",
    message:
      '素の <button> ではなく src/components/ui の Button を使う（UI-024）。リンクなどボタン以外の要素に見た目だけ当てるなら buttonVariants()。',
  },
  {
    selector:
      "JSXOpeningElement[name.name='dialog'], JSXAttribute[name.name='role'] Literal[value=/^(alert)?dialog$/]",
    message:
      'ダイアログを手作りしない。Modal、大型の専用モーダルは DialogShell を使う（UI-025）。フォーカストラップ・Esc・スクロールロックを部品に任せるため。',
  },
  ...classNameMatches(
    hasClasses('fixed', 'inset-0'),
    '`fixed inset-0` のオーバーレイを手書きしない。Modal / DialogShell を使う（UI-025）。'
  ),
  ...classNameMatches(
    hasClasses('rounded-full', String.raw`text-(xs|\[1[01]px\])`) +
      String.raw`(?=[\s\S]*(^|\s)px-)`,
    'バッジ・ピルを手書きしない。Badge（見た目だけなら badgeVariants()）、押せるものなら Button を使う（UI-024）。'
  ),
];
// UI-022 の対象外（ポップオーバー・ドロップダウンのように absolute / fixed で浮かせるもの、
// モーダル＝ DialogShell の className とその直下の本体）は除く
const cardRules = classNameMatches(
  '^' +
    hasClasses('bg-card', 'border') +
    String.raw`(?=[\s\S]*(^|\s)rounded)` +
    lacksClasses('absolute', 'fixed'),
  'カードの外枠（bg-card + border + rounded）を手書きしない。Card の variant / accent / interactive / noPadding で表す（UI-022）。',
  "JSXElement:not([openingElement.name.name='DialogShell']):not(JSXElement[openingElement.name.name='DialogShell'] > JSXElement) > JSXOpeningElement > JSXAttribute[name.name='className']"
);

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ['src/**/*.tsx'],
    ignores: ['src/components/ui/**'],
    rules: {
      // no-restricted-syntax を別の設定で足すと上書きになる。足すときは下のルールと並べる
      'no-restricted-syntax': ['error', ...uiPartsRulesExceptCard, ...cardRules],
    },
  },
  {
    // ドラッグ＆ドロップの制約で Card に載せ替えられないため、カードの手書きだけ認める（UI-022 の例外）
    files: ['src/components/kanban/TaskCard.tsx'],
    rules: { 'no-restricted-syntax': ['error', ...uiPartsRulesExceptCard] },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/components/ui/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@base-ui/react', '@base-ui/react/*'],
              message:
                'Base UI は src/components/ui の部品の中だけで使う。画面からは ui の部品を使う（UI-024 / UI-025）。',
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
  ]),
]);

export default eslintConfig;
