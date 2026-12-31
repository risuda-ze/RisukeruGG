import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* /chat は、チームと所属者が決まるまで送信しない。auth store は本物で、Firestore の購読だけ差し替える */

const h = vi.hoisted(() => ({
  authCallback: null as null | ((user: unknown) => void),
  tokenCallback: null as null | ((user: unknown) => void),
  userDoc: null as null | { next: (snap: unknown) => void; error: (err: Error) => void },
  members: null as null | { next: (members: unknown[]) => void; error: (err: Error) => void },
  fetchTaskItemsInStatuses: vi.fn(),
  statusesError: false,
  noop: () => () => {},
}));
const select = vi.hoisted(
  () => (state: unknown) => (selector: (s: unknown) => unknown) => selector(state)
);

vi.mock('next/navigation', () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/firebase/client', () => ({ auth: {}, db: {} }));
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, cb: (user: unknown) => void) => {
    h.authCallback = cb;
    return () => {};
  },
  onIdTokenChanged: (_auth: unknown, cb: (user: unknown) => void) => {
    h.tokenCallback = cb;
    return () => {};
  },
  signInWithPopup: vi.fn(),
  GoogleAuthProvider: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('firebase/firestore', () => ({
  doc: () => ({}),
  onSnapshot: (_ref: unknown, next: (snap: unknown) => void, error: (err: Error) => void) => {
    h.userDoc = { next, error };
    return () => {};
  },
}));
vi.mock('@/lib/repositories/teams', () => ({
  subscribeTeam: h.noop,
  subscribeMembers: (
    _teamId: string,
    next: (members: unknown[]) => void,
    error: (err: Error) => void
  ) => {
    h.members = { next, error };
    return () => {};
  },
  leaveSpecificTeam: vi.fn(),
}));
vi.mock('@/stores/categories', () => ({
  CATEGORY_LOAD_ERROR: 'カテゴリを読み込めませんでした',
  useCategoryStore: select({ categories: [], subscribe: h.noop, error: false }),
}));
vi.mock('@/stores/taskStatuses', () => ({
  useTaskStatusesStore: (selector: (s: unknown) => unknown) =>
    selector({
      statuses: h.statusesError ? [] : STATUSES,
      loading: false,
      error: h.statusesError,
      subscribe: h.noop,
    }),
}));
vi.mock('@/lib/repositories/aiSettings', () => ({
  subscribeTeamAiSettings: h.noop,
  EMPTY_AI_SETTINGS: { teamInstructions: '', presets: [] },
}));
vi.mock('@/lib/repositories/schedules', () => ({
  createSchedule: vi.fn(),
  subscribeSchedules: (_teamId: string, cb: (items: unknown[], fromCache: boolean) => void) => {
    cb([], false);
    return () => {};
  },
}));
vi.mock('@/lib/repositories/collabs', () => ({
  createCollabSession: vi.fn(),
  subscribeCollabSessions: (
    _teamId: string,
    cb: (items: unknown[], fromCache: boolean) => void
  ) => {
    cb([], false);
    return () => {};
  },
}));
vi.mock('@/lib/repositories/taskItems', () => ({
  fetchTaskItemsInStatuses: h.fetchTaskItemsInStatuses,
  firestoreTaskItemsPort: { getItem: vi.fn(), getItems: vi.fn().mockResolvedValue([]) },
}));

const STATUSES = [{ id: 'todo', name: '未着手', order: 0, role: null }];
const MEMBERS = [{ userId: 'u1', displayName: '太郎', role: 'member' }];
const TEAM_ERROR = 'チームの情報を読み込めませんでした。AI にチームの情報を渡せていません';

import { AIChatPage } from '@/components/ai/AIChatPage';
import { useAIChatStore } from '@/stores/aiChat';
import { initAuthListener, useAuthStore } from '@/stores/auth';

describe('AI 相談はチームが決まるまで送信しない', () => {
  let container: HTMLDivElement;
  let root: Root;
  const fetchMock = vi.fn();

  const textarea = () => defined(container.querySelector('textarea'));
  const sendButton = () =>
    defined(container.querySelector<HTMLButtonElement>('button[type="submit"]'));
  const alerts = () =>
    [...container.querySelectorAll('[role="alert"]')].map((e) => e.textContent).join('\n');
  const context = () => JSON.parse(defined(fetchMock.mock.calls.at(-1))[1].body as string).context;

  const emit = (fn: () => void) => act(async () => fn());
  const signIn = (uid: string) =>
    emit(() => {
      const user = { uid, getIdToken: async () => 'token' };
      defined(h.tokenCallback)(user);
      defined(h.authCallback)(user);
    });
  const userDoc = (data: Record<string, unknown> | null, fromCache = false) =>
    emit(() =>
      defined(h.userDoc).next({
        exists: () => data !== null,
        data: () => data,
        metadata: { fromCache },
      })
    );
  const members = () => emit(() => defined(h.members).next(MEMBERS));

  async function type(text: string) {
    const setValue = defined(
      defined(Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')).set
    );
    await act(async () => {
      setValue.call(textarea(), text);
      textarea().dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  const pressEnter = () =>
    emit(() =>
      textarea().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    );

  async function expectBlocked() {
    expect(sendButton().disabled).toBe(true);
    await pressEnter();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(textarea().value).toBe('こんにちは');
  }
  async function expectSendable() {
    expect(sendButton().disabled).toBe(false);
    await pressEnter();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(textarea().value).toBe('');
  }

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockImplementation(async () => new Response('はい'));
    Element.prototype.scrollIntoView = vi.fn();
    h.statusesError = false;
    h.fetchTaskItemsInStatuses.mockResolvedValue([]);
    useAIChatStore.getState().clearMessages();
    initAuthListener();
    await emit(() => defined(h.authCallback)(null));
    await signIn('u1');
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    await act(async () => root.render(<AIChatPage />));
    await type('こんにちは');
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    h.fetchTaskItemsInStatuses.mockReset();
    fetchMock.mockReset();
  });

  it('ユーザーのドキュメントが届くまでは送信できず、入力は残る', async () => {
    await expectBlocked();
  });

  it('所属者が届くまでは送信できず、届いた後は状態と所属者を渡して送る', async () => {
    await userDoc({ currentTeamId: 't1' });
    expect(h.fetchTaskItemsInStatuses).toHaveBeenCalledWith('t1', ['todo']);
    await expectBlocked();

    await members();
    await expectSendable();
    expect(context().members).toEqual([{ displayName: '太郎', role: 'member' }]);
    expect(context().columns).toEqual([{ name: '未着手' }]);
  });

  it('別のチームに切り替えた後は、そのチームの所属者が届くまで送信できない', async () => {
    await userDoc({ currentTeamId: 't1' });
    await members();
    await userDoc({ currentTeamId: 't2' });
    await expectBlocked();
  });

  it('どのチームにも所属していないと分かった後は送信できる', async () => {
    await userDoc({ currentTeamId: null });
    expect(alerts()).toBe('');
    await expectSendable();
  });

  it('ユーザーのドキュメントが無いときは送信できる', async () => {
    await userDoc(null);
    expect(alerts()).toBe('');
    await expectSendable();
  });

  it('オフラインで有無を確かめられないときは、表示して送信でき、届いたら表示を消す', async () => {
    await userDoc(null, true);
    expect(alerts()).toContain(TEAM_ERROR);
    expect(sendButton().disabled).toBe(false);
    await userDoc({ currentTeamId: 't1' });
    await members();
    expect(alerts()).toBe('');
  });

  it('所属者が 0 人で届いたら、読めていないと表示して送信できる', async () => {
    await userDoc({ currentTeamId: 't1' });
    await emit(() => defined(h.members).next([]));
    expect(alerts()).toContain(TEAM_ERROR);
    await expectSendable();
  });

  it('ユーザーのドキュメントが読めないときは、表示して送信できる', async () => {
    await emit(() => defined(h.userDoc).error(new Error('denied')));
    expect(alerts()).toContain(TEAM_ERROR);
    await expectSendable();
  });

  it('所属者を読めないときは、表示して、前のチームの所属者を渡さず送信できる', async () => {
    await userDoc({ currentTeamId: 't1' });
    await members();
    await userDoc({ currentTeamId: 't2' });
    await emit(() => defined(h.members).error(new Error('denied')));
    expect(alerts()).toContain(TEAM_ERROR);
    await expectSendable();
    expect(context().members).toEqual([]);
  });

  it('状態を読めないときも、所属者が届くまでは送信できず、届いた後は送信できる', async () => {
    h.statusesError = true;
    await userDoc({ currentTeamId: 't1' });
    await expectBlocked();
    await members();
    await expectSendable();
  });

  it('タスクを読めないときも、所属者が届いた後は送信できる', async () => {
    h.fetchTaskItemsInStatuses.mockRejectedValue(new Error('denied'));
    await userDoc({ currentTeamId: 't1' });
    await members();
    await expectSendable();
  });

  it('登録の後のタスクの読み直し中は送信できず、終わった後は送信できる', async () => {
    await userDoc({ currentTeamId: 't1' });
    await members();
    expect(sendButton().disabled).toBe(false);

    let finishReload = (_items: unknown[]) => {};
    h.fetchTaskItemsInStatuses.mockImplementationOnce(
      () => new Promise((resolve) => (finishReload = resolve))
    );
    await emit(() => useAIChatStore.getState().requestTaskReload());
    await expectBlocked();

    await emit(() => finishReload([]));
    await expectSendable();
  });

  it.each([
    ['ログアウトしてから', true],
    ['直接', false],
  ])('%s別のユーザーに切り替えると、ドキュメントが届くまで送信できない', async (_, signOut) => {
    await userDoc({ currentTeamId: null });
    expect(sendButton().disabled).toBe(false);
    if (signOut) await emit(() => defined(h.authCallback)(null));
    await signIn('u2');
    await expectBlocked();
  });

  it('signOut の後に、前のユーザーの読み込み済みが残らない', async () => {
    await userDoc({ currentTeamId: 't1' });
    await members();
    await act(() => useAuthStore.getState().signOut());
    expect(useAuthStore.getState()).toMatchObject({
      userDocStatus: 'loading',
      membersStatus: 'loading',
    });
  });
});
