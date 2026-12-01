// @vitest-environment node
// eslint.config.mjs の「ui 部品を使う」ルール（UI-022 / UI-024 / UI-025）が、手作りの UI を検出し、部品の中は対象外にすることを確かめる
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const eslint = new ESLint();

/** 指定パスのファイルとして lint し、ui 部品のルールの指摘数を返す */
async function countUiPartsErrors(code: string, filePath = 'src/components/sample/Sample.tsx') {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.filter(
    (m) => m.ruleId === 'no-restricted-syntax' || m.ruleId === 'no-restricted-imports'
  ).length;
}

const jsx = (body: string) => `export function Sample({ x }: { x: string }) { return ${body}; }\n`;

describe('ui 部品を使うルール', () => {
  // 初回の lint で設定と Next.js のプラグインを読み込む（全テストの並列実行中は 10 秒を超える）。
  // 読み込みをここで済ませ、各テストは 1 ファイルの lint の時間だけを見る
  beforeAll(async () => {
    await eslint.lintText('', { filePath: 'src/components/sample/Sample.tsx' });
  }, 60_000);

  it.each([
    ['素の button', jsx('<button type="button">保存</button>')],
    ['role="dialog"', jsx('<div role="dialog">x</div>')],
    ['fixed inset-0 のオーバーレイ', jsx('<div className="fixed inset-0 z-50 bg-overlay" />')],
    [
      'cn() 内の手作りのカード',
      `import { cn } from '@/lib/utils';\n${jsx("<div className={cn('rounded-lg border bg-card p-4', x)} />")}`,
    ],
    [
      'テンプレート文字列の手作りのバッジ',
      jsx('<span className={`rounded-full px-2 text-[11px] ${x}`}>新</span>'),
    ],
    [
      'Base UI の直接 import',
      `import { Dialog } from '@base-ui/react/dialog';\nexport const D = Dialog;\n`,
    ],
    [
      'motion.button',
      `import { motion } from 'motion/react';\n${jsx('<motion.button type="button">x</motion.button>')}`,
    ],
    ['<dialog> 要素', jsx('<dialog open>x</dialog>')],
    [
      '改行で始まるテンプレート文字列のカード',
      jsx('<div className={`\n  rounded-lg border bg-card p-4 ${x}`} />'),
    ],
    ["role={'alertdialog'}", jsx("<div role={'alertdialog'}>x</div>")],
    [
      'DialogShell の中の入れ子のカード',
      `import { DialogShell } from '@/components/ui/Dialog';\n${jsx('<DialogShell onClose={() => {}} label="x"><div><div className="rounded-lg border bg-card p-4" /></div></DialogShell>')}`,
    ],
  ])('%s を検出する', async (_name, code) => {
    expect(await countUiPartsErrors(code)).toBe(1);
  });

  it.each([
    ['fixed だけ', jsx('<div className="fixed top-0 right-0" />')],
    ['bg-card で始まる別のクラス', jsx('<div className="rounded-lg border bg-card-strong p-4" />')],
    [
      'rounded-full でも文字が小さくないもの',
      jsx('<span className="rounded-full px-2 text-sm">x</span>'),
    ],
    ['className 以外の文字列', jsx('<div title="fixed inset-0">x</div>')],
    // UI-022 の対象外: 浮かせるポップオーバー・ドロップダウン、モーダルの外枠と直下の本体
    [
      'absolute のポップオーバー',
      jsx('<div className="absolute right-0 rounded-md border border-border bg-card p-1.5" />'),
    ],
    ['fixed のポップオーバー', jsx('<div className="fixed z-50 rounded-[12px] border bg-card" />')],
    [
      'DialogShell の className',
      `import { DialogShell } from '@/components/ui/Dialog';\n${jsx('<DialogShell onClose={() => {}} label="x" className="rounded-lg border bg-card">x</DialogShell>')}`,
    ],
    [
      'DialogShell 直下の本体',
      `import { DialogShell } from '@/components/ui/Dialog';\n${jsx('<DialogShell onClose={() => {}} label="x"><div className="relative rounded-lg border border-border bg-card">x</div></DialogShell>')}`,
    ],
  ])('%s は検出しない', async (_name, code) => {
    expect(await countUiPartsErrors(code)).toBe(0);
  });

  it('Base UI の import は .ts と、サブパスなしも検出する', async () => {
    const code = `import { mergeProps } from '@base-ui/react';\nexport const m = mergeProps;\n`;
    expect(await countUiPartsErrors(code, 'src/lib/sample.ts')).toBe(1);
  });

  it('TaskCard.tsx はカードの手書きだけ認める（UI-022 の例外）', async () => {
    const path = 'src/components/kanban/TaskCard.tsx';
    const card = jsx('<div className="rounded-lg border bg-card p-4" />');
    expect(await countUiPartsErrors(card, path)).toBe(0);
    expect(await countUiPartsErrors(jsx('<button type="button">x</button>'), path)).toBe(1);
  });

  it('src/components/ui の中は対象外', async () => {
    const code = `import { Dialog } from '@base-ui/react/dialog';\nexport const D = Dialog;\n${jsx('<button type="button" className="fixed inset-0">x</button>')}`;
    expect(await countUiPartsErrors(code, 'src/components/ui/Sample.tsx')).toBe(0);
  });
});
