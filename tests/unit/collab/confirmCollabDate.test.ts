// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 日程確定で作るスケジュール文書は ScheduleEntry の項目だけを書く。
 * 取り下げ済みの type・platform は書かない。
 */

const state = vi.hoisted(() => ({
  sets: [] as { path: string; data: Record<string, unknown> }[],
  updates: [] as Record<string, unknown>[],
  session: {},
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
            : { status: 'open', title: 'コラボ配信', ...state.session },
      }),
    }),
    collection: (path: string) => ({ doc: () => ({ path: `${path}/new`, id: 'new' }) }),
    runTransaction: async (
      fn: (tx: {
        set: (ref: { path: string }, data: Record<string, unknown>) => void;
        update: (ref: unknown, data: Record<string, unknown>) => void;
      }) => Promise<void>
    ) =>
      fn({
        set: (ref, data) => {
          state.sets.push({ path: ref.path, data });
        },
        update: (_ref, data) => void state.updates.push(data),
      }),
  },
}));

import { confirmCollabDate } from '../../../functions/src/collab/confirmCollabDate';

const confirm = () =>
  confirmCollabDate.run({
    auth: { uid: 'me' },
    data: { teamId: 't1', sessionId: 's1', confirmedDate: '2026-12-01T10:00:00.000Z' },
  } as never);

beforeEach(() => {
  state.sets.length = 0;
  state.updates.length = 0;
  state.session = { partnerName: '相手' };
});

describe('confirmCollabDate', () => {
  it.each(['相手', ' 相手　'])(
    'AC-15: 相手名 %j は前後の空白を除いて予定に入れる',
    async (name) => {
      state.session = { partnerName: name };
      await confirm();
      expect(state.sets[0].data).toMatchObject({
        title: '[コラボ] コラボ配信（相手さんと）',
        description: 'コラボ相手: 相手',
        collabPartnerName: '相手',
      });
    }
  );

  it.each([{ partnerName: '' }, { partnerName: ' 　' }, {}])(
    'AC-16: 相手名の無いコラボ %j は、相手名の部分を付けずに確定する',
    async (session) => {
      state.session = session;
      await confirm();
      expect(state.sets[0].data).toMatchObject({
        title: '[コラボ] コラボ配信',
        description: '',
        collabPartnerName: null,
      });
      expect(state.updates[0]).toMatchObject({ status: 'confirmed' });
    }
  );

  it('作るスケジュール文書に type・platform を書かない', async () => {
    await confirm();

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
