import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskStatus } from '@/types/entities';

/* TA-008-1: 状態の設定画面（/settings/categories）の「ステータスを追加」は、状態が 30 個以上なら追加できない */

const state = vi.hoisted(() => ({
  statuses: [] as unknown[],
  subscribe: () => () => {},
  createColumn: vi.fn(),
  LimitError: class TaskStatusLimitError extends Error {},
}));

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) =>
    selector({
      currentUser: { uid: 'u_me' },
      currentTeam: { id: 't1' },
      members: [{ userId: 'u_me', role: 'member' }],
    }),
}));
vi.mock('@/stores/taskStatuses', () => ({
  useTaskStatusesStore: (selector: (s: unknown) => unknown) =>
    selector({ statuses: state.statuses, error: false, subscribe: state.subscribe }),
}));
vi.mock('@/stores/categories', () => ({
  useCategoryStore: (selector: (s: unknown) => unknown) =>
    selector({ categories: [], subscribe: state.subscribe }),
}));
vi.mock('@/lib/repositories/taskItems', () => ({ countTaskItemsByStatus: async () => ({}) }));
vi.mock('@/lib/repositories/taskStatuses', () => ({
  TASK_STATUS_LIMIT: 30,
  TaskStatusLimitError: state.LimitError,
  createColumn: state.createColumn,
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

const LIMIT_MESSAGE = 'ステータスは最大30個までです';
const makeStatuses = (n: number): TaskStatus[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `s${i}`,
    name: `状態${i}`,
    order: i,
    color: '#000',
    role: i === 0 ? 'done' : null,
    icon: null,
    createdAt: new Date(0),
  }));

describe('状態の設定画面の状態の数の上限', () => {
  let container: HTMLDivElement;
  let root: Root;

  const render = () => act(async () => root.render(<CategorySettingsPage />));
  const statusInput = () =>
    defined(container.querySelector<HTMLInputElement>('input[placeholder="ステータス名"]'));
  const addButton = () =>
    defined(
      defined(statusInput().closest('form')).querySelector<HTMLButtonElement>(
        'button[type="submit"]'
      )
    );
  const typeName = (value: string) =>
    act(() => {
      const setter = defined(
        defined(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')).set
      );
      setter.call(statusInput(), value);
      statusInput().dispatchEvent(new Event('input', { bubbles: true }));
    });
  const submit = () => act(async () => addButton().click());
  const statusCard = () => defined(defined(statusInput().closest('form')).parentElement);

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    state.createColumn.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('AC-5: 30 件なら「追加する」が無効で、上限の文言を出す', async () => {
    state.statuses = makeStatuses(30);
    await render();
    typeName('新しい状態');

    expect(addButton().disabled).toBe(true);
    expect(statusCard().textContent).toContain(LIMIT_MESSAGE);
  });

  it('AC-6: 29 件なら名前を入れると「追加する」が有効で、上限の文言を出さない', async () => {
    state.statuses = makeStatuses(29);
    await render();
    typeName('新しい状態');

    expect(addButton().disabled).toBe(false);
    expect(container.textContent).not.toContain(LIMIT_MESSAGE);
  });

  it('AC-7: 追加で TaskStatusLimitError なら入力欄のエラーに上限の文言を出し、名前を残す', async () => {
    state.statuses = makeStatuses(29);
    state.createColumn.mockRejectedValue(new state.LimitError('limit'));
    await render();
    typeName('新しい状態');
    await submit();

    expect(state.createColumn).toHaveBeenCalled();
    expect(statusInput().value).toBe('新しい状態');
    expect(statusCard().textContent).toContain(LIMIT_MESSAGE);
    expect(statusCard().textContent).not.toContain('カラムの追加に失敗しました');
  });

  it('AC-8: 追加でそれ以外の例外なら「カラムの追加に失敗しました」を出す', async () => {
    state.statuses = makeStatuses(29);
    state.createColumn.mockRejectedValue(new Error('unavailable'));
    await render();
    typeName('新しい状態');
    await submit();

    expect(statusCard().textContent).toContain('カラムの追加に失敗しました');
    expect(statusCard().textContent).not.toContain(LIMIT_MESSAGE);
  });

  it('AC-9: 31 件以上でも追加だけ止め、各状態の編集・並び替え・削除は操作できる', async () => {
    state.statuses = makeStatuses(31);
    await render();
    typeName('新しい状態');

    expect(addButton().disabled).toBe(true);
    expect(statusCard().textContent).toContain(LIMIT_MESSAGE);
    for (const label of ['編集', '削除']) {
      const buttons = [
        ...container.querySelectorAll<HTMLButtonElement>(`button[aria-label="${label}"]`),
      ];
      expect(buttons).toHaveLength(31);
      expect(buttons.every((b) => !b.disabled)).toBe(true);
    }
    // 並び替えは端の 1 つ以外が押せる（30 件以下と同じ）
    const up = [...container.querySelectorAll<HTMLButtonElement>('button[aria-label="上へ移動"]')];
    const down = [
      ...container.querySelectorAll<HTMLButtonElement>('button[aria-label="下へ移動"]'),
    ];
    expect(up.filter((b) => !b.disabled)).toHaveLength(30);
    expect(down.filter((b) => !b.disabled)).toHaveLength(30);
  });
});
