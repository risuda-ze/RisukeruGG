// @vitest-environment node
// docs/lint規約一覧.md の表と eslint.config.mjs のずれ（ルール名と、no-restricted-* の項目数）を検出する
import { readFileSync } from 'node:fs';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import { describe, expect, it } from 'vitest';
import eslintConfig from '../../../eslint.config.mjs';

const DOC = 'docs/lint規約一覧.md';
const SECTION = 'プロジェクト独自ルール';
const ITEM_RULES = ['no-restricted-syntax', 'no-restricted-imports'];

// プリセットの分は同じオブジェクトが展開されているので、参照で除く
const preset = new Set<unknown>([...nextVitals, ...nextTs]);
const projectBlocks = eslintConfig.filter((block) => !preset.has(block));

// reportUnusedDisableDirectives のような linterOptions の設定も、表ではルールと同じように扱う
const configNames = new Set(
  projectBlocks.flatMap((block) => Object.keys({ ...block.rules, ...block.linterOptions }))
);

/** ルールの項目を message で数える。同じ項目は複数のブロックやセレクターに並ぶため */
function configItems(rule: string) {
  const items = projectBlocks.flatMap((block) => {
    const entry: unknown = block.rules?.[rule];
    const options: unknown[] = Array.isArray(entry) ? entry.slice(1) : [];
    return options.flatMap((option) => {
      const { patterns, paths } = option as { patterns?: unknown[]; paths?: unknown[] };
      return patterns || paths ? [...(patterns ?? []), ...(paths ?? [])] : [option];
    });
  });
  return [
    ...new Set(items.map((item) => (item as { message?: string }).message ?? JSON.stringify(item))),
  ];
}

/** 「プロジェクト独自ルール」の節を小見出しごとに分け、表の本体の行を返す */
function docTables() {
  const section = readFileSync(DOC, 'utf8')
    .split(/^## /m)
    .find((text) => text.startsWith(SECTION));
  return (section ?? '')
    .split(/^### /m)
    .slice(1)
    .map((text) => {
      const [heading = '', ...lines] = text.split(/\r?\n/);
      // 先頭の 2 行は列名と区切り線
      return { heading, rows: lines.filter((line) => line.startsWith('|')).slice(2) };
    });
}

const tables = docTables();
const itemHeading = (rule: string) => `\`${rule}\` の項目`;

describe(`${DOC} と eslint.config.mjs の一致`, () => {
  it('ルール名が両方向で一致する', () => {
    // 項目の表は見出しが、ほかの表は 1 列目がルール名
    const docNames = new Map<string, string>();
    for (const { heading, rows } of tables) {
      const itemRule = ITEM_RULES.find((rule) => heading === itemHeading(rule));
      if (itemRule) docNames.set(itemRule, heading);
      else {
        for (const row of rows) {
          const cell = row.split('|')[1] ?? '';
          docNames.set(/`([^`]+)`/.exec(cell)?.[1] ?? cell.trim(), heading);
        }
      }
    }

    const problems = [
      ...[...configNames]
        .filter((name) => !docNames.has(name))
        .map(
          (name) =>
            `「${SECTION}」の表に \`${name}\` が足りない。eslint.config.mjs で設定しているので、${
              ITEM_RULES.includes(name) ? `「${itemHeading(name)}」の表` : '該当する小見出しの表'
            }に足す`
        ),
      ...[...docNames]
        .filter(([name]) => !configNames.has(name))
        .map(
          ([name, heading]) =>
            `「${heading}」の表の \`${name}\` が余っている。eslint.config.mjs に設定が無いので、行を消す（消したつもりが無ければ設定を直す）`
        ),
    ];
    expect(problems, `${DOC} を直す`).toEqual([]);
  });

  it.each(ITEM_RULES)('%s の項目数と表の行数が一致する', (rule) => {
    const items = configItems(rule);
    const rows = tables.find(({ heading }) => heading === itemHeading(rule))?.rows ?? [];
    const diff = items.length - rows.length;
    expect(
      rows.length,
      [
        `${DOC} の「${itemHeading(rule)}」の表が ${Math.abs(diff)} 行${diff > 0 ? '足りない' : '余っている'}（表 ${rows.length} 行、eslint.config.mjs の \`${rule}\` は ${items.length} 項目）。`,
        `下の設定の message と表を見比べて、${diff > 0 ? '足りない行を足す' : '余った行を消す（消したつもりが無ければ設定を直す）'}。`,
        ...items.map((message) => `- ${message}`),
      ].join('\n')
    ).toBe(items.length);
  });
});
