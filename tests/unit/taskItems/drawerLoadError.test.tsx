import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Operations from '@/lib/taskItems/operations';
import type { TaskItem, TaskItemEvent } from '@/types/taskItems';

/* タスク詳細の、子と変更の記録の購読が失敗したときのエラー表示 */

const LOAD_ERROR = '子タスクと変更の記録を読み込めませんでした';
const SAVE_ERROR = '保存に失敗しました。時間をおいてもう一度お試しください';

// ストアの値は参照を固定する（毎回作り直すと購読の effect が描画のたびに走り直す）
const state = vi.hoisted(() => ({
  members: [{ userId: 'me', displayName: '自分', role: 'member' }],
  categories: [],
  statuses: [
    { id: 'todo', name: '未着手', order: 0, color: '#000', role: null, icon: null },
    { id: 'doing', name: '進行中', order: 1, color: '#000', role: null, icon: null },
  ],
  changeStatus: vi.fn(),
  children: { next: null as null | ((c: TaskItem[]) => void), fail: null as null | (() => void) },
  events: {
    next: null as null | ((e: TaskItemEvent[]) => void),
    fail: null as null | (() => void),
  },
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/firebase/client', () => ({ db: {}, auth: {} }));
vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) =>
    selector({ currentUser: { uid: 'me' }, currentTeam: { id: 't1' }, members: state.members }),
}));
vi.mock('@/stores/categories', () => ({
  CATEGORY_LOAD_ERROR: 'カテゴリを読み込めませんでした',
  useCategoryStore: (selector: (s: unknown) => unknown) =>
    selector({ categories: state.categories, loading: false, error: false }),
}));
vi.mock('@/stores/taskStatuses', () => ({
  useTaskStatusesStore: (selector: (s: unknown) => unknown) =>
    selector({ statuses: state.statuses }),
}));
vi.mock('@/lib/repositories/taskItems', () => ({
  firestoreTaskItemsPort: {},
  subscribeTaskItemChildren: (
    _t: string,
    _i: string,
    next: (c: TaskItem[]) => void,
    fail: () => void
  ) => {
    state.children = { next, fail };
    return () => {};
  },
  subscribeTaskItemEvents: (
    _t: string,
    _i: string,
    next: (e: TaskItemEvent[]) => void,
    fail: () => void
  ) => {
    state.events = { next, fail };
    return () => {};
  },
}));
vi.mock('@/lib/taskItems/operations', async (importOriginal) => ({
  ...(await importOriginal<typeof Operations>()),
  changeTaskItemStatus: state.changeStatus,
}));
// 状態の変更を操作しやすいように、素の要素に置き換える
vi.mock('@/components/ui/Dropdown', () => ({
  Dropdown: (p: { 'aria-label'?: string; onChange?: (v: string) => void }) => (
    <button type="button" aria-label={p['aria-label']} onClick={() => p.onChange?.('doing')} />
  ),
}));

import { TaskItemDrawer } from '@/components/gantt/TaskItemDrawer';

const item = {
  id: 'i1',
  title: 'タスク',
  columnId: 'todo',
  categoryId: null,
  description: null,
  assigneeId: 'me',
  startAt: null,
  dueAt: null,
  allDay: false,
  parentId: null,
  ancestorIds: [],
} as unknown as TaskItem;

describe('タスク詳細の読み込みの失敗', () => {
  let container: HTMLDivElement;
  let root: Root;

  // ドロワーは body 直下へ描画される
  const alerts = () =>
    [...document.body.querySelectorAll('[role="alert"]')].map((a) => a.textContent);
  const emit = (fn: () => void) => act(async () => fn());
  const changeStatus = () =>
    emit(() =>
      defined(document.body.querySelector<HTMLButtonElement>('[aria-label="状態"]')).click()
    );

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    state.changeStatus.mockReset();
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    await act(async () =>
      root.render(
        <TaskItemDrawer itemId="i1" items={[item]} onClose={vi.fn()} onOpenItem={vi.fn()} />
      )
    );
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it.each([
    ['children', 'events'],
    ['events', 'children'],
  ] as const)('AC-42: %s だけ直っても消えず、両方直ると消える', async (first, second) => {
    await emit(() => defined(state.children.fail)());
    await emit(() => defined(state.events.fail)());
    expect(alerts()).toEqual([LOAD_ERROR]);

    await emit(() => defined(state[first].next)([]));
    expect(alerts()).toEqual([LOAD_ERROR]);

    await emit(() => defined(state[second].next)([]));
    expect(alerts()).toEqual([]);
  });

  it('AC-43: 状態の変更が成功しても、読み込みの失敗は残る', async () => {
    await emit(() => defined(state.children.fail)());
    await changeStatus();

    expect(state.changeStatus).toHaveBeenCalledTimes(1);
    expect(alerts()).toEqual([LOAD_ERROR]);
  });

  it('AC-44: 子が正常に届いても、操作の失敗は残る', async () => {
    state.changeStatus.mockRejectedValue(new Error('x'));
    await changeStatus();
    await emit(() => defined(state.children.next)([]));

    expect(alerts()).toEqual([SAVE_ERROR]);
  });
});
