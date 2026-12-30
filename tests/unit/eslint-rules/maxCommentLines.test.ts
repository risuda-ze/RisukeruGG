// @vitest-environment node
// ローカルルール local/max-comment-lines が、宣言などの直前の JSDoc 以外の 3 行以上続くコメントを検出することを確かめる
import { ESLint, Linter } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';
import localRules from '../../../eslint-rules/index.mjs';

const linter = new Linter({ configType: 'flat' });

/** ルールだけを有効にして lint し、指摘を「開始行-終了行」で返す */
function reportedLines(lines: string[], parser?: Linter.Parser) {
  return linter
    .verify(lines.join('\n'), {
      languageOptions: {
        ...(parser && { parser }),
        parserOptions: { ecmaFeatures: { jsx: true } },
      },
      plugins: { local: localRules },
      rules: { 'local/max-comment-lines': 'warn' },
    })
    .map((m) => (m.ruleId ? `${m.line}-${m.endLine}` : m.message));
}

const CODE = 'export const a = 1;';
const JSDOC = ['/**', ' * 説明', ' */'];

describe('local/max-comment-lines', () => {
  // TypeScript のパーサーは直接の依存に無いので、リポジトリの設定が .ts に使うものを借りる
  let tsParser: Linter.Parser;
  beforeAll(async () => {
    const config = await new ESLint().calculateConfigForFile('src/lib/sample.ts');
    tsParser = config.languageOptions.parser;
  }, 60_000);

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
    ['宣言の前の 3 行の //*', ['//* 1', '//* 2', '//* 3', CODE], ['1-3']],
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
    ['return の前の /**', ['export function f() {', ...JSDOC, '  return 1;', '}'], ['2-4']],
    ['関数本体の末尾の /**', ['export function f() {', ...JSDOC, '}'], ['2-4']],
    ['import の前の /**', [...JSDOC, "import a from 'a';"], ['1-3']],
    ['ファイル末尾の /**', [CODE, ...JSDOC], ['2-4']],
    ['式の途中の /**', ['export const a = 1 +', ...JSDOC, '  2;'], ['2-4']],
    ['式の文の前の /**', [...JSDOC, "test('a', () => {});"], ['1-3']],
    ['再エクスポートの前の /**', [...JSDOC, "export * from 'a';"], ['1-3']],
    ['export default の値の前の /**', [...JSDOC, 'export default { a: 1 };'], ['1-3']],
    ['名前だけの export の前の /**', ['const a = 1;', ...JSDOC, 'export { a };'], ['2-4']],
    ['分割代入の名前の前の /**', ['export const {', ...JSDOC, '  a,', '} = b;'], ['2-4']],
    ['宣言との間に別のコメントがある /**', [...JSDOC, '/** 別 */', CODE], ['1-3']],
    [
      'return の前の /** に続く //',
      ['function f() {', '  /** 1 */', '  // 2', '  // 3', '  return;', '}'],
      ['2-4'],
    ],
  ])('%s を検出する', (_name, lines, expected) => {
    expect(reportedLines(lines)).toEqual(expected);
  });

  it.each([
    ['const', [...JSDOC, 'const a = 1;']],
    ['export const', [...JSDOC, CODE]],
    ['2 つ目の宣言子', ['const a = 1,', ...JSDOC, '  b = 2;']],
    ['関数', [...JSDOC, 'function f() {}']],
    ['export default の関数', [...JSDOC, 'export default function () {}']],
    ['クラス', [...JSDOC, 'export class A {}']],
    ['クラスのプロパティ', ['class A {', ...JSDOC, '  a = 1;', '}']],
    ['クラスのメソッド', ['class A {', ...JSDOC, '  f() {}', '}']],
    ['オブジェクトのプロパティ', ['const o = {', ...JSDOC, '  a: 1,', '};']],
    ['オブジェクトのメソッド', ['const o = {', ...JSDOC, '  f() {},', '};']],
    ['空行を挟んだ宣言', [...JSDOC, '', CODE]],
    ['// を挟んだ宣言', [...JSDOC, '// 1', CODE]],
  ])('%sの直前の /** は検出しない', (_name, lines) => {
    expect(reportedLines(lines)).toEqual([]);
  });

  it.each([
    ['type', [...JSDOC, 'export type A = string;']],
    ['interface', [...JSDOC, 'interface A {}']],
    ['enum', [...JSDOC, 'export enum A {}']],
    ['enum のメンバー', ['enum A {', ...JSDOC, '  B,', '}']],
    ['namespace', [...JSDOC, 'namespace A {}']],
    ['declare function', [...JSDOC, 'declare function f(): void;']],
    ['interface のプロパティ', ['interface A {', ...JSDOC, '  a: string;', '}']],
    ['interface のメソッド', ['interface A {', ...JSDOC, '  f(): void;', '}']],
    ['interface の呼び出しシグネチャ', ['interface A {', ...JSDOC, '  (): void;', '}']],
    ['interface の構築シグネチャ', ['interface A {', ...JSDOC, '  new (): A;', '}']],
    ['type のメンバー', ['type A = {', '  a: string;', ...JSDOC, '  b: string;', '};']],
    ['インデックスシグネチャ', ['type A = {', ...JSDOC, '  [k: string]: string;', '};']],
    ['export default のオーバーロード', [...JSDOC, 'export default function f(a: string): void;']],
    [
      'パラメータプロパティ',
      ['class A {', '  constructor(', ...JSDOC, '  private a: string', '  ) {}', '}'],
    ],
    ['abstract のメソッド', ['abstract class A {', ...JSDOC, '  abstract f(): void;', '}']],
    ['abstract のプロパティ', ['abstract class A {', ...JSDOC, '  abstract a: string;', '}']],
    ['accessor プロパティ', ['class A {', ...JSDOC, '  accessor a = 1;', '}']],
    [
      'abstract の accessor プロパティ',
      ['abstract class A {', ...JSDOC, '  abstract accessor a: string;', '}'],
    ],
  ])('TypeScript の %s の直前の /** は検出しない', (_name, lines) => {
    expect(reportedLines(lines, tsParser)).toEqual([]);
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
