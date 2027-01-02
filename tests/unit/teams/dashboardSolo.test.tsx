import { defined } from '../../helpers/defined';
import { act } from 'react';
import { MotionGlobalConfig } from 'motion/react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* ダッシュボードの出し分け: ソロチームは「チームメンバー」欄だけを参加・作成カードに替える（TE-026-3〜5） */

const { mocks, select } = vi.hoisted(() => ({
  mocks: { fetchAllTaskItems: vi.fn(), createTeam: vi.fn(), collabs: [] as unknown[] },
  select: (state: unknown) => (selector: (s: unknown) => unknown) => selector(state),
}));

vi.mock('@/stores/auth', async () => {
  const { create } = await import('zustand');
  return { useAuthStore: create(() => ({})), leaveTeam: vi.fn() };
});
vi.mock('@/stores/schedule', () => ({
  useScheduleStore: select({ schedules: [{ startAt: new Date() }], subscribe: () => () => {} }),
}));
vi.mock('@/stores/categories', () => ({
  useCategoryStore: select({ categories: [], error: false, subscribe: () => () => {} }),
  CATEGORY_LOAD_ERROR: 'カテゴリを読み込めませんでした',
}));
vi.mock('@/stores/taskStatuses', () => ({
  useTaskStatusesStore: select({
    statuses: [
      { id: 'todo', name: 'todo', order: 0, role: null },
      { id: 'done', name: 'done', order: 1, role: 'done' },
    ],
    loading: false,
    error: false,
    subscribe: () => () => {},
  }),
}));
vi.mock('@/lib/repositories/taskItems', () => ({ fetchAllTaskItems: mocks.fetchAllTaskItems }));
vi.mock('@/lib/repositories/collabs', () => ({
  subscribeCollabSessions: (_: string, set: (s: unknown[]) => void) => {
    set(mocks.collabs);
    return () => {};
  },
}));
vi.mock('@/lib/repositories/teams', () => ({ createTeam: mocks.createTeam, joinTeam: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/components/layout/TopBar', () => ({ TopBar: () => null }));

import DashboardPage from '@/app/(protected)/dashboard/page';
import { useAuthStore } from '@/stores/auth';

const member = (userId: string, plan = 'light') => ({
  userId,
  displayName: userId,
  avatarUrl: null,
  role: 'member',
  plan,
  joinedAt: new Date('2026-04-01T00:00:00Z'),
});
const solo = [member('me')];
const duo = [member('me'), member('other')];

const item = (id: string, columnId: string, dueAt: Date | null) => ({
  id,
  title: id,
  columnId,
  categoryId: null,
  assigneeId: null,
  startAt: dueAt,
  dueAt,
  allDay: false,
  parentId: null,
  ancestorIds: [],
  order: 0,
});

/** 画面の状態を変える */
const set = (state: Record<string, unknown>) =>
  act(async () => useAuthStore.setState(state as never));

const STATS = [
  '今月の配信数',
  '完了タスク数',
  '今月のタスク数',
  'コラボ調整中',
  'タスク完了率',
] as const;
const OTHERS = [...STATS, '締切が近いタスク', 'コラボ打診'];
const CARD = 'チームに参加または作成する';
const LOAD_ERROR = 'チームの情報を読み込めませんでした';
const NOTICE = '利用規約・プライバシーポリシーを改定しました';

describe('ダッシュボードの所属者数と読み込みによる出し分け', () => {
  let container: HTMLDivElement;
  let root: Root;

  const text = () => container.textContent;
  const all = <T extends Element = HTMLElement>(selector: string) => [
    ...container.querySelectorAll<T>(selector),
  ];
  const headings = () => all('h3').map((h) => h.textContent);
  const joinCards = () => headings().filter((h) => h === CARD).length;
  const memberColumn = () => container.querySelector('[data-testid="dashboard-members"]');
  const spinner = () => container.querySelector('[data-slot="spinner"]');
  const alerts = () => all('[role="alert"]').map((a) => a.textContent);
  const banner = () => container.querySelector('a[aria-label^="PARTYプランのお知らせ"]');
  const statCard = (label: string) =>
    all('[data-slot="card"]').find((c) => c.querySelector('p')?.textContent === label)
      ?.textContent ?? null;
  const button = (name: string) =>
    defined([...document.querySelectorAll('button')].find((b) => b.textContent === name));
  const input = (selector: string) => defined(document.querySelector<HTMLInputElement>(selector));
  const type = (el: HTMLInputElement, value: string) =>
    act(async () => {
      // React の onChange を発火させるため、ネイティブの setter で値を入れる
      defined(
        defined(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')).set
      ).call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const click = (name: string) => act(async () => button(name).click());

  async function open(state: Record<string, unknown> = {}) {
    useAuthStore.setState({
      currentUser: { uid: 'me' },
      currentTeam: { id: 't1' },
      currentTeamId: 't1',
      teamIds: ['t1'],
      members: solo,
      loading: false,
      userDocStatus: 'ready',
      membersStatus: 'ready',
      ...state,
    } as never);
    await act(async () => root.render(<DashboardPage />));
  }

  const expectOthers = () => {
    for (const label of STATS) expect(statCard(label)).not.toBeNull();
    expect(headings()).toContain('締切が近いタスク');
    expect(headings()).toContain('コラボ打診');
  };
  const expectNoContent = () => {
    expect(joinCards()).toBe(0);
    expect(memberColumn()).toBeNull();
    for (const label of OTHERS) expect(text()).not.toContain(label);
  };
  const expectDuo = () => {
    expectOthers();
    expect(memberColumn()?.querySelectorAll('li')).toHaveLength(2);
    expect(joinCards()).toBe(0);
    expect(alerts()).toEqual([]);
  };
  const expectLoadError = () => {
    expect(alerts()).toEqual([LOAD_ERROR]);
    expect(spinner()).toBeNull();
    expectNoContent();
  };

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    localStorage.clear();
    // 閉じたダイアログが退場アニメーションの間 DOM に残らないようにする
    MotionGlobalConfig.skipAnimations = true;
    mocks.collabs = [{ status: 'open' }];
    mocks.fetchAllTaskItems.mockResolvedValue([
      item('完了', 'done', null),
      item('未完了', 'todo', new Date()),
    ]);
    mocks.createTeam.mockReset();
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    MotionGlobalConfig.skipAnimations = false;
  });

  it('ソロチームでもほかの欄を出す（AC-1）', async () => {
    await open();

    expect(statCard('今月の配信数')).toBe('今月の配信数1');
    expect(statCard('完了タスク数')).toBe('完了タスク数1');
    expect(statCard('今月のタスク数')).toBe('今月のタスク数2');
    expect(statCard('コラボ調整中')).toBe('コラボ調整中1');
    expect(statCard('タスク完了率')).toBe('タスク完了率50%1/2件');
    expect(all('[data-testid="upcoming-task-item"]').map((e) => e.textContent)).toEqual([
      expect.stringContaining('未完了'),
    ]);
    expect(text()).toContain('1件の打診が回答待ちです');
  });

  it('ソロチームは「チームメンバー」欄の代わりに、カードを「コラボ打診」の後に出す（AC-2）', async () => {
    await open();

    expect(joinCards()).toBe(1);
    const h3 = (name: string) => defined(all('h3').find((h) => h.textContent === name));
    expect(
      h3('コラボ打診').compareDocumentPosition(h3(CARD)) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(input('input[aria-label="チームコードを入力"]')).toBeTruthy();
    expect(button('チームを作成する')).toBeTruthy();
    expect(memberColumn()).toBeNull();
    expect(headings()).not.toContain('チームメンバー');
    expect(text()).not.toContain('管理 →');
  });

  it.each([
    ['light', true],
    ['party', false],
  ])('ソロチームの告知バナーは %s プランで %s（AC-4）', async (plan, shown) => {
    await open({ members: [member('me', plan)] });
    expect(banner() !== null).toBe(shown);
  });

  it('所属者 2 人は、ほかの欄と 2 人の欄を出し、カードは出さない（AC-6）', async () => {
    await open({ members: duo });
    expectDuo();
  });

  it('所属者が届くまでは読み込み中だけを出し、カードを経ずに所属者の表示になる（AC-7・AC-8）', async () => {
    await open({ members: [], currentTeamId: null, currentTeam: null, userDocStatus: 'loading' });
    expect(spinner()).not.toBeNull();
    expectNoContent();

    await set({ currentTeamId: 't1', userDocStatus: 'ready', membersStatus: 'loading' });
    expect(spinner()).not.toBeNull();
    expectNoContent();

    await set({ currentTeam: { id: 't1' }, members: duo, membersStatus: 'ready' });
    expectDuo();
  });

  it('チーム未参加はカードだけを出す（AC-9）', async () => {
    await open({ members: [], currentTeamId: null, currentTeam: null });

    expect(headings()).toEqual([CARD]);
    for (const label of OTHERS) expect(text()).not.toContain(label);
    expect(memberColumn()).toBeNull();
    expect(text()).not.toContain(NOTICE);
    expect(banner()).toBeNull();
  });

  it.each([
    [
      'アクティブチームの有無',
      { currentTeamId: null, currentTeam: null, userDocStatus: 'error', membersStatus: 'loading' },
    ],
    ['所属者', { membersStatus: 'error' }],
  ])('%sを読めなければ、エラーだけを出す（AC-10）', async (_, state) => {
    await open({ members: [], ...state });
    expectLoadError();
  });

  it('切り替えの読み込み中は、入力を残してカードを出し続ける（AC-11）', async () => {
    await open();
    const code = () => input('input[aria-label="チームコードを入力"]');
    await type(code(), 'ABC123');

    await set({ currentTeamId: 't2', membersStatus: 'loading' });

    expect(code().value).toBe('ABC123');
    expect(joinCards()).toBe(1);
    expect(spinner()).toBeNull();
  });

  async function createTeamFromCard() {
    await open();
    await click('チームを作成する');
    await type(input('input[placeholder="例: 配信チーム"]'), '新チーム');
    await click('作成する');
    expect(mocks.createTeam.mock.calls).toEqual([[{ name: '新チーム' }]]);
  }

  it('カードからチームを作成すると、モーダルが閉じる（AC-12）', async () => {
    mocks.createTeam.mockResolvedValue({});
    await createTeamFromCard();
    expect(document.querySelector('input[placeholder="例: 配信チーム"]')).toBeNull();
  });

  it('作成に失敗すると、モーダルにエラーを出す（AC-12）', async () => {
    mocks.createTeam.mockRejectedValue({ code: 'functions/unauthenticated' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await createTeamFromCard();
    expect(input('input[placeholder="例: 配信チーム"]')).toBeTruthy();
    expect(document.body.textContent).toContain(
      'ログイン状態が関数に渡っていません（functions/unauthenticated）'
    );
  });

  it('タスクを読めなければ、タスクの数字を出さず、カードは出す（AC-13）', async () => {
    mocks.fetchAllTaskItems.mockRejectedValue(new Error('permission-denied'));
    await open();

    expect(alerts()).toEqual(['タスクを読み込めませんでした']);
    for (const label of ['完了タスク数', '今月のタスク数', 'タスク完了率']) {
      expect(statCard(label)).toBeNull();
    }
    expect(joinCards()).toBe(1);
  });

  it.each([
    [1, solo],
    [2, duo],
  ])(
    '所属者 %i 人の表示は切り替えの読み込み中も続き、失敗でエラーに替わる（AC-14）',
    async (_, members) => {
      await open({ members });
      const before = container.innerHTML;

      await set({ currentTeamId: 't2', membersStatus: 'loading' });
      expect(container.innerHTML).toBe(before);

      await set({ membersStatus: 'error' });
      expectLoadError();
    }
  );

  it('エラーの後に別のチームへ切り替えると、エラーは消える（AC-15）', async () => {
    await open({ members: duo });
    await set({ membersStatus: 'error' });
    expectLoadError();

    await set({ currentTeamId: 't2', membersStatus: 'loading' });
    expectDuo();

    await set({ members: solo, membersStatus: 'ready' });
    expectOthers();
    expect(joinCards()).toBe(1);
    expect(alerts()).toEqual([]);
  });

  it('users/{uid} の購読だけの失敗では、今の表示を続ける（AC-16）', async () => {
    await open({ members: duo });
    await set({ userDocStatus: 'error' });
    expectDuo();
  });
});
