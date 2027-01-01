import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Operations from '@/lib/taskItems/operations';
import type { Category } from '@/types/entities';
import type { Playbook } from '@/types/playbooks';
import type { TaskItem, TaskItemEvent } from '@/types/taskItems';

/* カテゴリの購読が失敗したときの、タスク詳細・「進め方から生成」・Google カレンダー書き出し */

const CATEGORY_LOAD_ERROR = 'カテゴリを読み込めませんでした';

// ストアの値は参照を固定する（毎回作り直すと購読の effect が描画のたびに走り直す）
const state = vi.hoisted(() => ({
  members: [] as Array<{ userId: string; displayName: string; role: string }>,
  categories: [] as Category[],
  categoriesError: false,
  events: [] as TaskItemEvent[],
  playbooks: [] as Playbook[],
  statuses: [{ id: 'todo', name: '未着手', order: 0, color: '#000', role: null, icon: null }],
  schedules: [],
  generate: vi.fn(),
  runExport: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) =>
    selector({
      currentUser: { uid: 'me', email: 'me@example.com' },
      currentTeamId: 't1',
      currentTeam: { id: 't1', name: 'チーム' },
      members: state.members,
      googleCalendarExports: {},
    }),
}));
vi.mock('@/stores/categories', () => ({
  CATEGORY_LOAD_ERROR: 'カテゴリを読み込めませんでした',
  useCategoryStore: (selector: (s: unknown) => unknown) =>
    selector({ categories: state.categories, loading: false, error: state.categoriesError }),
}));
vi.mock('@/stores/taskStatuses', () => ({
  useTaskStatusesStore: (selector: (s: unknown) => unknown) =>
    selector({ statuses: state.statuses }),
}));
vi.mock('@/stores/schedule', () => ({
  useScheduleStore: (selector: (s: unknown) => unknown) =>
    selector({ schedules: state.schedules, loading: false }),
}));
vi.mock('@/lib/repositories/taskItems', () => ({
  firestoreTaskItemsPort: {},
  subscribeTaskItemChildren: (_t: string, _i: string, onNext: (c: TaskItem[]) => void) => {
    onNext([]);
    return () => {};
  },
  subscribeTaskItemEvents: (_t: string, _i: string, onNext: (e: TaskItemEvent[]) => void) => {
    onNext(state.events);
    return () => {};
  },
}));
vi.mock('@/lib/repositories/playbooks', () => ({
  subscribePlaybooks: (_t: string, onNext: (p: Playbook[]) => void) => {
    onNext(state.playbooks);
    return () => {};
  },
}));
vi.mock('@/lib/taskItems/operations', async (importOriginal) => ({
  ...(await importOriginal<typeof Operations>()),
  generateTaskItemsFromPlaybook: state.generate,
}));
vi.mock('@/lib/googleCalendar/api', () => ({ createCalendarApi: vi.fn() }));
vi.mock('@/lib/googleCalendar/auth', () => ({ requestCalendarAccessToken: vi.fn() }));
vi.mock('@/lib/googleCalendar/run', () => ({ runExport: state.runExport }));
vi.mock('@/lib/repositories/googleCalendarExports', () => ({
  saveExportCalendarId: vi.fn(),
  saveExportedAt: vi.fn(),
}));
// 選択と日付の入力は、操作しやすい素の要素に置き換える（確かめるのはカテゴリのエラーの分岐）
vi.mock('@/components/ui/Dropdown', () => ({
  Dropdown: (p: {
    'aria-label'?: string;
    value?: string | null;
    options: Array<{ value: string; label: string }>;
    onChange?: (v: string) => void;
  }) => (
    <select
      aria-label={p['aria-label']}
      value={p.value ?? ''}
      onChange={(e) => p.onChange?.(e.target.value)}
    >
      <option value="" />
      {p.options
        .filter((o) => o.value !== '')
        .map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
    </select>
  ),
}));
vi.mock('@/components/ui/DateInput', () => ({
  DateInput: (p: { label: string; value: string; onChange: (v: string) => void }) => (
    <input aria-label={p.label} value={p.value} onChange={(e) => p.onChange(e.target.value)} />
  ),
}));

import { AddTaskItemModal } from '@/components/gantt/AddTaskItemModal';
import { TaskItemDrawer } from '@/components/gantt/TaskItemDrawer';
import { useGoogleCalendarExport } from '@/hooks/useGoogleCalendarExport';

const item: TaskItem = {
  id: 'i1',
  title: 'タスク',
  columnId: 'todo',
  categoryId: 'c1',
  description: null,
  assigneeId: 'me',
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
  createdBy: 'me',
  updatedBy: 'me',
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

const category: Category = {
  id: 'c1',
  name: '動画',
  color: '#000',
  order: 0,
  icon: null,
  createdAt: new Date(0),
};

const categoryChanged: TaskItemEvent = {
  id: 'e1',
  itemId: 'i1',
  rootId: 'i1',
  type: 'item.category_changed',
  before: null,
  after: 'c1',
  actorId: 'me',
  source: 'web',
  seq: 0,
  createdAt: new Date(0),
};

const playbook: Playbook = {
  id: 'p1',
  name: '進め方A',
  version: 1,
  origin: 'manual',
  steps: [{ key: 's1', title: '工程', defaultAssigneeId: null, leadDays: 0 }],
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

describe('カテゴリの購読の失敗', () => {
  let container: HTMLDivElement;
  let root: Root;

  // ドロワー・モーダルは body 直下へ描画される
  const q = <T extends Element>(selector: string) => document.body.querySelector<T>(selector);
  const alerts = () =>
    [...document.body.querySelectorAll('[role="alert"]')].map((a) => a.textContent);
  /** 「カテゴリ」欄（ラベルと中身）の文字 */
  const categoryField = () =>
    defined([...document.body.querySelectorAll('span')].find((s) => s.textContent === 'カテゴリ'))
      .parentElement?.textContent;

  async function input(el: HTMLInputElement | HTMLSelectElement, value: string) {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
    const setValue = defined(
      defined(Object.getOwnPropertyDescriptor(proto.prototype, 'value')).set
    );
    await act(async () => {
      setValue.call(el, value);
      el.dispatchEvent(
        new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })
      );
    });
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    state.members = [{ userId: 'me', displayName: '自分', role: 'member' }];
    state.categories = [category];
    state.categoriesError = false;
    state.events = [categoryChanged];
    state.playbooks = [playbook];
    state.generate.mockReset();
    state.runExport.mockReset();
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  /** 購読が失敗した状態（一覧は空になる） */
  function fail() {
    state.categories = [];
    state.categoriesError = true;
  }

  describe('タスク詳細', () => {
    const render = () =>
      act(async () =>
        root.render(
          <TaskItemDrawer itemId="i1" items={[item]} onClose={vi.fn()} onOpenItem={vi.fn()} />
        )
      );
    const eventText = () => q('[data-testid="task-item-events"]')?.textContent;

    it('購読が成功していれば、カテゴリの選択と、変更の記録のカテゴリ名を出す', async () => {
      await render();
      expect(q<HTMLSelectElement>('select[aria-label="カテゴリ"]')?.value).toBe('c1');
      expect(eventText()).toContain('カテゴリを「動画」に変更');
      expect(alerts()).toEqual([]);
    });

    it('メンバー: カテゴリの選択を出さず、エラーを出す', async () => {
      fail();
      await render();
      expect(q('[data-testid="task-item-detail"]')).not.toBeNull();
      expect(q('select[aria-label="カテゴリ"]')).toBeNull();
      expect(categoryField()).toBe(`カテゴリ${CATEGORY_LOAD_ERROR}`);
    });

    it('スタッフ: 「なし」で代えず、エラーを出す', async () => {
      state.members = [{ userId: 'me', displayName: '自分', role: 'staff' }];
      fail();
      await render();
      expect(q('[data-testid="task-item-readonly"]')).not.toBeNull();
      expect(categoryField()).toBe(`カテゴリ${CATEGORY_LOAD_ERROR}`);
    });

    it('変更の記録: 変更先のカテゴリを「なし」で代えない', async () => {
      fail();
      await render();
      expect(eventText()).toContain(`カテゴリを変更（${CATEGORY_LOAD_ERROR}）`);
      expect(eventText()).not.toContain('なし');
    });

    it('変更の記録: カテゴリを外した記録は、購読が失敗していても「なし」と出す', async () => {
      state.events = [{ ...categoryChanged, before: 'c1', after: null }];
      fail();
      await render();
      expect(eventText()).toContain('カテゴリを「なし」に変更');
    });
  });

  describe('進め方から生成', () => {
    const onClose = vi.fn();

    async function generate() {
      onClose.mockReset();
      await act(async () => root.render(<AddTaskItemModal onClose={onClose} />));
      const button = (name: string) =>
        defined([...document.body.querySelectorAll('button')].find((b) => b.textContent === name));
      await act(async () => button('進め方から生成').click());
      await input(defined(q<HTMLInputElement>('#task-item-new-title')), '動画A');
      await input(defined(q<HTMLInputElement>('input[aria-label="締切"]')), '2026-12-31');
      await input(defined(q<HTMLSelectElement>('select[aria-label="進め方"]')), 'p1');
      await act(async () => button('生成する').click());
    }

    it('購読が失敗していれば、生成せずエラーを出す', async () => {
      fail();
      await generate();
      expect(state.generate).not.toHaveBeenCalled();
      expect(alerts()).toEqual([CATEGORY_LOAD_ERROR]);
      expect(onClose).not.toHaveBeenCalled();
    });

    it('購読が成功していれば、カテゴリの ID を渡して生成し、閉じる', async () => {
      await generate();
      expect(state.generate).toHaveBeenCalledTimes(1);
      expect(defined(state.generate.mock.calls[0])[6]).toEqual(['c1']);
      expect(alerts()).toEqual([]);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('保存に失敗すれば、閉じずにエラーを出す', async () => {
      state.generate.mockRejectedValue(new Error('x'));
      await generate();
      expect(alerts()).toEqual(['保存に失敗しました。時間をおいてもう一度お試しください']);
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  describe('Google カレンダー書き出し', () => {
    let hook: ReturnType<typeof useGoogleCalendarExport>;
    function Probe() {
      hook = useGoogleCalendarExport();
      return null;
    }

    it('購読が失敗していれば、書き出せない', async () => {
      fail();
      await act(async () => root.render(<Probe />));
      expect(hook.ready).toBe(false);
      await act(async () => hook.run());
      expect(state.runExport).not.toHaveBeenCalled();
    });

    it('購読が成功していれば、カテゴリ名を渡して書き出す', async () => {
      state.runExport.mockResolvedValue({ kind: 'success' });
      await act(async () => root.render(<Probe />));
      expect(hook.ready).toBe(true);
      await act(async () => hook.run());
      expect(defined(state.runExport.mock.calls[0])[0].context.categoryNames).toEqual({
        c1: '動画',
      });
    });
  });
});
