import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

// className の文字列（cn() の引数・テンプレート文字列も含む）が、空白区切りのクラス名をすべて含むか。
// esquery のセレクターの正規表現では \b が効かないため、空白か端で区切る
const hasClasses = (...patterns) =>
  patterns.map((p) => String.raw`(?=.*(^|\s)${p}(\s|$))`).join('');
const classNameMatches = (regex, message) => [
  { selector: `JSXAttribute[name.name='className'] Literal[value=/${regex}/]`, message },
  {
    selector: `JSXAttribute[name.name='className'] TemplateElement[value.raw=/${regex}/]`,
    message,
  },
];

// UI は src/components/ui/* の部品を使い、独自のボタン・カード・バッジ・モーダルを実装しない（UI-022 / UI-024 / UI-025）。
// ponytail: 既存の違反は eslint-suppressions.json でファイルごとの件数を抑制している。#357 で部品に置き換えて抑制を無くす
const uiPartsRules = [
  {
    selector: "JSXOpeningElement[name.name='button']",
    message:
      '素の <button> ではなく src/components/ui の Button を使う（UI-024）。リンクなどボタン以外の要素に見た目だけ当てるなら buttonVariants()。',
  },
  {
    selector:
      "JSXOpeningElement[name.name='dialog'], JSXAttribute[name.name='role'][value.value='dialog']",
    message:
      'ダイアログを手作りしない。Modal、大型の専用モーダルは DialogShell を使う（UI-025）。フォーカストラップ・Esc・スクロールロックを部品に任せるため。',
  },
  ...classNameMatches(
    hasClasses('fixed', 'inset-0'),
    '`fixed inset-0` のオーバーレイを手書きしない。Modal / DialogShell を使う（UI-025）。'
  ),
  ...classNameMatches(
    hasClasses('bg-card', 'border') + String.raw`(?=.*(^|\s)rounded)`,
    'カードの外枠（bg-card + border + rounded）を手書きしない。Card の variant / accent / interactive / noPadding で表す（UI-022）。'
  ),
  ...classNameMatches(
    hasClasses('rounded-full', String.raw`text-(xs|\[1[01]px\])`) + String.raw`(?=.*(^|\s)px-)`,
    'バッジ・ピルを手書きしない。Badge（見た目だけなら badgeVariants()）、押せるものなら Button を使う（UI-024）。'
  ),
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ['src/**/*.tsx'],
    ignores: ['src/components/ui/**'],
    rules: {
      // no-restricted-syntax を別の設定で足すと上書きになる。足すときは uiPartsRules と並べる
      'no-restricted-syntax': ['error', ...uiPartsRules],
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
