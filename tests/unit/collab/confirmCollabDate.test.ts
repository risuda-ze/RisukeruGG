// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

/**
 * 日程確定で作るスケジュール文書は ScheduleEntry の項目だけを書く。
 * 取り下げ済みの type・platform は書かない。
 */

const state = vi.hoisted(() => ({
  sets: [] as { path: string; data: Record<string, unknown> }[],
}));

vi.mock('../../../functions/src/lib/admin', () => ({
  db: {
    doc: (path: string) => ({
      path,
      get: async () => ({
        exists: true,
        data: () =>
          path.includes('/members/')
            ? { role: 'member' }
            : { status: 'open', title: 'コラボ配信', partnerName: '相手' },
      }),
    }),
    collection: (path: string) => ({ doc: () => ({ path: `${path}/new`, id: 'new' }) }),
    runTransaction: async (
      fn: (tx: {
        set: (ref: { path: string }, data: Record<string, unknown>) => void;
        update: () => void;
      }) => Promise<void>
    ) =>
      fn({
        set: (ref, data) => {
          state.sets.push({ path: ref.path, data });
        },
        update: () => {},
      }),
  },
}));

import { confirmCollabDate } from '../../../functions/src/collab/confirmCollabDate';

describe('confirmCollabDate', () => {
  it('作るスケジュール文書に type・platform を書かない', async () => {
    const request = {
      auth: { uid: 'me' },
      data: { teamId: 't1', sessionId: 's1', confirmedDate: '2026-12-01T10:00:00.000Z' },
    };
    await confirmCollabDate.run(request as never);

    expect(state.sets).toHaveLength(1);
    expect(state.sets[0].path).toBe('teams/t1/schedules/new');
    const written = state.sets[0].data;
    expect(written).not.toHaveProperty('type');
    expect(written).not.toHaveProperty('platform');
    expect(written).toMatchObject({
      title: '[コラボ] コラボ配信（相手さんと）',
      startAt: new Date('2026-12-01T10:00:00.000Z'),
      endAt: new Date('2026-12-01T11:00:00.000Z'),
      collabPartnerName: '相手',
      createdBy: 'me',
    });
  });
});
