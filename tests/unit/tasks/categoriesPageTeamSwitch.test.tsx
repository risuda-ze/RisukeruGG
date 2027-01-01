import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defined } from '../../helpers/defined';
import { click, deferred, dialog, dialogInput, typeInDialog } from '../../helpers/dom';

/* カテゴリ設定の削除の確認と編集は、開いた後にアクティブチームが変わったら何も実行せずに閉じる（UI-045） */

// ストアの値は参照を固定する（毎回作り直すと購読の effect が描画のたびに走り直す）
const state = vi.hoisted(() => ({
  currentTeamId: 't1',
  currentTeam: null as { id: string } | null,
  members: [{ userId: 'u_me', role: 'member' }],
  statuses: ['todo', 'doing'].map((id, order) => ({
    id,
    name: id,
    order,
    color: '#000',
    icon: null,
  })),
  categories: [{ id: 'c1', name: 'カテゴリ1', color: '#000', icon: null }],
  subscribe: () => () => {},
  count: () => Promise.resolve({}),
  deleteColumn: vi.fn(),
  deleteCategory: vi.fn(),
  updateColumn: vi.fn(),
  updateCategory: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { error: state.toastError } }));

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
  updateColumn: state.updateColumn,
  deleteColumn: state.deleteColumn,
  reorderColumns: vi.fn(),
}));
vi.mock('@/lib/repositories/categories', () => ({
  createCategory: vi.fn(),
  updateCategory: state.updateCategory,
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

const EDIT_CASES = [
  {
    label: 'カテゴリ',
    row: 0,
    run: state.updateCategory,
    args: ['t1', 'c1', { name: '変更後', color: '#000', icon: null }],
    message: 'カテゴリの保存に失敗しました',
  },
  {
    label: 'ステータス',
    row: 1,
    run: state.updateColumn,
    args: ['t1', 'todo', { name: '変更後', color: '#000', icon: null, role: null }, undefined],
    message: 'ステータスの保存に失敗しました',
  },
];

describe.each(EDIT_CASES)(
  '#929: 編集中にチームが変わる（$label）',
  ({ row, run, args, message }) => {
    let root: Root;
    let container: HTMLDivElement;

    const render = () => act(async () => root.render(<CategorySettingsPage />));
    const setTeam = async (currentTeamId: string, currentTeam: { id: string } | null) => {
      state.currentTeamId = currentTeamId;
      state.currentTeam = currentTeam;
      await render();
    };
    const switchTeam = async () => {
      await setTeam('t2', state.currentTeam);
      await setTeam('t2', { id: 't2' });
    };
    const openEdit = async () => {
      await act(async () =>
        defined(
          container.querySelectorAll<HTMLButtonElement>('button[aria-label="編集"]')[row]
        ).click()
      );
      await typeInDialog('変更後');
    };
    const save = () => click('保存する');
    const expectClosed = () => vi.waitFor(() => expect(dialog()).toBeNull());
    /** 保存を押し、応答の前の状態にする */
    const saveAndWait = async () => {
      const response = deferred();
      run.mockReturnValueOnce(response.promise);
      await openEdit();
      await save();
      return response;
    };

    beforeEach(async () => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      vi.stubGlobal('matchMedia', () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      vi.resetAllMocks();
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

    it('AC-1: 保存せずに閉じる', async () => {
      await openEdit();
      await switchTeam();
      await expectClosed();
      expect(run).not.toHaveBeenCalled();
      expect(state.toastError).not.toHaveBeenCalled();
    });

    it('AC-3: currentTeam が届く前に開いた編集も、届いたら閉じる', async () => {
      await setTeam('t2', { id: 't1' });
      await openEdit();
      expect(dialog()).not.toBeNull();
      await setTeam('t2', { id: 't2' });
      await expectClosed();
      expect(run).not.toHaveBeenCalled();
    });

    it('AC-4: 保存中に切り替えて成功したら、応答の後に閉じる', async () => {
      const response = await saveAndWait();
      await switchTeam();
      expect(dialog()).not.toBeNull();
      await act(async () => response.resolve());
      await expectClosed();
      expect(run.mock.calls).toEqual([args]);
      expect(state.toastError).not.toHaveBeenCalled();
    });

    it('AC-5: 保存中に切り替えて失敗したら、閉じて toast に 1 回出す', async () => {
      const response = await saveAndWait();
      await switchTeam();
      await act(async () => response.reject(new Error()));
      await expectClosed();
      expect(state.toastError.mock.calls).toEqual([[message]]);
      expect(run.mock.calls).toEqual([args]);
    });

    it('AC-10・AC-7: 失敗したら入力が残り、その後の切り替えでは toast を増やさず閉じる', async () => {
      run.mockRejectedValueOnce(new Error());
      await openEdit();
      await save();
      expect(dialogInput().value).toBe('変更後');
      expect(state.toastError.mock.calls).toEqual([[message]]);
      await switchTeam();
      await expectClosed();
      expect(state.toastError).toHaveBeenCalledOnce();
    });

    it('AC-9: チームが変わらない更新では、入力が残る', async () => {
      await openEdit();
      state.members = [{ userId: 'u_me', role: 'member' }];
      await setTeam('t1', { id: 't1' });
      expect(dialogInput().value).toBe('変更後');
    });

    it('AC-12: 保存中に切り替えて元に戻した後の失敗では、閉じない', async () => {
      const response = await saveAndWait();
      await switchTeam();
      await setTeam('t1', { id: 't1' });
      await act(async () => response.reject(new Error()));
      expect(dialogInput().value).toBe('変更後');
      expect(state.toastError.mock.calls).toEqual([[message]]);
    });

    it('AC-13: 切替先を読めなくなったら閉じ、読めた後も開かない', async () => {
      await setTeam('t2', { id: 't1' });
      await openEdit();
      await setTeam('t2', null);
      await setTeam('t2', { id: 't2' });
      await expectClosed();
      expect(run).not.toHaveBeenCalled();
      expect(state.toastError).not.toHaveBeenCalled();
    });

    it.each(['成功', '失敗'])(
      'AC-14・AC-15: 保存中に切替先を読めなくなって%sしたら閉じ、読めた後も開かない',
      async (result) => {
        const response = await saveAndWait();
        await setTeam('t2', null);
        await act(async () =>
          result === '成功' ? response.resolve() : response.reject(new Error())
        );
        await setTeam('t2', { id: 't2' });
        await expectClosed();
        expect(run.mock.calls).toEqual([args]);
        expect(state.toastError.mock.calls).toEqual(result === '成功' ? [] : [[message]]);
      }
    );
  }
);
