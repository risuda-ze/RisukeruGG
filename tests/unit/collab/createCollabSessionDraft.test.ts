// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** createCollabSessionDraft の相手名・有効期限（検証・既定値・書き込む文書） */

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
    [1, 'ゲストA', '2026-12-02T00:00:00.000Z'],
    [7, 'ゲストA', '2026-12-08T00:00:00.000Z'],
    [30, 'あ'.repeat(100), '2026-12-31T00:00:00.000Z'],
  ])(
    'AC-1: 有効期限 %i 日と相手名を渡すと、その値で書く',
    async (expiresInDays, partnerName, expiresAt) => {
      await run({ partnerName, expiresInDays });
      expect(state.sets).toHaveLength(1);
      expect(state.sets[0]).toMatchObject({ partnerName, expiresAt: new Date(expiresAt) });
    }
  );

  it.each([
    ['無い', {}],
    ['null', { partnerName: null, expiresInDays: null }],
  ])("AC-2: 相手名・日数が%sとき、'' と 30 日で書く", async (_label, over) => {
    await run(over);
    expect(state.sets).toHaveLength(1);
    expect(state.sets[0]).toMatchObject({
      partnerName: '',
      expiresAt: new Date('2026-12-31T00:00:00.000Z'),
    });
  });

  it.each([
    ['相手名が数値', { partnerName: 123 }],
    ['相手名が 101 字', { partnerName: 'あ'.repeat(101) }],
    ['日数が 0', { expiresInDays: 0 }],
    ['日数が 31', { expiresInDays: 31 }],
    ['日数が 1.5', { expiresInDays: 1.5 }],
    ['日数が文字列', { expiresInDays: '7' }],
  ])('AC-3: %sなら invalid-argument で、文書を書かない', async (_label, over) => {
    await expect(run(over)).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(state.sets).toEqual([]);
  });
});
