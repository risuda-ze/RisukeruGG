// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** createCollabSessionDraft の相手名・有効期限（検証・書き込む文書） */

const state = vi.hoisted(() => ({ sets: [] as Record<string, unknown>[] }));

vi.mock('../../../functions/src/lib/admin', () => ({
  db: {
    doc: (path: string) => ({
      path,
      // PARTY プランにして、件数の上限と月次カウントの処理を通さない
      get: async () => ({
        exists: true,
        data: () => (path.includes('/members/') ? { role: 'member' } : { plan: 'party' }),
      }),
    }),
    runTransaction: async (
      fn: (tx: { set: (ref: unknown, data: Record<string, unknown>) => void }) => Promise<void>
    ) => fn({ set: (_ref, data) => void state.sets.push(data) }),
  },
}));

import { createCollabSessionDraft } from '../../../functions/src/collab/createCollabSessionDraft';

const NOW = new Date('2026-12-01T00:00:00.000Z');

const run = (over: Record<string, unknown>) =>
  createCollabSessionDraft.run({
    auth: { uid: 'me' },
    data: {
      teamId: 't1',
      title: '週末コラボ',
      participants: [{ id: 'a', name: 'a', type: 'member' }],
      proposedDates: ['2026-12-31T12:00:00.000Z'],
      ...over,
    },
  } as never);

beforeEach(() => {
  state.sets.length = 0;
  vi.setSystemTime(NOW);
});

describe('createCollabSessionDraft', () => {
  it.each([
    [1, ' ゲストA　', 'ゲストA', '2026-12-02T00:00:00.000Z'],
    [30, 'あ'.repeat(100), 'あ'.repeat(100), '2026-12-31T00:00:00.000Z'],
    [7, ` 　${'あ'.repeat(100)}　 `, 'あ'.repeat(100), '2026-12-08T00:00:00.000Z'],
  ])(
    'AC-11: 有効期限 %i 日と相手名を渡すと、前後の空白を除いて書く',
    async (expiresInDays, partnerName, saved, expiresAt) => {
      await run({ partnerName, expiresInDays });
      expect(state.sets).toHaveLength(1);
      expect(state.sets[0]).toMatchObject({ partnerName: saved, expiresAt: new Date(expiresAt) });
    }
  );

  const REQUIRED =
    'コラボ相手名を入力してください。入力欄が表示されていないときは、ページを再読み込みしてください';
  const TOO_LONG = 'コラボ相手名は100文字以内で入力してください';
  const BAD_DAYS = '有効期限は1〜30日で設定してください';

  it.each([
    ['AC-12: 相手名が未指定', { partnerName: undefined }, REQUIRED],
    ['AC-12: 相手名が null', { partnerName: null }, REQUIRED],
    ['AC-12: 相手名が空文字', { partnerName: '' }, REQUIRED],
    ['AC-12: 相手名が空白だけ', { partnerName: ' 　' }, REQUIRED],
    ['AC-12: 相手名が数値', { partnerName: 123 }, REQUIRED],
    ['AC-13: 相手名が 101 字', { partnerName: 'あ'.repeat(101) }, TOO_LONG],
    ['AC-14: 日数が未指定', { expiresInDays: undefined }, BAD_DAYS],
    ['AC-14: 日数が null', { expiresInDays: null }, BAD_DAYS],
    ['AC-14: 日数が 0', { expiresInDays: 0 }, BAD_DAYS],
    ['AC-14: 日数が 31', { expiresInDays: 31 }, BAD_DAYS],
    ['AC-14: 日数が 1.5', { expiresInDays: 1.5 }, BAD_DAYS],
    ['AC-14: 日数が文字列', { expiresInDays: '7' }, BAD_DAYS],
  ])('%sなら invalid-argument で、文書を書かない', async (_label, over, message) => {
    await expect(run({ partnerName: 'ゲストA', expiresInDays: 30, ...over })).rejects.toMatchObject(
      {
        code: 'invalid-argument',
        message,
      }
    );
    expect(state.sets).toEqual([]);
  });
});
