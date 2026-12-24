// @vitest-environment node
// ローカルルール local/max-comment-lines が、JSDoc 以外の 3 行以上続くコメントだけを検出することを確かめる
import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
import localRules from '../../../eslint-rules/index.mjs';

const linter = new Linter({ configType: 'flat' });

/** ルールだけを有効にして lint し、指摘を「開始行-終了行」で返す */
function reportedLines(lines: string[]) {
  return linter
    .verify(lines.join('\n'), {
      languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
      plugins: { local: localRules },
      rules: { 'local/max-comment-lines': 'warn' },
    })
    .map((m) => (m.ruleId ? `${m.line}-${m.endLine}` : m.message));
}

const CODE = 'export const a = 1;';

describe('local/max-comment-lines', () => {
  it.each([
    ['3 行続く //', ['// 1', '// 2', '// 3', CODE], ['1-3']],
    ['5 行続く // は 1 件', ['// 1', '// 2', '// 3', '// 4', '// 5', CODE], ['1-5']],
    ['空の // を挟む 3 行', ['// 1', '//', '// 3', CODE], ['1-3']],
    ['字下げした //', ['export function f() {', '  // 1', '  // 2', '  // 3', '}'], ['2-4']],
    ['ファイル末尾の //', [CODE, '// 1', '// 2', '// 3'], ['2-4']],
    [
      '離れた 2 つのまとまりは 2 件',
      ['// 1', '// 2', '// 3', CODE, '// 5', '// 6', '// 7'],
      ['1-3', '5-7'],
    ],
    ['行末コメントに続く 3 行の //', ['export const a = 1; // 1', '// 2', '// 3', '// 4'], ['2-4']],
    ['#! に続く 3 行の //', ['#!/usr/bin/env node', '// 1', '// 2', '// 3', CODE], ['2-4']],
    ['3 行の /* */', ['/* 1', '   2', '   3 */', CODE], ['1-3']],
    ['コードの行末で始まる 3 行の /* */', ['export const a = 1; /* 1', '   2', '   3 */'], ['1-3']],
    ['1 行の /* */ が 3 行続く', ['/* 1 */', '/* 2 */', '/* 3 */', CODE], ['1-3']],
    ['2 行の // に /* */ が続く', ['// 1', '// 2', '/* 3 */', CODE], ['1-3']],
    ['/*** で始まる 3 行の見出し', ['/*****', ' * 見出し', ' *****/', CODE], ['1-3']],
    ['/* の次の行から * が並ぶ 3 行', ['/*', ' * 説明', ' */', CODE], ['1-3']],
    ['JSDoc に続く 3 行の //', ['/** 説明 */', '// 1', '// 2', '// 3', CODE], ['2-4']],
    [
      '3 行の JSX コメント',
      ['export const b = (', '  <p>', '    {/* 1', '        2', '        3 */}', '  </p>', ');'],
      ['3-5'],
    ],
    [
      '1 行の JSX コメントが 3 行続く',
      [
        'export const b = (',
        '  <p>',
        '    {/* 1 */}',
        '    {/* 2 */}',
        '    {/* 3 */}',
        '  </p>',
        ');',
      ],
      ['3-5'],
    ],
  ])('%s を検出する', (_name, lines, expected) => {
    expect(reportedLines(lines)).toEqual(expected);
  });

  it.each([
    ['2 行続く //', ['// 1', '// 2', CODE]],
    ['空行で途切れる //', ['// 1', '// 2', '', '// 4', CODE]],
    ['コードで途切れる //', ['// 1', '// 2', CODE, '// 4', '// 5']],
    ['3 行続く行末コメント', ['export const a = 1; // 1', 'a; // 2', 'a; // 3']],
    ['行末コメントに続く 2 行の //', ['export const a = 1; // 1', '// 2', '// 3']],
    ['#! に続く 2 行の //', ['#!/usr/bin/env node', '// 1', '// 2', CODE]],
    ['2 行の /* */', ['/* 1', '   2 */', CODE]],
    ['コードの行末の /* */ に続く 2 行の //', ['export const a = 1; /* 1 */', '// 2', '// 3']],
    ['3 行の JSDoc', ['/**', ' * 説明', ' */', CODE]],
    ['2 行の // に JSDoc が続く', ['// 1', '// 2', '/** 説明 */', CODE]],
    [
      '2 行の JSX コメント',
      ['export const b = (', '  <p>', '    {/* 1', '  2 */}', '  </p>', ');'],
    ],
    ['テンプレート文字列の中の //', ['export const s = `', '// 1', '// 2', '// 3', '`;']],
  ])('%s は検出しない', (_name, lines) => {
    expect(reportedLines(lines)).toEqual([]);
  });
});
