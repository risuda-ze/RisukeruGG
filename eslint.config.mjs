import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

// className の文字列（cn() の引数・テンプレート文字列も含む）が、空白区切りのクラス名をすべて含むか。
// esquery のセレクターの正規表現では \b が効かないため、空白か端で区切る
const hasClasses = (...patterns) =>
  patterns.map((p) => String.raw`(?=.*(^|\s)${p}(\s|$))`).join('');
const lacksClasses = (...patterns) =>
  patterns.map((p) => String.raw`(?!.*(^|\s)${p}(\s|$))`).join('');
const classNameMatches = (regex, message, attribute = "JSXAttribute[name.name='className']") => [
  { selector: `${attribute} Literal[value=/${regex}/]`, message },
  { selector: `${attribute} TemplateElement[value.raw=/${regex}/]`, message },
];

// UI は src/components/ui/* の部品を使い、独自のボタン・カード・バッジ・モーダルを実装しない（UI-022 / UI-024 / UI-025）。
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
    hasClasses('rounded-full', String.raw`text-(xs|\[1[01]px\])`) + String.raw`(?=.*(^|\s)px-)`,
    'バッジ・ピルを手書きしない。Badge（見た目だけなら badgeVariants()）、押せるものなら Button を使う（UI-024）。'
  ),
];
// UI-022 の対象外（ポップオーバー・ドロップダウンのように absolute / fixed で浮かせるもの、
// モーダル＝ DialogShell の className とその直下の本体）は除く
const cardRules = classNameMatches(
  '^' +
    hasClasses('bg-card', 'border') +
    String.raw`(?=.*(^|\s)rounded)` +
    lacksClasses('absolute', 'fixed'),
  'カードの外枠（bg-card + border + rounded）を手書きしない。Card の variant / accent / interactive / noPadding で表す（UI-022）。',
  "JSXElement:not([openingElement.name.name='DialogShell']):not(JSXElement[openingElement.name.name='DialogShell'] > JSXElement) > JSXOpeningElement > JSXAttribute[name.name='className']"
);

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // 効いていない eslint-disable を残さない
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      eqeqeq: ['error', 'smart'],
      'no-empty': ['error', { allowEmptyCatch: false }],
      'prefer-const': 'error',
      'no-param-reassign': 'error',
    },
  },
  {
    // アプリ・Functions のログは warn / error だけ。scripts・workers は標準出力が結果なので対象外
    files: ['src/**', 'functions/src/**'],
    rules: { 'no-console': ['error', { allow: ['warn', 'error'] }] },
  },
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      // 引数の _ 始まりは「使わないが型・位置のために受ける」印として許す
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': 'error',
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/await-thenable': 'error',
    },
  },
  {
    files: ['src/**/*.tsx'],
    ignores: ['src/components/ui/**'],
    rules: {
      // no-restricted-syntax を別の設定で足すと上書きになる。足すときは下のルールと並べる
      'no-restricted-syntax': ['error', ...uiPartsRulesExceptCard, ...cardRules],
    },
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
    // ビルド成果物・テスト結果・ほかの worktree
    'functions/lib/**',
    'coverage/**',
    'playwright-report/**',
    'test-results/**',
    'review-artifacts/**',
    '.claude/**',
    '.clone/**',
  ]),
]);

export default eslintConfig;
