import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamRole } from '@/types/entities';

/**
 * アカウント削除で新しいメンバーの指名が必要なチーム（TE-010-3）。
 * - teamsNeedingNewMember: 最後のメンバーで、ほかに所属者がいるチームをすべて返す
 * - getTeamsWithMembers: permission-denied のチームは所属していないものとして除き、それ以外の失敗は例外にする
 */

// teams/{id} と teams/{id}/members を、チーム ID ごとの結果でモックする
const teamDocs: Record<string, { name: string } | null | Error | undefined> = {};
const memberDocs: Record<string, { id: string; role: TeamRole }[] | Error | undefined> = {};

function permissionDenied(): Error {
  return Object.assign(new Error('Missing or insufficient permissions.'), {
    code: 'permission-denied',
  });
}

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, _col: string, teamId: string) => ({ teamId }),
  collection: (_db: unknown, _col: string, teamId: string) => ({ teamId }),
  getDoc: async ({ teamId }: { teamId: string }) => {
    const v = teamDocs[teamId];
    if (v instanceof Error) throw v;
    return {
      id: teamId,
      exists: () => v !== null && v !== undefined,
      data: () => ({ ...v, teamCode: 'CODE', createdAt: { toDate: () => new Date(0) } }),
    };
  },
  getDocs: async ({ teamId }: { teamId: string }) => {
    const v = memberDocs[teamId];
    if (v instanceof Error) throw v;
    return {
      docs: (v ?? []).map((m) => ({
        id: m.id,
        data: () => ({
          role: m.role,
          displayName: m.id,
          plan: 'light',
          joinedAt: { toDate: () => new Date(0) },
        }),
      })),
    };
  },
  onSnapshot: vi.fn(),
}));
vi.mock('firebase/functions', () => ({ getFunctions: () => ({}), httpsCallable: () => vi.fn() }));
vi.mock('@/lib/firebase/client', () => ({ db: {} }));

import { getTeamsWithMembers } from '@/lib/repositories/teams';
import { teamsNeedingNewMember } from '@/lib/utils/teamRoles';

const ME = 'me';
const m = (userId: string, role: TeamRole) => ({ userId, role });

describe('teamsNeedingNewMember', () => {
  it('最後のメンバーで、ほかに所属者がいるチームをすべて、自分以外を候補として返す', () => {
    const result = teamsNeedingNewMember(
      [
        { team: { id: 'a' }, members: [m(ME, 'member'), m('s1', 'staff')] },
        { team: { id: 'b' }, members: [m(ME, 'member'), m('s2', 'staff'), m('s3', 'staff')] },
      ],
      ME
    );
    expect(result).toEqual([
      { team: { id: 'a' }, candidates: [m('s1', 'staff')] },
      { team: { id: 'b' }, candidates: [m('s2', 'staff'), m('s3', 'staff')] },
    ]);
  });

  it('ソロチーム・ほかにメンバーがいるチーム・スタッフのチームは返さない', () => {
    const result = teamsNeedingNewMember(
      [
        { team: { id: 'solo' }, members: [m(ME, 'member')] },
        { team: { id: 'shared' }, members: [m(ME, 'member'), m('x', 'member')] },
        { team: { id: 'staff' }, members: [m('x', 'member'), m(ME, 'staff')] },
      ],
      ME
    );
    expect(result).toEqual([]);
  });
});

describe('getTeamsWithMembers', () => {
  beforeEach(() => {
    for (const k of Object.keys(teamDocs)) delete teamDocs[k];
    for (const k of Object.keys(memberDocs)) delete memberDocs[k];
  });

  it('各チームのチーム文書と所属者を返す', async () => {
    teamDocs.a = { name: 'A' };
    memberDocs.a = [{ id: ME, role: 'member' }];
    const result = await getTeamsWithMembers(['a']);
    expect(result).toHaveLength(1);
    expect(result[0].team.name).toBe('A');
    expect(result[0].members.map((x) => x.userId)).toEqual([ME]);
  });

  it('チーム文書または所属者が permission-denied のチームは除く', async () => {
    teamDocs.a = { name: 'A' };
    memberDocs.a = [{ id: ME, role: 'member' }];
    teamDocs.b = permissionDenied();
    memberDocs.b = permissionDenied();
    teamDocs.c = { name: 'C' };
    memberDocs.c = permissionDenied();
    const result = await getTeamsWithMembers(['a', 'b', 'c']);
    expect(result.map((r) => r.team.id)).toEqual(['a']);
  });

  it('permission-denied 以外の失敗は例外にする', async () => {
    teamDocs.a = { name: 'A' };
    memberDocs.a = Object.assign(new Error('unavailable'), { code: 'unavailable' });
    await expect(getTeamsWithMembers(['a'])).rejects.toThrow('unavailable');
  });

  it('チーム文書が無いときは例外にする', async () => {
    teamDocs.a = null;
    memberDocs.a = [{ id: ME, role: 'member' }];
    await expect(getTeamsWithMembers(['a'])).rejects.toThrow('チームが見つかりません');
  });
});
