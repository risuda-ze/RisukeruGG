import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* /chat はスケジュールとコラボ調整を読み、AI に渡す。auth store と repository は本物で、Firestore の購読だけ差し替える */

interface Listener {
  includeMetadataChanges: boolean;
  next: (snap: unknown) => void;
  error: (err: Error) => void;
  /** 直前に届けた中身。SDK はこれが同じ（メタデータだけの変化）通知を、指定が無ければ出さない */
  last?: string;
}

const h = vi.hoisted(() => ({
  authCallback: null as null | ((user: unknown) => void),
  tokenCallback: null as null | ((user: unknown) => void),
  listeners: new Map<string, unknown>(),
  members: null as null | ((members: unknown[]) => void),
  noop: () => () => {},
}));
const select = vi.hoisted(
  () => (state: unknown) => (selector: (s: unknown) => unknown) => selector(state)
);

vi.mock('next/navigation', () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/firebase/client', () => ({ auth: {}, db: {}, functions: {} }));
vi.mock('firebase/functions', () => ({ httpsCallable: () => () => {} }));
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
  Timestamp: class {},
  doc: (_db: unknown, ...path: string[]) => path.join('/'),
  collection: (_db: unknown, ...path: string[]) => path.join('/'),
  onSnapshot: (path: string, ...args: unknown[]) => {
    const options = typeof args[0] === 'function' ? {} : args.shift();
    h.listeners.set(path, {
      includeMetadataChanges: !!(options as { includeMetadataChanges?: boolean })
        .includeMetadataChanges,
      next: args[0],
      error: args[1],
    });
    return () => h.listeners.delete(path);
  },
}));
vi.mock('@/lib/repositories/teams', () => ({
  subscribeTeam: h.noop,
  subscribeMembers: (_teamId: string, next: (members: unknown[]) => void) => {
    h.members = next;
    return () => {};
  },
  leaveSpecificTeam: vi.fn(),
}));
vi.mock('@/stores/categories', () => ({
  CATEGORY_LOAD_ERROR: 'カテゴリを読み込めませんでした',
  useCategoryStore: select({ categories: [], subscribe: h.noop, error: false }),
}));
vi.mock('@/stores/taskStatuses', () => ({
  useTaskStatusesStore: select({ statuses: [], loading: false, error: false, subscribe: h.noop }),
}));
vi.mock('@/lib/repositories/aiSettings', () => ({
  subscribeTeamAiSettings: h.noop,
  EMPTY_AI_SETTINGS: { teamInstructions: '', presets: [] },
}));
vi.mock('@/lib/repositories/taskItems', () => ({
  fetchTaskItemsInStatuses: vi.fn().mockResolvedValue([]),
  firestoreTaskItemsPort: { getItem: vi.fn(), getItems: vi.fn().mockResolvedValue([]) },
}));

import { AIChatPage } from '@/components/ai/AIChatPage';
import { useAIChatStore } from '@/stores/aiChat';
import { initAuthListener } from '@/stores/auth';

const ts = (iso: string) => ({ toDate: () => new Date(iso) });
const schedule = (id: string, title: string, start: string) => ({
  id,
  title,
  startAt: ts(start),
  endAt: ts(start),
  createdAt: ts(start),
  updatedAt: ts(start),
  description: '渡さない詳細',
});
const collab = (id: string, title: string, createdAt: string) => ({
  id,
  title,
  partnerName: `${title}の相手`,
  status: 'open',
  createdBy: 'u1',
  proposedDates: [ts(createdAt)],
  expiresAt: ts(createdAt),
  createdAt: ts(createdAt),
  content: '渡さないメモ',
});

const LISTS = [
  {
    name: 'スケジュール',
    path: 'schedules',
    key: 'schedules',
    other: 'collabSessions',
    doc: schedule('s1', '配信', '2026-12-15T11:00:00Z'),
    error: 'スケジュールを読み込めませんでした。AI にスケジュールの情報を渡せていません',
  },
  {
    name: 'コラボ調整',
    path: 'collabSessions',
    key: 'collabs',
    other: 'schedules',
    doc: collab('c1', '歌コラボ', '2026-12-01T00:00:00Z'),
    error: 'コラボ調整を読み込めませんでした。AI にコラボ調整の情報を渡せていません',
  },
] as const;

describe('AI 相談にスケジュールとコラボ調整を渡す', () => {
  let container: HTMLDivElement;
  let root: Root;
  const fetchMock = vi.fn();

  const textarea = () => defined(container.querySelector('textarea'));
  const sendButton = () =>
    defined(container.querySelector<HTMLButtonElement>('button[type="submit"]'));
  const alerts = () => [...container.querySelectorAll('[role="alert"]')].map((e) => e.textContent);
  const context = () => JSON.parse(defined(fetchMock.mock.calls.at(-1))[1].body as string).context;

  const emit = (fn: () => void) => act(async () => fn());
  const listener = (path: string) => defined(h.listeners.get(path)) as Listener;
  const signIn = (uid: string) =>
    emit(() => {
      const user = { uid, getIdToken: async () => 'token' };
      defined(h.tokenCallback)(user);
      defined(h.authCallback)(user);
    });
  const userDoc = (uid: string, teamId: string | null) =>
    emit(() =>
      listener(`users/${uid}`).next({
        exists: () => true,
        data: () => ({ currentTeamId: teamId }),
        metadata: { fromCache: false },
      })
    );
  const members = (role = 'member') =>
    emit(() => defined(h.members)([{ userId: 'u1', displayName: '太郎', role }]));
  const list = (teamId: string, name: string, docs: Array<{ id: string }>, fromCache = false) =>
    emit(() => {
      const l = listener(`teams/${teamId}/${name}`);
      const last = JSON.stringify(docs.map((d) => d.id));
      if (l.last === last && !l.includeMetadataChanges) return;
      l.last = last;
      l.next({ docs: docs.map((d) => ({ id: d.id, data: () => d })), metadata: { fromCache } });
    });

  async function send() {
    const setValue = defined(
      defined(Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')).set
    );
    await act(async () => {
      setValue.call(textarea(), 'こんにちは');
      textarea().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await emit(() =>
      textarea().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    );
  }
  async function expectBlocked() {
    const before = fetchMock.mock.calls.length;
    await send();
    expect(sendButton().disabled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(before);
    expect(textarea().value).toBe('こんにちは');
  }
  async function expectSent() {
    const before = fetchMock.mock.calls.length;
    await send();
    expect(fetchMock).toHaveBeenCalledTimes(before + 1);
  }
  /** u1 がチーム t1 を開き、所属者まで届いた状態にする */
  async function openTeam(role?: string) {
    await userDoc('u1', 't1');
    await members(role);
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-14T00:00:00Z'));
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockImplementation(async () => new Response('はい'));
    Element.prototype.scrollIntoView = vi.fn();
    h.listeners.clear();
    useAIChatStore.getState().clearMessages();
    initAuthListener();
    await emit(() => defined(h.authCallback)(null));
    await signIn('u1');
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    await act(async () => root.render(<AIChatPage />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  it('7 日前以降の予定を開始の早い順に、コラボ調整は新しい順にタイトル・相手名・状態だけを渡す', async () => {
    await openTeam();
    await list('t1', 'schedules', [
      schedule('later', '後の予定', '2026-12-20T11:00:00Z'),
      schedule('old', '8 日前の予定', '2026-12-05T11:00:00Z'),
      schedule('soon', '先の予定', '2026-12-15T11:00:00Z'),
    ]);
    await list('t1', 'collabSessions', [
      collab('c1', '古いコラボ', '2026-12-01T00:00:00Z'),
      collab('c2', '新しいコラボ', '2026-12-10T00:00:00Z'),
    ]);
    await expectSent();

    expect(context().schedules).toEqual([
      { title: '先の予定', startAt: '2026/12/15 20:00', endAt: '2026/12/15 20:00', allDay: false },
      { title: '後の予定', startAt: '2026/12/20 20:00', endAt: '2026/12/20 20:00', allDay: false },
    ]);
    expect(context().collabs).toEqual([
      { title: '新しいコラボ', partnerName: '新しいコラボの相手', status: 'open' },
      { title: '古いコラボ', partnerName: '古いコラボの相手', status: 'open' },
    ]);
  });

  it('開始がちょうど 7 日前の予定は渡し、それより前に始まった予定は終了が先でも渡さない', async () => {
    await openTeam();
    await list('t1', 'schedules', [
      schedule('edge', 'ちょうど 7 日前', '2026-12-07T00:00:00Z'),
      {
        ...schedule('over', '7 日前の 1 分前', '2026-12-06T23:59:00Z'),
        endAt: ts('2026-12-15T00:00:00Z'),
      },
    ]);
    await list('t1', 'collabSessions', []);
    await expectSent();
    expect(context().schedules.map((s: { title: string }) => s.title)).toEqual(['ちょうど 7 日前']);
  });

  it('予定は開始の早いほうから 60 件まで渡す', async () => {
    await openTeam();
    const titles = Array.from({ length: 61 }, (_, i) => `予定${i}`);
    const docs = titles.map((title, i) =>
      schedule(title, title, new Date(Date.UTC(2026, 11, 15, i)).toISOString())
    );
    await list('t1', 'schedules', docs.reverse());
    await list('t1', 'collabSessions', []);
    await expectSent();
    expect(context().schedules.map((s: { title: string }) => s.title)).toEqual(titles.slice(0, 60));
  });

  it('コラボ調整は全ての状態を渡す', async () => {
    const statuses = ['open', 'confirmed', 'cancelled', 'expired'];
    await openTeam();
    await list('t1', 'schedules', []);
    await list(
      't1',
      'collabSessions',
      statuses.map((status) => ({ ...collab(status, status, '2026-12-01T00:00:00Z'), status }))
    );
    await expectSent();
    expect(
      context()
        .collabs.map((c: { status: string }) => c.status)
        .sort()
    ).toEqual([...statuses].sort());
  });

  it('コラボ調整は作成の新しいほうから 10 件まで渡す', async () => {
    await openTeam();
    await list('t1', 'schedules', []);
    const titles = Array.from({ length: 11 }, (_, i) => `コラボ${i}`);
    await list(
      't1',
      'collabSessions',
      titles.map((title, i) =>
        collab(title, title, new Date(Date.UTC(2026, 11, 1, i)).toISOString())
      )
    );
    await expectSent();
    expect(context().collabs.map((c: { title: string }) => c.title)).toEqual(
      titles.slice(1).reverse()
    );
  });

  it('スタッフにもコラボ調整を渡す（閲覧は所属者）', async () => {
    await openTeam('staff');
    await list('t1', 'schedules', []);
    await list('t1', 'collabSessions', [LISTS[1].doc]);
    await expectSent();
    expect(context().collabs).toHaveLength(1);
  });

  it('どのチームにも所属していないユーザーは送信できる', async () => {
    await userDoc('u1', null);
    await expectSent();
    expect(alerts()).toEqual([]);
  });

  describe.each(LISTS)('$name', ({ path, key, other, doc, error }) => {
    beforeEach(async () => {
      await openTeam();
      await list('t1', other, []);
    });

    it('読み終えるまで送信できず、0 件なら送信できる', async () => {
      await expectBlocked();
      await list('t1', path, []);
      await expectSent();
      expect(context()[key]).toEqual([]);
      expect(alerts()).toEqual([]);
    });

    it('購読が失敗したら、渡せていないことを出して送信できる', async () => {
      await emit(() => listener(`teams/t1/${path}`).error(new Error('permission-denied')));
      expect(alerts()).toEqual([error]);
      await expectSent();
      expect(context()[key]).toEqual([]);
    });

    it('値が届いた後に購読が失敗したら、表示を出して前の値を渡さない', async () => {
      await list('t1', path, [doc]);
      await emit(() => listener(`teams/t1/${path}`).error(new Error('permission-denied')));
      expect(alerts()).toEqual([error]);
      await expectSent();
      expect(context()[key]).toEqual([]);
    });

    it('オフラインでもキャッシュに値があれば、表示を出さずに渡す', async () => {
      await list('t1', path, [doc], true);
      expect(alerts()).toEqual([]);
      await expectSent();
      expect(context()[key]).toMatchObject([{ title: doc.title }]);
    });

    it('オフラインで空なら表示して送信でき、サーバーから 0 件が届いたら表示を消す', async () => {
      await list('t1', path, [], true);
      expect(alerts()).toEqual([error]);
      await expectSent();
      // 送信後は会話中の画面
      expect(alerts()).toEqual([error]);

      await list('t1', path, []);
      expect(alerts()).toEqual([]);
    });

    it('チームを切り替えたら、前のチームの値を渡さない', async () => {
      await list('t1', path, [doc]);
      await userDoc('u1', 't2');
      await members();
      await list('t2', other, []);
      await expectBlocked();

      await list('t2', path, []);
      await expectSent();
      expect(context()[key]).toEqual([]);
    });

    it('ユーザーが切り替わったら、前のユーザーの値を渡さない', async () => {
      await list('t1', path, [doc]);
      await signIn('u2');
      await userDoc('u2', 't1');
      await members();
      await list('t1', other, []);
      await expectBlocked();

      await list('t1', path, []);
      await expectSent();
      expect(context()[key]).toEqual([]);
    });

    it('所属チームが無くなったら、前のチームの値を渡さない', async () => {
      await list('t1', path, [doc]);
      await userDoc('u1', null);
      await expectSent();
      expect(context()[key]).toEqual([]);
    });
  });
});
