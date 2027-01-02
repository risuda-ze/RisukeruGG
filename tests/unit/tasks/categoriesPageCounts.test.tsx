import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskStatus } from '@/types/entities';

/* 状態の設定画面（/settings/categories）の、状態ごとのタスク件数（taskItems を集計クエリで数える）と、並び替え・編集の保存・一覧の購読の失敗 */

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
  categories: [] as unknown[],
  categoriesError: false,
  reorder: vi.fn(),
  updateColumn: vi.fn(),
  updateCategory: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { error: state.toastError } }));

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
  updateColumn: state.updateColumn,
  deleteColumn: vi.fn(),
  reorderColumns: state.reorder,
}));
vi.mock('@/lib/repositories/categories', () => ({
  createCategory: vi.fn(),
  updateCategory: state.updateCategory,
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
    state.categories = [];
    state.updateColumn.mockReset().mockResolvedValue(undefined);
    state.updateCategory.mockReset().mockResolvedValue(undefined);
    state.count.mockResolvedValue({ todo: 0, done: 0 });
    state.reorder.mockReset().mockResolvedValue(undefined);
    state.toastError.mockReset();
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

  for (const [label, index] of [
    ['上へ移動', 1],
    ['下へ移動', 0],
  ] as const) {
    const move = () =>
      act(async () =>
        container
          .querySelectorAll<HTMLButtonElement>(`button[aria-label="${label}"]`)
          [index].click()
      );
    const swapped = [
      { id: 'done', order: 0 },
      { id: 'todo', order: 1 },
    ];

    it(`「${label}」の保存が失敗したら、エラーを表示する`, async () => {
      state.reorder.mockRejectedValue(new Error('permission-denied'));
      await render();
      await move();

      expect(state.reorder).toHaveBeenCalledWith('t1', swapped);
      expect(state.toastError).toHaveBeenCalledWith('ステータスの並び替えに失敗しました');
    });

    it(`「${label}」の保存が成功したら、エラーを出さない`, async () => {
      await render();
      await move();

      expect(state.reorder).toHaveBeenCalledWith('t1', swapped);
      expect(state.toastError).not.toHaveBeenCalled();
    });
  }

  const dialog = () => document.querySelector('[role="dialog"]');
  const dialogInput = () => defined(dialog()?.querySelector('input'));
  const click = (el: Element) => act(async () => (el as HTMLElement).click());
  const save = () =>
    click(
      defined(
        [...defined(dialog()).querySelectorAll('button')].find((b) => b.textContent === '保存する')
      )
    );
  // React の入力は、value の setter を直接呼んでから input イベントを出さないと反映されない
  const type = (value: string) =>
    act(async () => {
      const setter = defined(
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
      ).set;
      defined(setter).call(dialogInput(), value);
      dialogInput().dispatchEvent(new Event('input', { bubbles: true }));
    });
  const openEdit = async (index: number) => {
    await render();
    await click(container.querySelectorAll('button[aria-label="編集"]')[index]);
  };

  for (const { kind, update, args } of [
    {
      kind: 'ステータス',
      update: state.updateColumn,
      args: (name: string) => [
        't1',
        'todo',
        { name, color: '#000', icon: null, role: null },
        undefined,
      ],
    },
    {
      kind: 'カテゴリ',
      update: state.updateCategory,
      args: (name: string) => ['t1', 'cat', { name, color: '#000', icon: null }],
    },
  ]) {
    const setUp = () => {
      if (kind === 'カテゴリ')
        state.categories = [{ id: 'cat', name: '雑談', color: '#000', icon: null }];
    };

    it(`${kind}の編集の保存が失敗したら、エラーを出し、入力を残してもう一度保存できる`, async () => {
      setUp();
      update.mockRejectedValueOnce(new Error('permission-denied'));
      await openEdit(0);
      await type('直した名前');
      await save();

      expect(state.toastError).toHaveBeenCalledWith(`${kind}の保存に失敗しました`);
      expect(dialogInput().value).toBe('直した名前');

      await save();
      expect(update).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenLastCalledWith(...args('直した名前'));
      expect(dialog()).toBeNull();
    });

    it(`${kind}の編集の保存が成功したら、ダイアログを閉じ、エラーを出さない`, async () => {
      setUp();
      await openEdit(0);
      await save();

      expect(update).toHaveBeenCalledTimes(1);
      expect(dialog()).toBeNull();
      expect(state.toastError).not.toHaveBeenCalled();
    });
  }

  it('完了列にする保存は、前の完了列の解除を同じ呼び出しに含める', async () => {
    await openEdit(0);
    await click(
      defined(
        [...defined(dialog()).querySelectorAll('p')].find((p) => p.textContent === '完了列に設定')
      )
    );
    await save();

    expect(state.updateColumn).toHaveBeenCalledTimes(1);
    expect(state.updateColumn).toHaveBeenCalledWith(
      't1',
      'todo',
      expect.objectContaining({ role: 'done' }),
      'done'
    );
  });

  // fieldset で無効にした部品は disabled プロパティが false のままなので、:disabled で見る
  const formControls = (placeholder: string) => [
    ...defined(
      defined(container.querySelector(`input[placeholder="${placeholder}"]`)).closest('form')
    ).querySelectorAll('input, button'),
  ];

  for (const { failed, placeholder, other } of [
    { failed: 'statusesError', placeholder: 'ステータス名', other: 'カテゴリ名' },
    { failed: 'categoriesError', placeholder: 'カテゴリ名', other: 'ステータス名' },
  ] as const) {
    it(`「${placeholder}」の一覧の購読の失敗中だけ、その追加フォーム全体を無効にする`, async () => {
      await render();
      expect(formControls(placeholder)[0].matches(':disabled')).toBe(false);

      state[failed] = true;
      await render();
      expect(formControls(placeholder).every((el) => el.matches(':disabled'))).toBe(true);
      expect(formControls(other)[0].matches(':disabled')).toBe(false);

      state[failed] = false;
      await render();
      expect(formControls(placeholder)[0].matches(':disabled')).toBe(false);
    });
  }
});
