import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defined } from '../../helpers/defined';

/* auth store は users/{uid} を src/lib/repositories/users の subscribeUserDoc 経由で購読する */

const h = vi.hoisted(() => ({
  calls: [] as string[],
  authCallback: null as null | ((user: unknown) => void),
  listeners: new Map<string, (snap: unknown) => void>(),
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
  doc: (_db: unknown, ...segments: string[]) => segments.join('/'),
  onSnapshot: (path: string, cb: (snap: unknown) => void) => {
    h.calls.push(`subscribe:${path}`);
    h.listeners.set(path, cb);
    return () => h.calls.push(`unsubscribe:${path}`);
  },
}));
vi.mock('@/lib/repositories/teams', () => ({
  subscribeTeam: (id: string) => {
    h.calls.push(`subscribeTeam:${id}`);
    return () => h.calls.push(`unsubTeam:${id}`);
  },
  subscribeMembers: () => () => {},
  leaveSpecificTeam: vi.fn(),
}));

import { initAuthListener, useAuthStore } from '@/stores/auth';
import { subscribeUserDoc } from '@/lib/repositories/users';

const emitAuth = (user: { uid: string } | null) => defined(h.authCallback)(user);
const emitUserDoc = (uid: string, data: Record<string, unknown> | null) =>
  defined(h.listeners.get(`users/${uid}`))({
    exists: () => data !== null,
    data: () => data,
    metadata: { fromCache: false },
  });

describe('subscribeUserDoc', () => {
  beforeEach(() => {
    h.calls.length = 0;
  });

  it('users/{uid} を購読し、中身を渡す。ドキュメントが無いときは null。戻り値で解除する', () => {
    const callback = vi.fn();
    const unsubscribe = subscribeUserDoc('u9', callback, vi.fn());
    emitUserDoc('u9', null);
    expect(callback).toHaveBeenLastCalledWith(null, false);
    emitUserDoc('u9', { currentTeamId: 'teamA' });
    expect(callback).toHaveBeenLastCalledWith({ currentTeamId: 'teamA' }, false);
    unsubscribe();
    expect(h.calls).toEqual(['subscribe:users/u9', 'unsubscribe:users/u9']);
  });
});

describe('auth store の users/{uid} の購読', () => {
  beforeEach(() => {
    initAuthListener();
    emitAuth(null);
    h.calls.length = 0;
  });

  it('ログインで購読を始め、ドキュメントの内容を state に写し、チームを購読する', () => {
    emitAuth({ uid: 'u1' });
    expect(h.calls).toEqual(['subscribe:users/u1']);

    emitUserDoc('u1', { currentTeamId: 'teamA', theme: 'dark' });
    expect(useAuthStore.getState()).toMatchObject({
      currentTeamId: 'teamA',
      teamIds: ['teamA'],
      theme: 'dark',
    });
    expect(h.calls).toEqual(['subscribe:users/u1', 'subscribeTeam:teamA']);
  });

  it('ドキュメントが無い間は state を変えない', () => {
    emitAuth({ uid: 'u1' });
    emitUserDoc('u1', null);
    expect(useAuthStore.getState()).toMatchObject({ currentTeamId: null, teamIds: [] });
    expect(h.calls).toEqual(['subscribe:users/u1']);
  });

  it('別のユーザーに変わると、前の購読を解除してから購読し直す', () => {
    emitAuth({ uid: 'u1' });
    emitAuth({ uid: 'u2' });
    expect(h.calls).toEqual(['subscribe:users/u1', 'unsubscribe:users/u1', 'subscribe:users/u2']);
  });

  it('ログアウトで users とチームの購読を解除し、state を空に戻す', () => {
    emitAuth({ uid: 'u1' });
    emitUserDoc('u1', { currentTeamId: 'teamA', teamIds: ['teamA', 'teamB'] });
    h.calls.length = 0;

    emitAuth(null);
    expect(h.calls).toEqual(['unsubscribe:users/u1', 'unsubTeam:teamA']);
    expect(useAuthStore.getState()).toMatchObject({
      currentUser: null,
      currentTeamId: null,
      teamIds: [],
      loading: false,
    });
  });
});
