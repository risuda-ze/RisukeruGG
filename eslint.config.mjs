import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import localRules from './eslint-rules/index.mjs';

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

// 例外の握りつぶし（空の .catch(() => {})）を禁止する。失敗は記録するか呼び出し元に返す
const emptyCatchRules = [
  {
    selector:
      "CallExpression[callee.property.name='catch'] > :matches(ArrowFunctionExpression, FunctionExpression).arguments[body.type='BlockStatement'][body.body.length=0]",
    message:
      '空の .catch(() => {}) で失敗を握りつぶさない。console.warn / console.error で記録する、画面に出す、呼び出し元に投げ返すのいずれかにする。',
  },
];

const baseUiImport = {
  group: ['@base-ui/react', '@base-ui/react/*'],
  message:
    'Base UI は src/components/ui の部品の中だけで使う。画面からは ui の部品を使う（UI-024 / UI-025）。',
};
// 層の制限: Firestore の読み書きは src/lib/ に集める
const firestoreImport = {
  group: ['firebase/firestore'],
  message:
    'firebase/firestore は src/lib/ の中だけで使う（src/lib/repositories/* など）。画面・store からはその関数を呼ぶ。',
};
// 動的 import は no-restricted-imports の対象外なので、構文で止める。
// テンプレート文字列は Literal に一致しないので別に指定する（式を含むものは読み込み先が決まらないので対象外）
const firestoreModule = String.raw`/^firebase\/firestore(\/|$)/`;
const firestoreDynamicImportRules = [
  `ImportExpression[source.value=${firestoreModule}]`,
  `ImportExpression > TemplateLiteral.source[expressions.length=0][quasis.0.value.raw=${firestoreModule}]`,
].map((selector) => ({
  selector,
  message:
    'firebase/firestore は動的 import（await import(…)）でも src/lib/ の中だけで使う。Firestore の読み書きを 1 か所に集めるため。画面・store からは src/lib/repositories/* の関数を呼ぶ。',
}));

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // 効いていない eslint-disable を残さない
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    plugins: { local: localRules },
    rules: {
      eqeqeq: ['error', 'smart'],
      'local/todo-needs-issue': 'error',
      'local/max-comment-lines': 'warn',
      // src では下のブロックが上書きするので、そちらにも emptyCatchRules を並べる
      'no-restricted-syntax': ['error', ...emptyCatchRules],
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
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-expect-error': true }],
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-deprecated': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      // JSX の onClick={async () => …} は React が戻り値を使わないので許す
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { attributes: false } },
      ],
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/restrict-template-expressions': 'error',
      // 実行時にありうる値を守る条件は消さず、型を実態に合わせる（`| undefined` を足す・zod で検証する）
      '@typescript-eslint/no-unnecessary-condition': 'error',
      // `!` の代わりに絞り込むか、明示的にエラーにする。テストは tests/helpers/defined.ts の defined()
      '@typescript-eslint/no-non-null-assertion': 'error',
      // 空文字・0・false でも右辺を使いたいときは、`||` ではなく明示的な比較で書く
      '@typescript-eslint/prefer-nullish-coalescing': 'error',
    },
  },
  {
    // no-restricted-syntax を別の設定で足すと上書きになる。足すときは、重なるブロックすべてに並べる
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/**'],
    rules: {
      'no-restricted-syntax': ['error', ...emptyCatchRules, ...firestoreDynamicImportRules],
    },
  },
  {
    files: ['src/**/*.tsx'],
    ignores: ['src/components/ui/**', 'src/lib/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...emptyCatchRules,
        ...firestoreDynamicImportRules,
        ...uiPartsRulesExceptCard,
        ...cardRules,
      ],
    },
  },
  {
    files: ['src/lib/**/*.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...emptyCatchRules,
        ...uiPartsRulesExceptCard,
        ...cardRules,
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/components/ui/**'],
    rules: {
      // no-restricted-imports も別の設定で足すと上書きになる。src/lib と ui 部品の分は下のブロックで指定する
      'no-restricted-imports': ['error', { patterns: [baseUiImport, firestoreImport] }],
    },
  },
  {
    files: ['src/lib/**/*.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', { patterns: [baseUiImport] }] },
  },
  {
    files: ['src/components/ui/**/*.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', { patterns: [firestoreImport] }] },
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
    // VS Code の拡張機能が作るファイル（git 管理外）
    '.github/modernize/**',
  ]),
]);

export default eslintConfig;
