import { describe, it, expect } from 'vitest';
import { closesBug, isSpecOnly } from '../../../scripts/agent/lib.mjs';

const issue = (...names: string[]) => ({ labels: names.map((name) => ({ name })) });

describe('scripts/agent/lib.mjs の closesBug', () => {
  it.each([
    ['bug ラベル付き Issue を閉じる', [issue('bug')], true],
    ['複数のうち1つが bug', [issue('enhancement'), issue('agent-found', 'bug')], true],
    ['bug 以外のラベルだけ', [issue('enhancement')], false],
    ['ラベルなしの Issue', [issue()], false],
    ['閉じる Issue がない（仕様 PR）', [], false],
  ])('%s', (_, issues, expected) => {
    expect(closesBug(issues)).toBe(expected);
  });
});

const files = (...paths: string[]) => paths.map((path) => ({ path }));

describe('scripts/agent/lib.mjs の isSpecOnly', () => {
  it.each([
    ['docs/ 配下だけ', files('docs/変更仕様/a.md', 'docs/仕様・計画/task/flows.md'), 2, true],
    ['docs/ 以外を含む', files('docs/変更仕様/a.md', 'src/app/page.tsx'), 2, false],
    ['docs で始まる別ディレクトリ', files('docsx/a.md'), 1, false],
    ['files が途中までしか取れていない', files('docs/a.md'), 101, false],
    ['変更なし', files(), 0, false],
  ])('%s', (_, list, changed, expected) => {
    expect(isSpecOnly(list, changed)).toBe(expected);
  });
});
