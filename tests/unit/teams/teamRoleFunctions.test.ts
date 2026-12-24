import { defined } from '../../helpers/defined';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * ロール移行で変えた Functions の入口を実コードで検証する。
 * - updateMemberRole: schemaVersion: 2 の必須化、自分自身の変更不可、対象の存在確認
 * - leaveTeam / leaveSpecificTeam / deleteAccount: 「最後のメンバー」を members の role から求める
 *
 * Firestore は functions/src/lib/admin の db をインメモリの代替に差し替える。
 * validateAuth（getAuthContext・requireMemberRole）と toTeamRole は実物を通す。
 */

const fake = vi.hoisted(() => {
  type Data = Record<string, unknown>;
  const store = new Map<string, Data>();
  const writes: { op: 'set' | 'update' | 'delete'; path: string; data?: Data }[] = [];

  const write = (op: 'set' | 'update' | 'delete', path: string, data?: Data) => {
    writes.push({ op, path, data });
    if (op === 'delete') store.delete(path);
    else if (op === 'set') store.set(path, { ...data });
    else {
      if (!store.has(path)) throw new Error(`No document to update: ${path}`);
      store.set(path, { ...store.get(path), ...data });
    }
  };

  const snap = (path: string) => ({
    id: defined(path.split('/').pop()),
    ref: docRef(path),
    exists: store.has(path),
    data: () => store.get(path),
  });

  function docRef(path: string) {
    return {
      path,
      id: defined(path.split('/').pop()),
      get: async () => snap(path),
      update: async (data: Data) => write('update', path, data),
    };
  }

  /** path 直下のドキュメントのうち、filter を満たすもの */
  function query(path: string, filter: (d: Data) => boolean = () => true) {
    return {
      get: async () => {
        const docs = [...store.keys()]
          .filter((p) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/'))
          .filter((p) => filter(defined(store.get(p))))
          .map(snap);
        return { docs, size: docs.length };
      },
    };
  }

  const db = {
    doc: docRef,
    collection: (path: string) => ({
      ...query(path),
      doc: () => docRef(`${path}/newSoloTeam`),
      where: (field: string, _op: '==', value: unknown) => query(path, (d) => d[field] === value),
    }),
    runTransaction: async <T>(fn: (tx: unknown) => Promise<T>) => {
      let wrote = false;
      const w = (op: 'set' | 'update' | 'delete') => (ref: { path: string }, data?: Data) => {
        wrote = true;
        write(op, ref.path, data);
      };
      return fn({
        get: async (target: { get: () => Promise<unknown> }) => {
          if (wrote) {
            throw new Error(
              'Firestore transactions require all reads to be executed before all writes.'
            );
          }
          return target.get();
        },
        set: w('set'),
        update: w('update'),
        delete: w('delete'),
      });
    },
  };

  return { store, writes, db };
});

const deleteUser = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('../../../functions/src/lib/admin', () => ({ db: fake.db }));
vi.mock('../../../functions/src/unavailability/cleanup', () => ({
  deleteUserUnavailability: vi.fn(async () => {}),
}));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ deleteUser }) }));

import { updateMemberRole } from '../../../functions/src/teams/updateMemberRole';
import { leaveTeam } from '../../../functions/src/teams/leaveTeam';
import { leaveSpecificTeam } from '../../../functions/src/teams/leaveSpecificTeam';
import { deleteAccount } from '../../../functions/src/auth/deleteAccount';

const ME = 'me';
const TEAM = 'teamA';

// onCall の run は CallableRequest 全体を要求するが、関数が読むのは data と auth だけ
const request = (data: unknown, uid: string | null = ME) =>
  ({ data, auth: uid ? { uid } : undefined }) as never;

/** チームと所属者を置く。operatorUids は旧形式の名残で、判定に使われないことを確かめるために置く */
function putTeam(teamId: string, members: Record<string, string>, operatorUids: string[] = []) {
  fake.store.set(`teams/${teamId}`, { name: teamId, teamCode: `CODE_${teamId}`, operatorUids });
  fake.store.set(`teamCodes/CODE_${teamId}`, { teamId });
  for (const [uid, role] of Object.entries(members)) {
    fake.store.set(`teams/${teamId}/members/${uid}`, { role, displayName: uid });
  }
}

function putMe(teamIds: string[], currentTeamId = teamIds[0]) {
  fake.store.set(`users/${ME}`, {
    displayName: 'わたし',
    plan: 'light',
    currentTeamId,
    teamIds,
  });
}

const roleOf = (teamId: string, uid: string) =>
  fake.store.get(`teams/${teamId}/members/${uid}`)?.role;

/** HttpsError の code で失敗し、何も書き込んでいないこと */
async function expectRejected(promise: Promise<unknown>, code: string, message?: string) {
  await expect(promise).rejects.toMatchObject({ code, ...(message ? { message } : {}) });
  expect(fake.writes).toEqual([]);
}

beforeEach(() => {
  fake.store.clear();
  fake.writes.length = 0;
  deleteUser.mockClear();
});

describe('updateMemberRole', () => {
  beforeEach(() => {
    putTeam(TEAM, { [ME]: 'member', target: 'staff' });
  });

  it('schemaVersion: 2 なら対象のロールを変更する', async () => {
    await expect(
      updateMemberRole.run(
        request({ teamId: TEAM, targetUserId: 'target', role: 'member', schemaVersion: 2 })
      )
    ).resolves.toEqual({ success: true });
    expect(roleOf(TEAM, 'target')).toBe('member');
  });

  it.each([
    ['schemaVersion が無い（古いタブ）', undefined],
    ['schemaVersion が 1', 1],
  ])('%s要求は failed-precondition で拒否する', async (_label, schemaVersion) => {
    await expectRejected(
      updateMemberRole.run(
        request({ teamId: TEAM, targetUserId: 'target', role: 'member', schemaVersion })
      ),
      'failed-precondition'
    );
    expect(roleOf(TEAM, 'target')).toBe('staff');
  });

  it.each(['rom', 'operator', 'editor'])(
    '旧ロール %s は invalid-argument で拒否する',
    async (role) => {
      await expectRejected(
        updateMemberRole.run(
          request({ teamId: TEAM, targetUserId: 'target', role, schemaVersion: 2 })
        ),
        'invalid-argument'
      );
    }
  );

  it('自分自身のロールは変更できない', async () => {
    await expectRejected(
      updateMemberRole.run(
        request({ teamId: TEAM, targetUserId: ME, role: 'staff', schemaVersion: 2 })
      ),
      'invalid-argument',
      '自分自身のロールは変更できません'
    );
    expect(roleOf(TEAM, ME)).toBe('member');
  });

  it('対象がチームにいなければ not-found', async () => {
    await expectRejected(
      updateMemberRole.run(
        request({ teamId: TEAM, targetUserId: 'ghost', role: 'member', schemaVersion: 2 })
      ),
      'not-found'
    );
    expect(fake.store.has(`teams/${TEAM}/members/ghost`)).toBe(false);
  });

  it.each(['staff', 'operator'])(
    '呼び出し元のロールが %s ならメンバー権限が無いとして拒否する',
    async (callerRole) => {
      fake.store.set(`teams/${TEAM}/members/${ME}`, { role: callerRole });
      await expectRejected(
        updateMemberRole.run(
          request({ teamId: TEAM, targetUserId: 'target', role: 'member', schemaVersion: 2 })
        ),
        'permission-denied'
      );
    }
  );

  it('未認証は unauthenticated', async () => {
    await expectRejected(
      updateMemberRole.run(
        request({ teamId: TEAM, targetUserId: 'target', role: 'member', schemaVersion: 2 }, null)
      ),
      'unauthenticated'
    );
  });
});

describe('退出の「最後のメンバー」判定（members の role から求める）', () => {
  it.each([
    ['leaveTeam', () => leaveTeam.run(request({}))],
    ['leaveSpecificTeam', () => leaveSpecificTeam.run(request({ teamId: TEAM }))],
  ])(
    '%s: ほかの所属者がスタッフ・旧ロールだけなら退出を拒否する（operatorUids は見ない）',
    async (_name, run) => {
      // other は operatorUids に入っているが、members の role は旧値 operator なのでスタッフ扱い
      putTeam(TEAM, { [ME]: 'member', s1: 'staff', other: 'operator' }, ['other']);
      putMe([TEAM, 'teamB']);
      await expectRejected(
        run(),
        'failed-precondition',
        '先に別の所属者をメンバーに変更してください'
      );
    }
  );

  it.each([
    ['leaveTeam', () => leaveTeam.run(request({}))],
    ['leaveSpecificTeam', () => leaveSpecificTeam.run(request({ teamId: TEAM }))],
  ])('%s: ほかにメンバーがいれば退出できる（operatorUids が空でも）', async (_name, run) => {
    putTeam(TEAM, { [ME]: 'member', m2: 'member', s1: 'staff' });
    putMe([TEAM, 'teamB']);
    await expect(run()).resolves.toMatchObject({ success: true });
    expect(fake.store.has(`teams/${TEAM}/members/${ME}`)).toBe(false);
    expect(fake.store.has(`teams/${TEAM}`)).toBe(true);
  });

  it('leaveTeam: 作ったソロチームが users.teamIds に入り、退出したチームは外れる', async () => {
    putTeam(TEAM, { [ME]: 'member', m2: 'member' });
    putMe([TEAM, 'teamB']);
    await leaveTeam.run(request({}));
    expect(fake.store.get(`users/${ME}`)).toMatchObject({
      currentTeamId: 'newSoloTeam',
      teamIds: ['teamB', 'newSoloTeam'],
    });
    expect(roleOf('newSoloTeam', ME)).toBe('member');
  });

  it('leaveTeam: ソロチームのメンバーはチームとチームコードを消して退出する', async () => {
    putTeam(TEAM, { [ME]: 'member' });
    putMe([TEAM]);
    await leaveTeam.run(request({}));
    expect(fake.store.has(`teams/${TEAM}`)).toBe(false);
    expect(fake.store.has(`teamCodes/CODE_${TEAM}`)).toBe(false);
    expect(fake.store.get(`users/${ME}`)).toMatchObject({ teamIds: ['newSoloTeam'] });
  });

  it('leaveSpecificTeam: ほかに所属が無いメンバーの退出では新しいソロチームを作る', async () => {
    putTeam(TEAM, { [ME]: 'member', m2: 'member' });
    putMe([TEAM]);
    await expect(leaveSpecificTeam.run(request({ teamId: TEAM }))).resolves.toEqual({
      success: true,
      newActiveTeamId: 'newSoloTeam',
    });
    expect(fake.store.get(`users/${ME}`)).toMatchObject({
      currentTeamId: 'newSoloTeam',
      teamIds: ['newSoloTeam'],
    });
    expect(roleOf('newSoloTeam', ME)).toBe('member');
    expect(fake.store.has('teamCodes/' + fake.store.get('teams/newSoloTeam')?.teamCode)).toBe(true);
  });
});

describe('deleteAccount: 新しいメンバーの指名', () => {
  beforeEach(() => {
    // lastA・lastB: 自分が最後のメンバー（ほかはスタッフ・旧ロール）。指名が必要
    putTeam('lastA', { [ME]: 'member', s1: 'staff' });
    putTeam('lastB', { [ME]: 'member', s2: 'operator' }, ['s2']);
    // shared: ほかにメンバーがいる。solo: 自分だけ。staffOnly: 自分はスタッフ。どれも指名不要
    putTeam('shared', { [ME]: 'member', m2: 'member' });
    putTeam('solo', { [ME]: 'member' });
    putTeam('staffOnly', { owner: 'member', [ME]: 'staff' });
    putMe(['lastA', 'lastB', 'shared', 'solo', 'staffOnly']);
  });

  it('指名が必要なチームをすべてエラーに出し、何も消さない', async () => {
    await expectRejected(
      deleteAccount.run(request({})),
      'failed-precondition',
      '次のチームで新しいメンバーを指名してください: lastA, lastB'
    );
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it('一部だけ指名したときは、残りのチームだけを出す', async () => {
    await expectRejected(
      deleteAccount.run(request({ memberAssignments: [{ teamId: 'lastA', newMemberId: 's1' }] })),
      'failed-precondition',
      '次のチームで新しいメンバーを指名してください: lastB'
    );
  });

  it('指名した所属者がチームにいなければ invalid-argument', async () => {
    await expectRejected(
      deleteAccount.run(
        request({
          memberAssignments: [
            { teamId: 'lastA', newMemberId: 's1' },
            { teamId: 'lastB', newMemberId: 'ghost' },
          ],
        })
      ),
      'invalid-argument'
    );
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it('すべて指名すれば、指名した所属者をメンバーにしてアカウントを消す', async () => {
    await expect(
      deleteAccount.run(
        request({
          memberAssignments: [
            { teamId: 'lastA', newMemberId: 's1' },
            { teamId: 'lastB', newMemberId: 's2' },
          ],
        })
      )
    ).resolves.toEqual({ success: true });

    expect(roleOf('lastA', 's1')).toBe('member');
    expect(roleOf('lastB', 's2')).toBe('member');
    for (const teamId of ['lastA', 'lastB', 'shared', 'staffOnly']) {
      expect(fake.store.has(`teams/${teamId}/members/${ME}`)).toBe(false);
      expect(fake.store.has(`teams/${teamId}`)).toBe(true);
    }
    expect(fake.store.has('teams/solo')).toBe(false);
    expect(fake.store.has('teamCodes/CODE_solo')).toBe(false);
    expect(fake.store.get(`users/${ME}`)).toMatchObject({ deleted: true });
    expect(deleteUser).toHaveBeenCalledWith(ME);
  });
});
