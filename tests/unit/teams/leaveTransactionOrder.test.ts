import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldValue } from 'firebase-admin/firestore';

/**
 * leaveTeam / leaveSpecificTeam のトランザクションが、読み取りを書き込みより前に行うことの回帰テスト。
 * Admin SDK は書き込みの後の tx.get を
 * 「Firestore transactions require all reads to be executed before all writes.」で拒否する。
 * その制約を再現した tx を渡し、関数が最後まで通ることを確かめる。
 * あわせて、退出後の users/{uid} の teamIds・currentTeamId を確かめる。
 */

const UID = 'u1';
const TEAM = 'teamAlpha';

const state = vi.hoisted(
  (): {
    role: string;
    user: Record<string, unknown>;
    // トランザクション内で読む users/{uid}。null なら user と同じ
    userInTx: Record<string, unknown> | null;
    members: { id: string; role: string }[];
    updates: { path: string; data: Record<string, unknown> }[];
  } => ({ role: 'staff', user: {}, userInTx: null, members: [], updates: [] })
);

vi.mock('../../../functions/src/unavailability/cleanup', () => ({
  deleteUserUnavailability: vi.fn(async () => {}),
}));

vi.mock('../../../functions/src/lib/validateAuth', () => {
  const doc = (path: string) => ({
    path,
    get: async () => ({
      exists: true,
      data: () => (path.includes('/members/') ? { role: state.role } : { teamCode: 'CODE0001' }),
    }),
  });
  const db = {
    doc,
    collection: (path: string) => ({
      path,
      doc: () => ({ id: 'newSoloTeam', path: `${path}/newSoloTeam` }),
      where: () => ({ query: path }),
      get: async () => ({
        size: state.members.length,
        docs: state.members.map((m) => ({ id: m.id, data: () => ({ role: m.role }) })),
      }),
    }),
    runTransaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      let wrote = false;
      const write = () => {
        wrote = true;
      };
      return fn({
        get: async (ref: { path?: string }) => {
          if (wrote) {
            throw new Error(
              'Firestore transactions require all reads to be executed before all writes.'
            );
          }
          if (ref.path === `users/${UID}`) return { data: () => state.userInTx ?? state.user };
          return { docs: [{ ref: { path: `teams/${TEAM}/taskItems/task1` } }] };
        },
        set: write,
        delete: write,
        update: (ref: { path: string }, data: Record<string, unknown>) => {
          write();
          state.updates.push({ path: ref.path, data });
        },
      });
    },
  };
  return {
    db,
    requireAuth: () => UID,
    getUserDoc: async () => state.user,
    getAuthContext: async () => ({ uid: UID, role: state.role }),
  };
});

import { leaveTeam } from '../../../functions/src/teams/leaveTeam';
import { leaveSpecificTeam } from '../../../functions/src/teams/leaveSpecificTeam';

// 担当外しは退出した本人による最終更新として記録する（TE-018）
const TASK_UNASSIGNED = {
  path: `teams/${TEAM}/taskItems/task1`,
  data: { assigneeId: null, updatedBy: UID, updatedAt: expect.anything() },
};
// onCall の run は CallableRequest 全体を要求するが、関数が読むのは data だけ（認証はモック済み）
const request = (data: unknown) => ({ data }) as never;

beforeEach(() => {
  state.updates = [];
  state.userInTx = null;
  state.user = {
    displayName: 'テスト',
    plan: 'light',
    currentTeamId: TEAM,
    teamIds: [TEAM, 'teamBeta'],
  };
  state.members = [
    { id: UID, role: 'member' },
    { id: 'u2', role: 'member' },
  ];
});

describe('退出トランザクションの読み取り順', () => {
  it('leaveTeam: スタッフが退出でき、担当タスクの担当者が外れる', async () => {
    state.role = 'staff';
    await expect(leaveTeam.run(request({}))).resolves.toMatchObject({ success: true });
    expect(state.updates).toContainEqual(TASK_UNASSIGNED);
  });

  it('leaveSpecificTeam: 他にメンバーがいるチームからメンバーが退出できる', async () => {
    state.role = 'member';
    await expect(leaveSpecificTeam.run(request({ teamId: TEAM }))).resolves.toEqual({
      success: true,
      newActiveTeamId: 'teamBeta',
    });
    expect(state.updates).toContainEqual(TASK_UNASSIGNED);
  });

  it('leaveSpecificTeam: スタッフが退出できる', async () => {
    state.role = 'staff';
    await expect(leaveSpecificTeam.run(request({ teamId: TEAM }))).resolves.toEqual({
      success: true,
      newActiveTeamId: 'teamBeta',
    });
    expect(state.updates).toContainEqual(TASK_UNASSIGNED);
  });
});

describe('退出後の teamIds', () => {
  const userUpdate = () => state.updates.find((u) => u.path === `users/${UID}`)?.data;

  it('leaveSpecificTeam: 唯一の所属チームからスタッフが退出すると、新ソロチームだけが残る', async () => {
    state.role = 'staff';
    state.user.teamIds = [TEAM];
    await leaveSpecificTeam.run(request({ teamId: TEAM }));
    expect(userUpdate()).toEqual({ teamIds: ['newSoloTeam'], currentTeamId: 'newSoloTeam' });
  });

  it('leaveSpecificTeam: 唯一の所属であるソロチームから退出すると、新ソロチームだけが残る', async () => {
    state.role = 'member';
    state.user.teamIds = [TEAM];
    state.members = [{ id: UID, role: 'member' }];
    await leaveSpecificTeam.run(request({ teamId: TEAM }));
    expect(userUpdate()).toEqual({ teamIds: ['newSoloTeam'], currentTeamId: 'newSoloTeam' });
  });

  it('leaveSpecificTeam: 唯一の所属チームから、ほかにメンバーがいるチームのメンバーが退出すると、新ソロチームだけが残る', async () => {
    state.role = 'member';
    state.user.teamIds = [TEAM];
    await expect(leaveSpecificTeam.run(request({ teamId: TEAM }))).resolves.toEqual({
      success: true,
      newActiveTeamId: 'newSoloTeam',
    });
    expect(userUpdate()).toEqual({ teamIds: ['newSoloTeam'], currentTeamId: 'newSoloTeam' });
    expect(state.updates).toContainEqual(TASK_UNASSIGNED);
  });

  it('leaveSpecificTeam: ほかにメンバーがいるチームのメンバーが、後で参加したチームを消さない', async () => {
    state.role = 'member';
    state.user.teamIds = [TEAM];
    state.userInTx = { ...state.user, teamIds: [TEAM, 'teamGamma'] };
    await leaveSpecificTeam.run(request({ teamId: TEAM }));
    expect(userUpdate()).toEqual({
      teamIds: FieldValue.arrayRemove(TEAM),
      currentTeamId: 'teamGamma',
    });
  });

  it('leaveSpecificTeam: 他に所属チームがあれば、退出したチームだけを除く', async () => {
    state.role = 'staff';
    await leaveSpecificTeam.run(request({ teamId: TEAM }));
    expect(userUpdate()).toEqual({
      teamIds: FieldValue.arrayRemove(TEAM),
      currentTeamId: 'teamBeta',
    });
  });

  it('leaveTeam: 退出したチームを除き、新ソロチームを加える', async () => {
    state.role = 'staff';
    await leaveTeam.run(request({}));
    expect(userUpdate()).toEqual({
      teamIds: ['teamBeta', 'newSoloTeam'],
      currentTeamId: 'newSoloTeam',
    });
  });

  it('leaveTeam: teamIds が無いユーザーは新ソロチームだけになる', async () => {
    state.role = 'staff';
    delete state.user.teamIds;
    await leaveTeam.run(request({}));
    expect(userUpdate()).toEqual({ teamIds: ['newSoloTeam'], currentTeamId: 'newSoloTeam' });
  });

  // 退出側が users/{uid} を読んだあとに joinTeam が teamGamma を追加した場合
  it('leaveSpecificTeam: トランザクションの前に読んだ後で参加したチームを消さない', async () => {
    state.role = 'staff';
    state.user.teamIds = [TEAM];
    state.userInTx = { ...state.user, teamIds: [TEAM, 'teamGamma'] };
    await leaveSpecificTeam.run(request({ teamId: TEAM }));
    expect(userUpdate()).toEqual({
      teamIds: FieldValue.arrayRemove(TEAM),
      currentTeamId: 'teamGamma',
    });
  });

  it('leaveSpecificTeam: ソロチームのメンバーでも、後で参加したチームを消さない', async () => {
    state.role = 'member';
    state.user.teamIds = [TEAM];
    state.members = [{ id: UID, role: 'member' }];
    state.userInTx = { ...state.user, teamIds: [TEAM, 'teamGamma'] };
    await leaveSpecificTeam.run(request({ teamId: TEAM }));
    expect(userUpdate()).toEqual({
      teamIds: FieldValue.arrayRemove(TEAM),
      currentTeamId: 'teamGamma',
    });
  });

  it('leaveTeam: トランザクションの前に読んだ後で参加したチームを消さない', async () => {
    state.role = 'staff';
    state.user.teamIds = [TEAM];
    state.userInTx = { ...state.user, teamIds: [TEAM, 'teamGamma'] };
    await leaveTeam.run(request({}));
    expect(userUpdate()).toEqual({
      teamIds: ['teamGamma', 'newSoloTeam'],
      currentTeamId: 'newSoloTeam',
    });
  });

  // T-7: ソロチームのメンバーで、他にも所属チームがある
  it('leaveSpecificTeam: 他に所属があるソロチームのメンバーは、退出したチームだけを除く', async () => {
    state.role = 'member';
    state.members = [{ id: UID, role: 'member' }];
    await leaveSpecificTeam.run(request({ teamId: TEAM }));
    expect(userUpdate()).toEqual({
      teamIds: FieldValue.arrayRemove(TEAM),
      currentTeamId: 'teamBeta',
    });
  });
  // 所属 [A, B, C]・current=B で、B からの退出が先にコミットされた後に C から退出する
  describe.each([
    [
      'スタッフ',
      'staff',
      [
        { id: UID, role: 'member' },
        { id: 'u2', role: 'member' },
      ],
    ],
    ['ソロチームのメンバー', 'member', [{ id: UID, role: 'member' }]],
  ])('leaveSpecificTeam: 同時退出（%s）', (_label, role, members) => {
    it('退出済みチームを currentTeamId に残さない', async () => {
      state.role = role;
      state.members = members;
      state.user = { ...state.user, teamIds: ['teamA', 'teamB', 'teamC'], currentTeamId: 'teamB' };
      state.userInTx = { ...state.user, teamIds: ['teamA', 'teamC'], currentTeamId: 'teamA' };
      await expect(leaveSpecificTeam.run(request({ teamId: 'teamC' }))).resolves.toEqual({
        success: true,
        newActiveTeamId: 'teamA',
      });
      expect(userUpdate()).toEqual({
        teamIds: FieldValue.arrayRemove('teamC'),
        currentTeamId: 'teamA',
      });
    });

    it('トランザクション内の currentTeamId が残所属に無ければ残所属の先頭にする', async () => {
      state.role = role;
      state.members = members;
      state.user = { ...state.user, teamIds: ['teamA', 'teamB', 'teamC'], currentTeamId: 'teamA' };
      state.userInTx = { ...state.user, teamIds: ['teamC', 'teamD'], currentTeamId: 'teamB' };
      await leaveSpecificTeam.run(request({ teamId: 'teamC' }));
      expect(userUpdate()).toEqual({
        teamIds: FieldValue.arrayRemove('teamC'),
        currentTeamId: 'teamD',
      });
    });
  });
});
