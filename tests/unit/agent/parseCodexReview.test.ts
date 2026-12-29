import { describe, expect, it } from 'vitest';
import { parseCodexReview } from '../../../scripts/agent/lib.mjs';

const review = { status: 'reviewed', files_read: ['a.ts'], summary: '', findings: [] };

describe('scripts/agent/lib.mjs の parseCodexReview', () => {
  it('読めたうえでの指摘 0 件は、そのまま返す', () => {
    expect(parseCodexReview(JSON.stringify(review))).toEqual(review);
  });

  it.each([
    ['読めなかったと答えた', JSON.stringify({ ...review, status: 'blocked' })],
    ['ファイルを読んでいない', JSON.stringify({ ...review, files_read: [] })],
    ['返答が空', ''],
  ])('%s なら、指摘 0 件とせず例外にする', (_label, json) => {
    expect(() => parseCodexReview(json)).toThrow();
  });
});
