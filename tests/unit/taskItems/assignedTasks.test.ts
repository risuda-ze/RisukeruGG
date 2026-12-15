import { describe, expect, it, vi } from 'vitest';

/**
 * 退出・Kick・アカウント削除で担当者を空にする対象（AC-24、AC-44）。
 * removeTeamMember / leaveTeam / leaveSpecificTeam / deleteAccount はこの関数で対象を読む。
 */

vi.mock('../../../functions/src/lib/validateAuth', () => ({
  db: {
    collection: (path: string) => ({
      where: (field: string, op: string, value: string) => ({ path, field, op, value }),
    }),
  },
}));

import { getAssignedTaskRefs } from '../../../functions/src/lib/assignedTasks';

describe('getAssignedTaskRefs', () => {
  it('新 taskItems だけから、その所属者が担当者のタスクを返す（旧 tasks を読まない）', async () => {
    const queries: unknown[] = [];
    const tx = {
      get: async (q: { path: string }) => {
        queries.push(q);
        return { docs: [{ ref: { path: `${q.path}/doc1` } }] };
      },
    };
    const refs = await getAssignedTaskRefs(tx as never, 'team1', 'u1');
    expect(queries).toEqual([
      { path: 'teams/team1/taskItems', field: 'assigneeId', op: '==', value: 'u1' },
    ]);
    expect(refs).toEqual([{ path: 'teams/team1/taskItems/doc1' }]);
  });
});
