// @vitest-environment node
// 空の .catch(() => {}) の禁止と「firebase/firestore は src/lib の中だけ」が、ui 部品のルールと重なるファイルでも上書きされずに効くことと、説明付きの @ts-expect-error の禁止を確かめる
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

describe('空の .catch(() => {}) の禁止', () => {
  beforeAll(async () => {
    await eslint.lintText('', { filePath: 'src/components/sample/Sample.tsx' });
  }, 60_000);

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

  it('画面では Base UI と Firestore の両方を検出する', async () => {
    const code = `${FIRESTORE}import { mergeProps } from '@base-ui/react';\nexport const m = mergeProps;\n`;
    expect(await messages(code, 'src/app/sample/page.tsx')).toHaveLength(2);
  });
});

it('説明付きの @ts-expect-error も検出する', async () => {
  const code = "// @ts-expect-error 型の都合\nexport const n: number = 'x';\n";
  expect(await messages(code, 'src/lib/sample.ts')).toEqual([
    expect.stringContaining('@typescript-eslint/ban-ts-comment'),
  ]);
});
