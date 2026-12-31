import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defined } from '../../helpers/defined';

/* カテゴリ設定の削除の確認は、開いた後にアクティブチームが変わったら何も実行せずに閉じる */

// ストアの値は参照を固定する（毎回作り直すと購読の effect が描画のたびに走り直す）
const state = vi.hoisted(() => ({
  currentTeamId: 't1',
  currentTeam: { id: 't1' },
  members: [{ userId: 'u_me', role: 'member' }],
  statuses: ['todo', 'doing'].map((id, order) => ({ id, name: id, order, color: '#000' })),
  categories: [{ id: 'c1', name: 'カテゴリ1', color: '#000', icon: null }],
  subscribe: () => () => {},
  count: () => Promise.resolve({}),
  deleteColumn: vi.fn(),
  deleteCategory: vi.fn(),
}));

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) =>
    selector({
      currentUser: { uid: 'u_me' },
      currentTeamId: state.currentTeamId,
      currentTeam: state.currentTeam,
      members: state.members,
    }),
}));
vi.mock('@/stores/taskStatuses', () => ({
  useTaskStatusesStore: (selector: (s: unknown) => unknown) =>
    selector({ statuses: state.statuses, error: false, subscribe: state.subscribe }),
}));
vi.mock('@/stores/categories', () => ({
  CATEGORY_LOAD_ERROR: 'カテゴリを読み込めませんでした',
  useCategoryStore: (selector: (s: unknown) => unknown) =>
    selector({ categories: state.categories, error: false, subscribe: state.subscribe }),
}));
vi.mock('@/lib/repositories/taskItems', () => ({ countTaskItemsByStatus: state.count }));
vi.mock('@/lib/repositories/taskStatuses', () => ({
  TASK_STATUS_LIMIT: 30,
  TaskStatusLimitError: class extends Error {},
  createColumn: vi.fn(),
  updateColumn: vi.fn(),
  deleteColumn: state.deleteColumn,
  reorderColumns: vi.fn(),
}));
vi.mock('@/lib/repositories/categories', () => ({
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  deleteCategory: state.deleteCategory,
}));
vi.mock('@/components/team/VideoRequestSettings', () => ({ VideoRequestSettings: () => null }));
vi.mock('@/components/layout/TopBar', () => ({ TopBar: () => null }));

import CategorySettingsPage from '@/app/(protected)/settings/categories/page';

// 画面の「削除」ボタンは、カテゴリの行が先、状態の行が後
const CASES = [
  { label: 'カテゴリ', row: 0, run: state.deleteCategory, target: ['t1', 'c1'] },
  {
    label: '状態',
    row: 1,
    run: state.deleteColumn,
    target: ['t1', 'todo', state.statuses],
  },
];

describe.each(CASES)('#842: 確認中にチームが変わる（$label の削除）', ({ row, run, target }) => {
  let root: Root;
  let container: HTMLDivElement;

  const render = () => act(async () => root.render(<CategorySettingsPage />));
  const confirmButton = () =>
    Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent === '削除する');
  const openDelete = () =>
    act(async () =>
      defined(
        container.querySelectorAll<HTMLButtonElement>('button[aria-label="削除"]')[row]
      ).click()
    );
  const switchTeam = async () => {
    state.currentTeamId = 't2';
    await render();
    state.currentTeam = { id: 't2' };
    await render();
  };

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    vi.stubGlobal('alert', vi.fn());
    vi.clearAllMocks();
    state.currentTeamId = 't1';
    state.currentTeam = { id: 't1' };
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    await render();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('何も削除せずに閉じる', async () => {
    await openDelete();
    await switchTeam();
    await vi.waitFor(() => expect(confirmButton()).toBeUndefined());
    expect(run).not.toHaveBeenCalled();
  });

  it('currentTeam が届く前に開いた確認も、届いたら閉じる', async () => {
    state.currentTeamId = 't2';
    await render();
    await openDelete();
    expect(confirmButton()).toBeDefined();
    state.currentTeam = { id: 't2' };
    await render();
    await vi.waitFor(() => expect(confirmButton()).toBeUndefined());
  });

  it('チームが変わらない更新では閉じない', async () => {
    await openDelete();
    state.currentTeam = { id: 't1' };
    await render();
    expect(confirmButton()).toBeDefined();
  });

  it.each(['成功', '失敗'])(
    '実行中にチームが変わっても元のチームに対して実行し、%sしたら閉じる',
    async (result) => {
      let settle = () => {};
      run.mockReturnValueOnce(
        new Promise<void>((resolve, reject) => {
          settle = result === '成功' ? () => resolve() : () => reject(new Error('失敗しました'));
        })
      );
      await openDelete();
      await act(async () => defined(confirmButton()).click());
      await switchTeam();
      expect(confirmButton()).toBeDefined();
      await act(async () => settle());
      await vi.waitFor(() => expect(confirmButton()).toBeUndefined());
      expect(run.mock.calls).toEqual([target]);
      expect(vi.mocked(alert).mock.calls).toEqual(result === '成功' ? [] : [['失敗しました']]);
    }
  );
});
