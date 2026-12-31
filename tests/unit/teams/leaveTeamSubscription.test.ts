import { beforeEach, describe, expect, it, vi } from 'vitest';

/* 退出: アクティブチームの購読は Callable を呼ぶ前に解除し、失敗したら購読し直す */

const h = vi.hoisted(() => ({
  calls: [] as string[],
  authCallback: null as null | ((user: unknown) => void),
  userSnapshot: null as null | ((snap: unknown) => void),
  leave: vi.fn(),
}));

vi.mock('@/lib/firebase/client', () => ({ auth: {}, db: {} }));
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, cb: (user: unknown) => void) => {
    h.authCallback = cb;
    return () => {};
  },
  onIdTokenChanged: () => () => {},
  signInWithPopup: vi.fn(),
  GoogleAuthProvider: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('firebase/firestore', () => ({
  doc: () => ({}),
  onSnapshot: (_ref: unknown, cb: (snap: unknown) => void) => {
    h.userSnapshot = cb;
    return () => {};
  },
}));
vi.mock('@/lib/repositories/teams', () => ({
  subscribeTeam: (id: string) => {
    h.calls.push(`subscribeTeam:${id}`);
    return () => h.calls.push(`unsubTeam:${id}`);
  },
  subscribeMembers: (id: string) => {
    h.calls.push(`subscribeMembers:${id}`);
    return () => h.calls.push(`unsubMembers:${id}`);
  },
  leaveSpecificTeam: (data: { teamId: string }) => {
    h.calls.push(`leave:${data.teamId}`);
    return h.leave(data);
  },
}));

import { initAuthListener, leaveTeam, useAuthStore } from '@/stores/auth';

const pushUserDoc = (currentTeamId: string, teamIds: string[]) =>
  h.userSnapshot?.({
    exists: () => true,
    data: () => ({ currentTeamId, teamIds }),
    metadata: { fromCache: false },
  });

describe('leaveTeam の購読解除', () => {
  beforeEach(async () => {
    useAuthStore.setState({ currentTeamId: null, teamIds: [] });
    h.userSnapshot = null;
    initAuthListener();
    // リスナーは戻り値を待たないので、users/{uid} の購読が張られるまで待つ
    h.authCallback?.({ uid: 'u1' });
    await vi.waitFor(() => expect(h.userSnapshot).not.toBeNull());
    pushUserDoc('teamA', ['teamA']);
    h.calls.length = 0;
    h.leave.mockReset();
  });

  it('アクティブチームの退出では、Callable より前に旧チームの購読を解除し、切替後に新チームを購読する', async () => {
    h.leave.mockResolvedValue({ data: {} });
    await leaveTeam('teamA');
    pushUserDoc('teamSolo', ['teamSolo']);
    expect(h.calls).toEqual([
      'unsubTeam:teamA',
      'unsubMembers:teamA',
      'leave:teamA',
      'subscribeTeam:teamSolo',
      'subscribeMembers:teamSolo',
    ]);
  });

  it('退出に失敗したら旧チームを購読し直し、エラーを呼び出し元へ返す', async () => {
    const err = new Error('internal');
    h.leave.mockRejectedValue(err);
    await expect(leaveTeam('teamA')).rejects.toBe(err);
    expect(h.calls).toEqual([
      'unsubTeam:teamA',
      'unsubMembers:teamA',
      'leave:teamA',
      'subscribeTeam:teamA',
      'subscribeMembers:teamA',
    ]);
  });

  it('アクティブでないチームの退出では購読に触れない', async () => {
    h.leave.mockResolvedValue({ data: {} });
    await leaveTeam('teamB');
    expect(h.calls).toEqual(['leave:teamB']);
  });
});
