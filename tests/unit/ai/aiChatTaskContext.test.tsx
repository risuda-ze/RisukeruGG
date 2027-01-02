import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskStatus } from '@/types/entities';
import type { TaskItem } from '@/types/taskItems';

/* /chat が API へ渡すコンテキストのタスクは、taskItems から作る */

const { mocks, select, noop } = vi.hoisted(() => ({
  mocks: {
    fetchTaskItemsInStatuses: vi.fn(),
    getItem: vi.fn(),
    getItems: vi.fn(),
    statuses: [] as TaskStatus[],
    statusesError: false,
    categoriesError: false,
    signedIn: true,
  },
  select: (state: unknown) => (selector: (s: unknown) => unknown) => selector(state),
  noop: () => () => {},
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
vi.mock('@/stores/auth', () => ({
  useAuthStore: select({
    currentUser: { uid: 'me' },
    get idToken() {
      return mocks.signedIn ? 'token' : null;
    },
    currentTeamId: 't1',
    members: [{ userId: 'me', displayName: '自分', role: 'member' }],
  }),
}));
vi.mock('@/stores/categories', () => ({
  CATEGORY_LOAD_ERROR: 'カテゴリを読み込めませんでした',
  useCategoryStore: select({
    categories: [],
    subscribe: noop,
    get error() {
      return mocks.categoriesError;
    },
  }),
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
vi.mock('@/lib/repositories/aiSettings', () => ({
  subscribeTeamAiSettings: noop,
  EMPTY_AI_SETTINGS: { teamInstructions: '', presets: [] },
}));
vi.mock('@/lib/repositories/schedules', () => ({
  createSchedule: vi.fn(),
  subscribeSchedules: (_teamId: string, cb: (items: unknown[], fromCache: boolean) => void) => {
    cb([], false);
    return () => {};
  },
}));
vi.mock('@/lib/repositories/collabs', () => ({
  createCollabSession: vi.fn(),
  subscribeCollabSessions: (
    _teamId: string,
    cb: (items: unknown[], fromCache: boolean) => void
  ) => {
    cb([], false);
    return () => {};
  },
}));
vi.mock('@/lib/repositories/taskItems', () => ({
  fetchTaskItemsInStatuses: mocks.fetchTaskItemsInStatuses,
  firestoreTaskItemsPort: { getItem: mocks.getItem, getItems: mocks.getItems },
}));

import { AIChatPage } from '@/components/ai/AIChatPage';
import { useAIChatStore } from '@/stores/aiChat';

const status = (id: string, role: 'done' | null, order: number): TaskStatus => ({
  id,
  name: id,
  order,
  color: '#000',
  role,
  icon: null,
  createdAt: new Date(0),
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
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...partial,
  };
}

const dueOn = (id: string, day: number, rest: Partial<TaskItem> = {}) =>
  item({
    id,
    // JST の日の境界（実行環境の時刻帯に依らない）
    startAt: new Date(Date.UTC(2026, 11, day, -9)),
    dueAt: new Date(Date.UTC(2026, 11, day + 1, -9)),
    allDay: true,
    ...rest,
  });

describe('AI 相談のコンテキストのタスク', () => {
  let container: HTMLDivElement;
  let root: Root;
  const fetchMock = vi.fn();

  async function submit(text: string) {
    const textarea = defined(container.querySelector('textarea'));
    const setValue = defined(
      defined(Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')).set
    );
    await act(async () => {
      setValue.call(textarea, text);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => defined(container.querySelector('form')).requestSubmit());
  }

  /** メッセージを送り、API へ渡した context を返す */
  async function send(text: string) {
    await submit(text);
    const body = JSON.parse(defined(fetchMock.mock.calls.at(-1))[1].body as string);
    return body.context;
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockResolvedValue(new Response('はい'));
    Element.prototype.scrollIntoView = vi.fn();
    mocks.statuses = [status('todo', null, 0), status('doing', null, 1), status('done', 'done', 2)];
    mocks.getItems.mockResolvedValue([]);
    mocks.statusesError = false;
    mocks.categoriesError = false;
    mocks.signedIn = true;
    mocks.fetchTaskItemsInStatuses.mockResolvedValue([]);
    useAIChatStore.getState().clearMessages();
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    mocks.fetchTaskItemsInStatuses.mockReset();
    mocks.getItem.mockReset();
    mocks.getItems.mockReset();
    fetchMock.mockReset();
  });

  const API_ERROR = 'エラーが発生しました。もう一度お試しください。';

  it('AI API の呼び出しに ID トークンを付ける', async () => {
    await act(async () => root.render(<AIChatPage />));
    await send('こんにちは');

    expect(defined(fetchMock.mock.calls.at(-1))[1].headers.Authorization).toBe('Bearer token');
    expect(container.textContent).not.toContain(API_ERROR);
  });

  it('API が 401 を返したら、エラーを出して入力できる状態に戻す', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 401 }));
    await act(async () => root.render(<AIChatPage />));
    await send('こんにちは');

    expect(container.textContent).toContain(API_ERROR);
    expect(defined(container.querySelector('textarea')).disabled).toBe(false);
  });

  it('ID トークンが無いときは API を呼ばず、エラーを出して入力できる状態に戻す', async () => {
    mocks.signedIn = false;
    await act(async () => root.render(<AIChatPage />));
    await submit('こんにちは');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain(API_ERROR);
    expect(defined(container.querySelector('textarea')).disabled).toBe(false);
  });

  it('AC-36: 完了でない状態のタスクを読み、締切の早い順に 30 件を渡す。子には最上位タスクのタイトル', async () => {
    const open = Array.from({ length: 35 }, (_, i) =>
      dueOn(`o${String(i + 1).padStart(2, '0')}`, i + 1)
    );
    open[0] = dueOn('o01', 1, { parentId: 'root', ancestorIds: ['root'] });
    mocks.fetchTaskItemsInStatuses.mockResolvedValue([...open].reverse());
    mocks.getItems.mockResolvedValue([item({ id: 'root', title: '動画A' })]);

    await act(async () => root.render(<AIChatPage />));
    const context = await send('今のタスクを教えて');

    expect(mocks.fetchTaskItemsInStatuses).toHaveBeenCalledWith('t1', ['todo', 'doing']);
    expect(context.tasks).toHaveLength(30);
    expect(context.tasks.map((t: { id: string }) => t.id)).toEqual(
      open.slice(0, 30).map((i) => i.id)
    );
    expect(context.tasks[0]).toMatchObject({ parentTitle: '動画A', dueDate: '2026/12/01' });
    expect(context.columns).toEqual([{ name: 'todo' }, { name: 'doing' }, { name: 'done' }]);
  });

  it('AC-42: ピン留めしたタスクは ID で読み、完了していても「対象タスク」に入れる', async () => {
    mocks.fetchTaskItemsInStatuses.mockResolvedValue([]);
    mocks.getItem.mockResolvedValue(item({ id: 'pin', title: '完了済み', columnId: 'done' }));
    useAIChatStore.getState().setPinnedTaskId('pin');

    await act(async () => root.render(<AIChatPage />));
    const context = await send('このタスクの詳細を書いて');

    expect(mocks.getItem).toHaveBeenCalledWith('t1', 'pin');
    expect(context.pinnedTask).toMatchObject({ id: 'pin', title: '完了済み', columnName: 'done' });
    expect(context.tasks).toEqual([]);
  });

  it('タスクを読み終えるまでは送らない（タスクの無いコンテキストで答えさせない）', async () => {
    mocks.fetchTaskItemsInStatuses.mockReturnValue(new Promise(() => {}));
    await act(async () => root.render(<AIChatPage />));
    const textarea = defined(container.querySelector('textarea'));
    const setValue = defined(
      defined(Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')).set
    );
    await act(async () => {
      setValue.call(textarea, 'こんにちは');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(
      defined(container.querySelector<HTMLButtonElement>('button[type="submit"]')).disabled
    ).toBe(true);
    await act(async () => defined(container.querySelector('form')).requestSubmit());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(textarea.value).toBe('こんにちは');
  });

  it('タスクを読めないときは、エラーを表示する', async () => {
    mocks.fetchTaskItemsInStatuses.mockRejectedValue(new Error('denied'));
    await act(async () => root.render(<AIChatPage />));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'タスクを読み込めませんでした'
    );
  });

  it('状態の購読に失敗したら、タスクを読まずにエラーを表示し、送信はできる', async () => {
    mocks.statuses = [];
    mocks.statusesError = true;
    await act(async () => root.render(<AIChatPage />));

    expect(mocks.fetchTaskItemsInStatuses).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'タスクを読み込めませんでした'
    );
    const context = await send('こんにちは');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(context.tasks).toEqual([]);
  });

  it('カテゴリの購読に失敗したら、エラーを表示し、送信はできる', async () => {
    mocks.categoriesError = true;
    mocks.fetchTaskItemsInStatuses.mockResolvedValue([]);
    await act(async () => root.render(<AIChatPage />));

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'カテゴリを読み込めませんでした'
    );
    await send('こんにちは');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
