import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskStatus } from '@/types/entities';
import type { TaskItem } from '@/types/taskItems';

/* ダッシュボードの完了率・統計カード・「締切が近いタスク」は、taskItems だけから出す */

// vi.mock のファクトリから使うので、まとめて巻き上げる
const { mocks, select, noop, member } = vi.hoisted(() => ({
  mocks: {
    fetchAllTaskItems: vi.fn(),
    statuses: [] as TaskStatus[],
    statusesError: false,
    categoriesError: false,
  },
  select: (state: unknown) => (selector: (s: unknown) => unknown) => selector(state),
  noop: () => () => {},
  member: (userId: string, displayName: string) => ({
    userId,
    displayName,
    avatarUrl: null,
    role: 'member',
    plan: 'party',
    // ダッシュボードのチームメンバー欄が参加日時で並べるため必須（TE-026）
    joinedAt: new Date('2026-04-01T00:00:00Z'),
  }),
}));

vi.mock('@/stores/auth', () => ({
  useAuthStore: select({
    currentUser: { uid: 'me' },
    currentTeam: { id: 't1' },
    members: [member('me', '自分'), member('x', '担当X')],
    loading: false,
  }),
}));
vi.mock('@/stores/schedule', () => ({
  useScheduleStore: select({ schedules: [], subscribe: noop }),
}));
vi.mock('@/stores/categories', () => ({
  useCategoryStore: (selector: (s: unknown) => unknown) =>
    selector({ categories: [], error: mocks.categoriesError, subscribe: noop }),
  CATEGORY_LOAD_ERROR: 'カテゴリを読み込めませんでした',
}));
vi.mock('@/stores/taskStatuses', () => ({
  useTaskStatusesStore: (selector: (s: unknown) => unknown) =>
    selector({
      statuses: mocks.statuses,
      loading: false,
      error: mocks.statusesError,
      subscribe: noop,
    }),
}));
vi.mock('@/lib/repositories/taskItems', () => ({ fetchAllTaskItems: mocks.fetchAllTaskItems }));
vi.mock('@/lib/repositories/collabs', () => ({ subscribeCollabSessions: noop }));
vi.mock('@/lib/repositories/teams', () => ({ createTeam: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/components/layout/TopBar', () => ({ TopBar: () => null }));
vi.mock('@/components/plan/BannerAd', () => ({ BannerAd: () => null }));
vi.mock('@/components/dashboard/LegalUpdateNotice', () => ({ LegalUpdateNotice: () => null }));
vi.mock('@/components/team/TeamJoinForm', () => ({ TeamJoinForm: () => null }));

import DashboardPage from '@/app/(protected)/dashboard/page';

const d = (m: number, day: number) => new Date(2026, m - 1, day);
/** JST の日の 00:00（タスクの日時。実行環境の時刻帯に依らない） */
const jst = (m: number, day: number) => new Date(Date.UTC(2026, m - 1, day, -9));

const status = (id: string, role: 'done' | null, order: number): TaskStatus => ({
  id,
  name: id,
  order,
  color: '#000000',
  role,
  icon: null,
  createdAt: d(11, 1),
});

function item(partial: Partial<TaskItem> & { id: string }): TaskItem {
  return {
    title: partial.id,
    columnId: 'todo',
    categoryId: null,
    description: null,
    assigneeId: null,
    startAt: null,
    dueAt: null,
    allDay: false,
    parentId: null,
    ancestorIds: [],
    order: 0,
    playbookId: null,
    playbookVersion: null,
    linkedScheduleId: null,
    discord: null,
    videoRequestId: null,
    thumbnailRequestId: null,
    createdBy: 'u',
    updatedBy: 'u',
    createdAt: d(11, 1),
    updatedAt: d(11, 1),
    ...partial,
  };
}

/** 終日のタスク。day は 12 月の締切の日 */
const dueOn = (id: string, day: number, rest: Partial<TaskItem> = {}) =>
  item({ id, startAt: jst(12, day), dueAt: jst(12, day + 1), allDay: true, ...rest });

describe('ダッシュボードのタスクの集計', () => {
  let container: HTMLDivElement;
  let root: Root;

  /** ラベルの統計カードの本文。カードが無ければ null */
  const statCard = (label: string) =>
    [...container.querySelectorAll('[data-slot="card"]')].find(
      (c) => c.querySelector('p')?.textContent === label
    )?.textContent ?? null;
  const cards = () => [...container.querySelectorAll('[data-testid="upcoming-task-item"]')];

  async function renderPage() {
    await act(async () => root.render(<DashboardPage />));
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.statuses = [status('todo', null, 0), status('done', 'done', 1)];
    mocks.statusesError = false;
    mocks.categoriesError = false;
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    mocks.fetchAllTaskItems.mockReset();
  });

  it('親 1 + 子 3（完了 2）+ 単発 1 は、完了率 50%・完了 2・全 4（AC-31）', async () => {
    mocks.fetchAllTaskItems.mockResolvedValue([
      item({ id: 'p', title: '動画A' }),
      item({ id: 'c1', parentId: 'p', ancestorIds: ['p'], columnId: 'done' }),
      item({ id: 'c2', parentId: 'p', ancestorIds: ['p'], columnId: 'done' }),
      item({ id: 'c3', title: '編集', parentId: 'p', ancestorIds: ['p'], assigneeId: 'x' }),
      item({ id: 's', title: '備品購入' }),
    ]);
    await renderPage();

    expect(mocks.fetchAllTaskItems).toHaveBeenCalledWith('t1');
    expect(statCard('完了タスク数')).toBe('完了タスク数2');
    expect(statCard('今月のタスク数')).toBe('今月のタスク数4');
    expect(statCard('タスク完了率')).toBe('タスク完了率50%2/4件');
    // プレビューは未完了で子を持たないタスクだけ。子には最上位タスクのタイトルを添える（「担当」はアバターの頭文字）
    expect(cards().map((c) => c.textContent)).toEqual(['備品購入', '動画A編集担当担当X']);
  });

  it('未完了で子を持たないタスク 8 件のうち、締切の早い順に 6 件を出す（AC-34）', async () => {
    mocks.fetchAllTaskItems.mockResolvedValue(
      [8, 7, 6, 5, 4, 3, 2, 1].map((day) => dueOn(`item${day}`, day))
    );
    await renderPage();

    expect(container.textContent).toContain('締切が近いタスク');
    expect(cards().map((c) => c.getAttribute('href'))).toEqual(
      [1, 2, 3, 4, 5, 6].map((day) => `/gantt/list?item=item${day}`)
    );
    expect(cards()[0].textContent).toBe('item112月1日（火）');
    const all = [...container.querySelectorAll('a')].find((a) =>
      a.textContent.includes('すべて見る')
    );
    expect(all?.getAttribute('href')).toBe('/gantt/list');
  });

  it('タスクが 0 件なら 0% で、「タスクはありません」と出る（AC-33）', async () => {
    mocks.fetchAllTaskItems.mockResolvedValue([]);
    await renderPage();

    expect(statCard('タスク完了率')).toBe('タスク完了率0%0/0件');
    expect(container.textContent).toContain('タスクはありません');
  });

  it('完了の状態が 0 個なら 0%（AC-33）', async () => {
    mocks.statuses = [status('todo', null, 0)];
    mocks.fetchAllTaskItems.mockResolvedValue([item({ id: 'a' }), item({ id: 'b' })]);
    await renderPage();

    expect(statCard('タスク完了率')).toBe('タスク完了率0%0/2件');
  });

  it('読み込みに失敗したら、率・統計・プレビューを出さず、エラーを出す（AC-35）', async () => {
    mocks.fetchAllTaskItems.mockRejectedValue(new Error('permission-denied'));
    await renderPage();

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'タスクを読み込めませんでした'
    );
    for (const label of ['完了タスク数', '今月のタスク数', 'タスク完了率']) {
      expect(statCard(label)).toBeNull();
    }
    expect(cards()).toHaveLength(0);
    expect(container.textContent).not.toContain('タスクはありません');
    // タスク以外の統計は出る
    expect(statCard('今月の配信数')).toBe('今月の配信数0');
  });

  it('状態の購読に失敗したら、タスクを読めても率・統計・プレビューを出さず、エラーを出す', async () => {
    mocks.statuses = [];
    mocks.statusesError = true;
    mocks.fetchAllTaskItems.mockResolvedValue([item({ id: 'a' })]);
    await renderPage();

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'タスクを読み込めませんでした'
    );
    for (const label of ['完了タスク数', '今月のタスク数', 'タスク完了率']) {
      expect(statCard(label)).toBeNull();
    }
    expect(cards()).toHaveLength(0);
    expect(container.textContent).not.toContain('タスクはありません');
  });

  it('カテゴリの購読に失敗したら、エラーを出し、タスクは出したままにする', async () => {
    mocks.categoriesError = true;
    mocks.fetchAllTaskItems.mockResolvedValue([item({ id: 'a' })]);
    await renderPage();

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'カテゴリを読み込めませんでした'
    );
    expect(cards()).toHaveLength(1);
  });
});
