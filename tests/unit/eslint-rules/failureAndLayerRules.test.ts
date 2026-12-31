// @vitest-environment node
// 空の .catch(() => {}) の禁止と「firebase/firestore は src/lib の中だけ」（静的・動的 import）が、ui 部品のルールと重なるファイルでも上書きされずに効くことと、説明付きの @ts-expect-error の禁止を確かめる
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

// 型情報（プロジェクト全体の読み込み）は使わないので切る
const eslint = new ESLint({
  overrideConfig: { languageOptions: { parserOptions: { projectService: false } } },
  ruleFilter: ({ ruleId }) =>
    ruleId === 'no-restricted-syntax' ||
    ruleId === 'no-restricted-imports' ||
    ruleId === '@typescript-eslint/ban-ts-comment',
});

/** 指定パスのファイルとして lint し、指摘のメッセージを返す */
async function messages(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.map((m) => `${m.ruleId}: ${m.message}`);
}

const EMPTY_CATCH = 'export const f = (p: Promise<void>) => p.catch(() => {});\n';
const FIRESTORE = "import { doc } from 'firebase/firestore';\nexport const d = doc;\n";
const FIRESTORE_DYNAMIC = "export const load = () => import('firebase/firestore');\n";

// 初回の lint で設定と Next.js のプラグインを読み込む。どのテストを単体で実行しても済んでいるよう、describe の外に置く
beforeAll(async () => {
  await eslint.lintText('', { filePath: 'src/components/sample/Sample.tsx' });
}, 60_000);

describe('空の .catch(() => {}) の禁止', () => {
  it.each([
    ['src の .tsx（ui 部品のルールと同じ設定）', 'src/components/sample/Sample.tsx'],
    ['src の .ts', 'src/lib/sample.ts'],
    ['functions', 'functions/src/sample.ts'],
    ['scripts', 'scripts/sample.mjs'],
    ['tests', 'tests/unit/sample.test.ts'],
  ])('%s で検出する', async (_name, filePath) => {
    const code = filePath.endsWith('.mjs')
      ? EMPTY_CATCH.replace(': Promise<void>', '')
      : EMPTY_CATCH;
    expect(await messages(code, filePath)).toEqual([
      expect.stringContaining('空の .catch(() => {})'),
    ]);
  });

  it('function 式の空の catch も検出する', async () => {
    const code = 'export const f = (p: Promise<void>) => p.catch(function () {});\n';
    expect(await messages(code, 'src/lib/sample.ts')).toHaveLength(1);
  });

  it.each([
    [
      'ログを出す catch',
      'export const f = (p: Promise<void>) => p.catch((e) => console.error(e));\n',
    ],
    ['then の空の関数', 'export const f = (p: Promise<void>) => p.then(() => {});\n'],
  ])('%s は検出しない', async (_name, code) => {
    expect(await messages(code, 'src/lib/sample.ts')).toEqual([]);
  });

  it('ui 部品のルールも同じファイルで効いたまま', async () => {
    const code = `${EMPTY_CATCH}export function S() { return <button type="button">x</button>; }\n`;
    expect(await messages(code, 'src/components/sample/Sample.tsx')).toHaveLength(2);
  });
});

describe('firebase/firestore は src/lib の中だけ', () => {
  it.each([
    ['画面', 'src/app/sample/page.tsx'],
    ['部品', 'src/components/sample/Sample.tsx'],
    ['store', 'src/stores/sample.ts'],
    ['src/components/ui の部品', 'src/components/ui/Sample.tsx'],
  ])('%s では検出する', async (_name, filePath) => {
    expect(await messages(FIRESTORE, filePath)).toEqual([
      expect.stringContaining('firebase/firestore は src/lib/ の中だけ'),
    ]);
  });

  it('src/lib の中は許す', async () => {
    expect(await messages(FIRESTORE, 'src/lib/repositories/sample.ts')).toEqual([]);
  });

  it('src/lib の中でも Base UI の import は検出する', async () => {
    const code = "import { mergeProps } from '@base-ui/react';\nexport const m = mergeProps;\n";
    expect(await messages(code, 'src/lib/sample.ts')).toHaveLength(1);
  });

  it('src/components/ui の中では Base UI の import を許す', async () => {
    const code = "import { mergeProps } from '@base-ui/react';\nexport const m = mergeProps;\n";
    expect(await messages(code, 'src/components/ui/Sample.tsx')).toEqual([]);
  });

  it('画面では Base UI と Firestore の両方を検出する', async () => {
    const code = `${FIRESTORE}import { mergeProps } from '@base-ui/react';\nexport const m = mergeProps;\n`;
    expect(await messages(code, 'src/app/sample/page.tsx')).toHaveLength(2);
  });
});

describe('firebase/firestore の動的 import は src/lib の中だけ', () => {
  it.each([
    ['store', 'src/stores/sample.ts'],
    ['tsx（ui 部品のルールと同じ設定）', 'src/components/sample/Sample.tsx'],
    ['src/components/ui の部品', 'src/components/ui/Sample.tsx'],
    ['src/lib に似た名前のフォルダ', 'src/stores/lib/sample.ts'],
  ])('%s では検出する', async (_name, filePath) => {
    expect(await messages(FIRESTORE_DYNAMIC, filePath)).toEqual([
      expect.stringContaining('動的 import（await import(…)）でも src/lib/ の中だけ'),
    ]);
  });

  it('サブパス（firebase/firestore/lite）も検出する', async () => {
    const code = "export const load = () => import('firebase/firestore/lite');\n";
    expect(await messages(code, 'src/stores/sample.ts')).toHaveLength(1);
  });

  it.each(['firebase/firestore', 'firebase/firestore/lite'])(
    '式のないテンプレート文字列（%s）も検出する',
    async (source) => {
      const code = `export const load = () => import(\`${source}\`);\n`;
      for (const filePath of ['src/stores/sample.ts', 'src/components/ui/Sample.tsx']) {
        expect(await messages(code, filePath)).toEqual([
          expect.stringContaining('動的 import（await import(…)）でも src/lib/ の中だけ'),
        ]);
      }
      expect(await messages(code, 'src/lib/repositories/sample.ts')).toEqual([]);
    }
  );

  it('src/lib の中は許す', async () => {
    expect(await messages(FIRESTORE_DYNAMIC, 'src/lib/repositories/sample.ts')).toEqual([]);
  });

  it('ほかのモジュールの動的 import は検出しない', async () => {
    for (const source of ["'firebase/firestorex'", '`firebase/firestorex`']) {
      const code = `export const load = () => import(${source});\n`;
      expect(await messages(code, 'src/stores/sample.ts')).toEqual([]);
    }
  });

  it('空の catch・ui 部品のルールも同じファイルで効いたまま', async () => {
    const code = `${FIRESTORE_DYNAMIC}${EMPTY_CATCH}export function S() { return <button type="button">x</button>; }\n`;
    expect(await messages(code, 'src/components/sample/Sample.tsx')).toHaveLength(3);
  });
});

it('説明付きの @ts-expect-error も検出する', async () => {
  const code = "// @ts-expect-error 型の都合\nexport const n: number = 'x';\n";
  expect(await messages(code, 'src/lib/sample.ts')).toEqual([
    expect.stringContaining('@typescript-eslint/ban-ts-comment'),
  ]);
});
