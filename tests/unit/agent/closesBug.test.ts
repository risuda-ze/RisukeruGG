import { describe, it, expect } from 'vitest';
import { closesBug } from '../../../scripts/agent/lib.mjs';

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
