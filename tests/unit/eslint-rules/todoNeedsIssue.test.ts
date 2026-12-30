// @vitest-environment node
// ローカルルール local/todo-needs-issue が、直後に Issue 番号のない印（todo / fixme の大文字）のコメントだけを検出することを確かめる
import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
import localRules from '../../../eslint-rules/index.mjs';

const linter = new Linter({ configType: 'flat' });

/** ルールだけを有効にして lint し、指摘数を返す */
function countErrors(code: string) {
  return linter.verify(code, {
    plugins: { local: localRules },
    rules: { 'local/todo-needs-issue': 'error' },
  }).length;
}

describe('local/todo-needs-issue', () => {
  it.each([
    ['行コメントの TODO', '// TODO: あとで直す\nexport const a = 1;\n'],
    ['ブロックコメントの FIXME', '/* FIXME 壊れている */\nexport const a = 1;\n'],
    ['JSDoc の TODO', '/**\n * 説明\n * TODO あとで\n */\nexport const a = 1;\n'],
    ['番号のない # だけ', '// TODO(#): あとで\nexport const a = 1;\n'],
    ['離れた位置の色 #333', '// TODO: 色を #333 にする\nexport const a = 1;\n'],
    ['直後の 16 進数の色', '// TODO #333abc にする\nexport const a = 1;\n'],
    ['2 つ目の印だけ番号なし', '/* TODO(#1): 直す\n * FIXME: 壊れている */\nexport const a = 1;\n'],
    ['日本語が続く TODO', '// TODO認証を足す\nexport const a = 1;\n'],
    ['かっこの中が番号だけでない', '// TODO(#12a): あとで\nexport const a = 1;\n'],
    ['かっこの中に # が無い', '// FIXME(12): あとで\nexport const a = 1;\n'],
    ['印とかっこの間に空白', '// TODO (#12): あとで\nexport const a = 1;\n'],
    ['印と番号の間が空白 1 つでない', '// TODO: #12 あとで\nexport const a = 1;\n'],
    ['記号に続く印', '// @TODO あとで\nexport const a = 1;\n'],
    ['ハイフンが続く印', '// TODO-あとで直す\nexport const a = 1;\n'],
    [
      '番号つきの印の後ろに番号なしの同じ印',
      '// TODO(#1): 直す。TODO: これも\nexport const a = 1;\n',
    ],
  ])('%s を検出する', (_name, code) => {
    expect(countErrors(code)).toBe(1);
  });

  it.each([
    ['Issue 番号つきの TODO', '// TODO(#584): あとで直す\nexport const a = 1;\n'],
    ['Issue 番号つきの FIXME', '/* FIXME #12 壊れている */\nexport const a = 1;\n'],
    ['番号の直後に日本語が続く TODO', '// TODO #12を直す\nexport const a = 1;\n'],
    ['文字列の TODO', "export const column = 'TODO';\n"],
    ['テンプレート文字列の FIXME', 'export const s = `FIXME`;\n'],
    ['単語の一部（TODOS）', '// TODOS の一覧を返す\nexport const a = 1;\n'],
    ['単語の一部（TODO_LIST）', '// TODO_LIST の列\nexport const a = 1;\n'],
    ['小文字の todo', '// todo リストの列\nexport const a = 1;\n'],
  ])('%s は検出しない', (_name, code) => {
    expect(countErrors(code)).toBe(0);
  });
});
