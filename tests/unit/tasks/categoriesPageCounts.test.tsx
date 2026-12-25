import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskStatus } from '@/types/entities';

/* 状態の設定画面（/settings/categories）の、状態ごとのタスク件数（taskItems を集計クエリで数える） */

const STATUSES: TaskStatus[] = [
  {
    id: 'todo',
    name: '未着手',
    order: 0,
    color: '#000',
    role: null,
    icon: null,
    createdAt: new Date(0),
  },
  {
    id: 'done',
    name: '完了',
    order: 1,
    color: '#000',
    role: 'done',
    icon: null,
    createdAt: new Date(0),
  },
];

// ストアの値は参照を固定する（毎回作り直すと購読の effect が描画のたびに走り直す）
const state = vi.hoisted(() => ({
  statuses: [] as unknown[],
  statusesError: false,
  subscribe: () => () => {},
  count: vi.fn(),
  members: [{ userId: 'u_me', role: 'member' }],
  categories: [],
  categoriesError: false,
}));

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) =>
    selector({ currentUser: { uid: 'u_me' }, currentTeam: { id: 't1' }, members: state.members }),
}));
vi.mock('@/stores/taskStatuses', () => ({
  useTaskStatusesStore: (selector: (s: unknown) => unknown) =>
    selector({ statuses: state.statuses, error: state.statusesError, subscribe: state.subscribe }),
}));
vi.mock('@/stores/categories', () => ({
  CATEGORY_LOAD_ERROR: 'カテゴリを読み込めませんでした',
  useCategoryStore: (selector: (s: unknown) => unknown) =>
    selector({
      categories: state.categories,
      error: state.categoriesError,
      subscribe: state.subscribe,
    }),
}));
vi.mock('@/lib/repositories/taskItems', () => ({ countTaskItemsByStatus: state.count }));
vi.mock('@/lib/repositories/taskStatuses', () => ({
  TASK_STATUS_LIMIT: 30,
  TaskStatusLimitError: class extends Error {},
  createColumn: vi.fn(),
  updateColumn: vi.fn(),
  deleteColumn: vi.fn(),
  reorderColumns: vi.fn(),
}));
vi.mock('@/lib/repositories/categories', () => ({
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  deleteCategory: vi.fn(),
}));
vi.mock('@/components/team/VideoRequestSettings', () => ({ VideoRequestSettings: () => null }));
vi.mock('@/components/layout/TopBar', () => ({ TopBar: () => null }));

import CategorySettingsPage from '@/app/(protected)/settings/categories/page';

describe('状態の設定画面のタスク件数', () => {
  let container: HTMLDivElement;
  let root: Root;

  const render = () => act(async () => root.render(<CategorySettingsPage />));
  const openDelete = (index: number) =>
    act(() =>
      container.querySelectorAll<HTMLButtonElement>('button[aria-label="削除"]')[index].click()
    );

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    state.statuses = STATUSES;
    state.statusesError = false;
    state.categoriesError = false;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    state.count.mockReset();
  });

  it('状態ごとの件数を出し、削除の確認にも同じ件数を出す', async () => {
    state.count.mockResolvedValue({ todo: 3, done: 0 });
    await render();

    expect(state.count).toHaveBeenCalledWith('t1', ['todo', 'done']);
    expect(container.textContent).toContain('3件');
    expect(container.textContent).toContain('0件');
    openDelete(0);
    expect(document.body.textContent).toContain('このステータスには 3件のタスクがあります');
  });

  it('AC-43: 件数の集計に失敗したら件数を出さず、エラーを表示する（0件と出さない）', async () => {
    state.count.mockRejectedValue(new Error('permission-denied'));
    await render();

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'タスクの件数を読み込めませんでした'
    );
    expect(container.textContent).not.toMatch(/\d+件/);
    openDelete(0);
    expect(document.body.textContent).not.toMatch(/\d+件のタスク/);
  });

  it('状態の購読に失敗したら、「ステータスがありません」で代えずエラーを表示する', async () => {
    state.statuses = [];
    state.statusesError = true;
    await render();

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'ステータスを読み込めませんでした'
    );
    expect(container.textContent).not.toContain('ステータスがありません');
  });

  it('カテゴリの購読に失敗したら、「カテゴリがありません」で代えずエラーを表示する', async () => {
    state.count.mockResolvedValue({ todo: 0, done: 0 });
    await render();
    expect(container.textContent).toContain('カテゴリがありません');

    state.categoriesError = true;
    await render();
    const alerts = [...container.querySelectorAll('[role="alert"]')].map((a) => a.textContent);
    expect(alerts).toEqual(['カテゴリを読み込めませんでした']);
    expect(container.textContent).not.toContain('カテゴリがありません');
  });
});
