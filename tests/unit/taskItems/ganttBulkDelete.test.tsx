import { act } from 'react';
import { MotionGlobalConfig } from 'motion/react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskItemOperationError } from '@/lib/taskItems/operations';
import type { TaskItemsTransaction } from '@/lib/taskItems/operations/port';
import type { TaskItem } from '@/types/taskItems';
import { defined } from '../../helpers/defined';
import { MemoryTaskItemsPort } from './memoryPort';

/* ガントの編集モードとまとめての削除（gantt-bulk-delete）。/gantt のページを描き、保存先はメモリのポート */

// vi.mock のファクトリから使うので、まとめて巻き上げる
const { mocks, noop, EMPTY, STATUSES, MEMBERS } = vi.hoisted(() => ({
  mocks: {
    port: null as MemoryTaskItemsPort | null,
    /** ストアが返すタスク。リアルタイムの読み込みの代わりに、テストが port.items を写す */
    undated: [] as TaskItem[],
    /** users/{uid}.currentTeamId と、購読が届いた teams/{id} */
    currentTeamId: 't1',
    currentTeam: null as { id: string; name?: string } | null,
  },
  noop: () => () => {},
  EMPTY: [] as never[],
  STATUSES: [
    {
      id: 'col_todo',
      name: '未着手',
      order: 0,
      color: '#000000',
      role: null,
      icon: null,
      createdAt: new Date('2026-11-01T00:00:00Z'),
    },
  ],
  MEMBERS: [{ userId: 'me', displayName: '自分', avatarUrl: null, role: 'member' }],
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => ({ get: () => null }),
}));
vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) =>
    selector({
      currentUser: { uid: 'me' },
      currentTeamId: mocks.currentTeamId,
      currentTeam: mocks.currentTeam,
      members: MEMBERS,
    }),
}));
vi.mock('@/stores/taskItems', () => ({
  LOAD_ERROR: 'タスクを読み込めませんでした',
  useTaskItemsStore: (selector: (s: unknown) => unknown) =>
    selector({
      dated: EMPTY,
      undated: mocks.undated,
      loading: false,
      error: null,
      subscribe: noop,
    }),
}));
vi.mock('@/stores/taskStatuses', () => ({
  useTaskStatusesStore: (selector: (s: unknown) => unknown) =>
    selector({ statuses: STATUSES, error: false, subscribe: noop }),
}));
vi.mock('@/stores/categories', () => ({
  CATEGORY_LOAD_ERROR: 'カテゴリを読み込めませんでした',
  useCategoryStore: (selector: (s: unknown) => unknown) =>
    selector({ categories: EMPTY, error: false, subscribe: noop }),
}));
vi.mock('@/lib/repositories/taskItems', () => {
  const port = () => defined(mocks.port);
  return {
    firestoreTaskItemsPort: {
      newId: () => port().newId(),
      getItem: (teamId: string, id: string) => port().getItem(teamId, id),
      listDescendants: (teamId: string, id: string) => port().listDescendants(teamId, id),
      countDescendants: (teamId: string, id: string) => port().countDescendants(teamId, id),
      commit: (teamId: string, tx: TaskItemsTransaction) => port().commit(teamId, tx),
    },
  };
});
vi.mock('@/components/layout/TopBar', () => ({
  TopBar: ({ children }: { children?: React.ReactNode }) => <header>{children}</header>,
}));
vi.mock('@/components/gantt/GanttMobile', () => ({ GanttMobile: () => null }));
vi.mock('@/components/gantt/TaskItemDrawer', () => ({ TaskItemDrawer: () => null }));
vi.mock('@/components/gantt/AddTaskItemModal', () => ({ AddTaskItemModal: () => null }));

import GanttPage from '@/app/(protected)/gantt/page';

const SAVE_ERROR = '保存に失敗しました。時間をおいてもう一度お試しください';

describe('ガントの編集モードとまとめての削除', () => {
  let container: HTMLDivElement;
  let root: Root;
  let port: MemoryTaskItemsPort;
  /** 幅が md 未満か（matchMedia のスタブ） */
  let mobile: boolean;
  let mediaListeners: Set<(e: { matches: boolean }) => void>;

  const render = () => act(async () => root.render(<GanttPage />));
  /** リアルタイムの読み込みの代わりに、保存先の内容を画面へ写す */
  const sync = () => {
    mocks.undated = [...port.items.values()];
    return render();
  };
  const setMobile = (next: boolean) =>
    act(async () => {
      mobile = next;
      for (const listener of [...mediaListeners]) listener({ matches: next });
    });

  /** 別タブでのチーム切り替え。currentTeamId が先に変わり、teams の購読は後から届く */
  const setTeam = async (
    currentTeamId: string,
    currentTeam: { id: string; name?: string } | null = mocks.currentTeam
  ) => {
    mocks.currentTeamId = currentTeamId;
    mocks.currentTeam = currentTeam;
    await render();
  };

  const button = (name: string) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === name);
  const click = (name: string) => act(async () => defined(button(name)).click());
  const row = (id: string) =>
    container.querySelector<HTMLElement>(`[data-testid="gantt-row"][data-item-id="${id}"]`);
  const select = (...ids: string[]) =>
    act(async () => {
      for (const id of ids) defined(row(id)).click();
    });
  const checkedIds = () =>
    [...container.querySelectorAll<HTMLElement>('[data-testid="gantt-row"]')]
      .filter((r) => r.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked)
      .map((r) => r.dataset.itemId);
  const dialog = () => document.querySelector('[data-testid="gantt-bulk-delete-confirm"]');
  const alertText = () => container.querySelector('[role="alert"]')?.textContent ?? null;
  const pressEscape = () =>
    act(async () => {
      defined(dialog()).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
    });
  /** 非同期の処理（件数の読み込み・削除）が画面に出るまで待つ。確かめるたびに、溜まった更新を描く */
  const until = (check: () => void) =>
    vi.waitFor(async () => {
      await act(async () => {});
      check();
    });
  const removedEvents = () => port.commits.map((c) => c.events.map((e) => [e.itemId, e.type]));

  /** deletes に id を含む commit だけ、outcome が決まるまで止める（outcome が reject なら失敗） */
  function interceptCommit(id: string, outcome: () => Promise<void>) {
    const commit = port.commit.bind(port);
    port.commit = async (teamId, tx) => {
      if (tx.deletes.includes(id)) await outcome();
      await commit(teamId, tx);
    };
    return () => {
      port.commit = commit;
    };
  }
  /** テストが解くまで終わらない Promise */
  function deferred<T = void>() {
    let resolve: (value: T) => void = () => {};
    let reject: (reason: unknown) => void = () => {};
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  /** タスクを置いて /gantt を開き、編集モードにする */
  async function openEditing(...items: Array<Partial<TaskItem> & { id: string }>) {
    for (const i of items) port.put(i);
    await sync();
    await click('編集');
  }
  const child = (id: string, parentId: string) => ({ id, parentId, ancestorIds: [parentId] });

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    // 閉じたダイアログが退場アニメーションの間 DOM に残らないようにする
    MotionGlobalConfig.skipAnimations = true;
    mobile = false;
    mediaListeners = new Set();
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return mobile;
      },
      addEventListener: (_type: string, listener: (e: { matches: boolean }) => void) =>
        mediaListeners.add(listener),
      removeEventListener: (_type: string, listener: (e: { matches: boolean }) => void) =>
        mediaListeners.delete(listener),
    }));
    port = new MemoryTaskItemsPort();
    mocks.port = port;
    mocks.undated = [];
    mocks.currentTeamId = 't1';
    mocks.currentTeam = { id: 't1' };
    MEMBERS[0].role = 'member';
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    MotionGlobalConfig.skipAnimations = false;
  });

  it('AC-7: 単発 2 件を削除すると、タスクごとに 1 回の commit で item.removed を 1 件ずつ追記し、編集モードを続ける', async () => {
    await openEditing({ id: 'A' }, { id: 'B' }, { id: 'C' });
    await select('A', 'B');
    expect(container.textContent).toContain('2 件選択中');
    await click('削除');
    await until(() => expect(defined(button('削除する')).disabled).toBe(false));
    expect(dialog()?.textContent).toBe('選択した 2 件のタスクを削除しますか？');

    await click('削除する');
    await until(() => expect(dialog()).toBeNull());
    expect([...port.items.keys()]).toEqual(['C']);
    expect(port.commits).toHaveLength(2);
    expect(port.commits.map((c) => c.events)).toMatchObject([
      [{ itemId: 'A', type: 'item.removed', seq: 0, actorId: 'me', source: 'web' }],
      [{ itemId: 'B', type: 'item.removed', seq: 0, actorId: 'me', source: 'web' }],
    ]);
    expect(port.commits.map((c) => c.events).every((events) => events.length === 1)).toBe(true);
    expect(port.commits[0].events[0].opId).not.toBe(port.commits[1].events[0].opId);

    await sync();
    expect(row('A')).toBeNull();
    expect(container.textContent).toContain('0 件選択中');
    expect(button('編集を終了')).toBeDefined();
    expect(alertText()).toBeNull();
  });

  it('AC-8: 「キャンセル」では何も削除せず、チェックは入ったまま', async () => {
    await openEditing({ id: 'A' }, { id: 'B' });
    await select('A', 'B');
    await click('削除');
    await until(() => expect(defined(button('削除する')).disabled).toBe(false));
    await click('キャンセル');

    expect(dialog()).toBeNull();
    expect([...port.items.keys()]).toEqual(['A', 'B']);
    expect(port.commits).toHaveLength(0);
    expect(checkedIds()).toEqual(['A', 'B']);
  });

  it('AC-9: 親だけを選ぶと、選択していない配下の件数を出し、親の記録 1 件で配下ごと消す', async () => {
    await openEditing({ id: 'P' }, child('C1', 'P'), child('C2', 'P'));
    await select('P');
    await click('削除');
    await until(() => expect(defined(button('削除する')).disabled).toBe(false));
    expect([...defined(dialog()).querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      '選択した 1 件のタスクを削除しますか？',
      '選択していない配下のタスク 2 件も削除されます。',
    ]);

    await click('削除する');
    await until(() => expect(dialog()).toBeNull());
    expect(port.items.size).toBe(0);
    expect(port.commits).toHaveLength(1);
    expect(port.commits[0].events).toMatchObject([
      { itemId: 'P', type: 'item.removed', after: { descendantCount: 2 } },
    ]);
    expect(port.commits[0].events).toHaveLength(1);
  });

  it('AC-10: 親と子を選ぶと、対象は親だけで、子の記録は追記しない', async () => {
    await openEditing({ id: 'P' }, child('C1', 'P'), child('C2', 'P'));
    await select('P', 'C1');
    await click('削除');
    await until(() => expect(defined(button('削除する')).disabled).toBe(false));
    expect([...defined(dialog()).querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      '選択した 2 件のタスクを削除しますか？',
      '選択していない配下のタスク 1 件も削除されます。',
    ]);

    await click('削除する');
    await until(() => expect(dialog()).toBeNull());
    expect(port.items.size).toBe(0);
    expect(removedEvents()).toEqual([[['P', 'item.removed']]]);
  });

  for (const [label, failure, reason] of [
    ['操作層以外のエラー', new Error('unavailable'), SAVE_ERROR],
    [
      '操作層のエラー',
      new TaskItemOperationError(
        'permission-denied',
        'タスクの作成・編集・削除はメンバーのみ行えます'
      ),
      'タスクの作成・編集・削除はメンバーのみ行えます',
    ],
  ] as const) {
    it(`AC-16・AC-17・AC-27: 途中の失敗（${label}）で止めて理由を出し、もう一度の「削除」で残りを消す`, async () => {
      await openEditing({ id: 'A' }, { id: 'B' }, { id: 'C' });
      await select('A', 'B', 'C');
      const restore = interceptCommit('B', () => Promise.reject(failure));
      await click('削除');
      await until(() => expect(defined(button('削除する')).disabled).toBe(false));
      await click('削除する');
      await until(() => expect(dialog()).toBeNull());

      // AC-16: A だけ消え、B・C は行もチェックも残る
      expect([...port.items.keys()]).toEqual(['B', 'C']);
      expect(removedEvents()).toEqual([[['A', 'item.removed']]]);
      await sync();
      expect(row('A')).toBeNull();
      expect(checkedIds()).toEqual(['B', 'C']);
      expect(container.textContent).toContain('2 件選択中');
      const message = `削除できなかったタスクがあります: ${reason}`;
      expect(alertText()).toBe(message);

      // AC-27: md 未満の間はエラーを出さず、md 以上に戻すと同じ文言が出る
      await setMobile(true);
      expect(alertText()).toBeNull();
      await setMobile(false);
      expect(alertText()).toBe(message);

      // AC-17: 「削除」を押した時点でエラーが消え、残りを削除できる
      restore();
      await click('削除');
      expect(alertText()).toBeNull();
      await until(() => expect(defined(button('削除する')).disabled).toBe(false));
      expect(dialog()?.textContent).toBe('選択した 2 件のタスクを削除しますか？');
      await click('削除する');
      await until(() => expect(dialog()).toBeNull());
      expect(port.items.size).toBe(0);
      expect(alertText()).toBeNull();
    });
  }

  it('AC-18: 配下の件数を読めなければ、ダイアログを閉じてエラーを出し、何も削除しない', async () => {
    await openEditing({ id: 'A' }, { id: 'B' });
    await select('A', 'B');
    port.countDescendants = () => Promise.reject(new Error('unavailable'));
    await click('削除');
    await until(() => expect(dialog()).toBeNull());

    expect(alertText()).toBe('配下のタスクの件数を取得できませんでした');
    expect([...port.items.keys()]).toEqual(['A', 'B']);
    expect(port.commits).toHaveLength(0);
    expect(checkedIds()).toEqual(['A', 'B']);
  });

  it('AC-25: 確認ダイアログを出したまま md 未満にすると、何も削除せずに閉じ、戻しても出し直さない', async () => {
    await openEditing({ id: 'A' }, { id: 'B' });
    await select('A', 'B');
    await click('削除');
    await until(() => expect(defined(button('削除する')).disabled).toBe(false));

    await setMobile(true);
    expect(dialog()).toBeNull();
    expect(button('編集を終了')).toBeUndefined();
    expect(container.textContent).not.toContain('件選択中');
    expect([...port.items.keys()]).toEqual(['A', 'B']);
    expect(port.commits).toHaveLength(0);

    await setMobile(false);
    expect(dialog()).toBeNull();
    expect(checkedIds()).toEqual(['A', 'B']);
    expect(container.textContent).toContain('2 件選択中');
  });

  it('AC-26: 削除の実行中に md 未満にしても、最後まで実行してから閉じる', async () => {
    await openEditing({ id: 'A' }, { id: 'B' });
    await select('A', 'B');
    const held = deferred();
    interceptCommit('A', () => held.promise);
    await click('削除');
    await until(() => expect(defined(button('削除する')).disabled).toBe(false));
    await click('削除する');

    await setMobile(true);
    expect(dialog()).not.toBeNull();
    expect(port.items.size).toBe(2);
    await act(async () => held.resolve());
    await until(() => expect(dialog()).toBeNull());
    expect(port.items.size).toBe(0);
    expect(removedEvents()).toEqual([[['A', 'item.removed']], [['B', 'item.removed']]]);

    await setMobile(false);
    await sync();
    expect(dialog()).toBeNull();
    expect(container.textContent).toContain('0 件選択中');
    expect(alertText()).toBeNull();
  });

  for (const [label, settle] of [
    ['成功', (d: ReturnType<typeof deferred<number>>) => d.resolve(0)],
    ['失敗', (d: ReturnType<typeof deferred<number>>) => d.reject(new Error('unavailable'))],
  ] as const) {
    it(`AC-28: 配下の件数を読み終える前に「キャンセル」すると、後から届いた結果（${label}）を使わない`, async () => {
      await openEditing({ id: 'A' }, { id: 'B' });
      await select('A', 'B');
      const held = deferred<number>();
      port.countDescendants = () => held.promise;
      await click('削除');
      expect(defined(button('削除する')).disabled).toBe(true);
      await click('キャンセル');
      expect(dialog()).toBeNull();

      await act(async () => settle(held));
      expect(dialog()).toBeNull();
      expect(alertText()).toBeNull();
      expect(port.commits).toHaveLength(0);
      expect(checkedIds()).toEqual(['A', 'B']);
    });
  }

  it('AC-29: 削除の実行中は Esc で閉じず、「キャンセル」「削除」「編集を終了」も押せない。最後まで実行してから閉じる', async () => {
    await openEditing({ id: 'A' }, { id: 'B' });
    await select('A', 'B');
    const held = deferred();
    interceptCommit('A', () => held.promise);
    await click('削除');
    await until(() => expect(defined(button('削除する')).disabled).toBe(false));
    await click('削除する');

    await pressEscape();
    expect(dialog()).not.toBeNull();
    for (const name of ['キャンセル', '削除する', '削除', '編集を終了']) {
      expect(defined(button(name)).disabled).toBe(true);
    }
    await act(async () => held.resolve());
    await until(() => expect(dialog()).toBeNull());
    expect(port.items.size).toBe(0);
    expect(port.commits).toHaveLength(2);
  });

  it('AC-30: 実行中でなければ、Esc は「キャンセル」と同じ（何も削除せず、チェックは入ったまま）', async () => {
    await openEditing({ id: 'A' }, { id: 'B' });
    await select('A', 'B');
    await click('削除');
    await until(() => expect(defined(button('削除する')).disabled).toBe(false));
    await pressEscape();

    expect(dialog()).toBeNull();
    expect(port.commits).toHaveLength(0);
    expect(checkedIds()).toEqual(['A', 'B']);
  });

  for (const [label, loaded] of [
    ['読み込み後', true],
    ['配下の件数の読み込み中', false],
  ] as const) {
    it(`#799: 確認ダイアログ（${label}）の間にチームが変わると、閉じて何も削除せず、戻しても選択は復活しない`, async () => {
      await openEditing({ id: 'A' }, { id: 'B' });
      await select('A', 'B');
      const held = deferred<number>();
      if (!loaded) port.countDescendants = () => held.promise;
      await click('削除');
      if (loaded) await until(() => expect(defined(button('削除する')).disabled).toBe(false));

      await setTeam('t2');
      expect(dialog()).toBeNull();
      await act(async () => held.resolve(0));
      await setTeam('t2', { id: 't2' });
      expect(dialog()).toBeNull();
      expect(button('編集')).toBeDefined();
      expect(container.textContent).not.toContain('件選択中');

      await setTeam('t1', { id: 't1' });
      expect(dialog()).toBeNull();
      await click('編集');
      expect(checkedIds()).toEqual([]);
      expect(port.commits).toHaveLength(0);
    });
  }

  it('#799: currentTeamId が変わってから teams の購読が届くまでに入れた選択と確認も、届いたら破棄する', async () => {
    await openEditing({ id: 'A' });
    await setTeam('t2');
    await click('編集');
    await select('A');
    await click('削除');
    await until(() => expect(defined(button('削除する')).disabled).toBe(false));

    await setTeam('t2', { id: 't2' });
    expect(dialog()).toBeNull();
    expect(button('編集')).toBeDefined();
    expect(port.commits).toHaveLength(0);
  });

  it('#799: チームが変わると、エラーの表示も破棄する', async () => {
    await openEditing({ id: 'A' });
    await select('A');
    port.countDescendants = () => Promise.reject(new Error('unavailable'));
    await click('削除');
    await until(() => expect(alertText()).not.toBeNull());

    await setTeam('t2', { id: 't2' });
    await setTeam('t1', { id: 't1' });
    expect(alertText()).toBeNull();
    await click('編集');
    expect(alertText()).toBeNull();
  });

  /** 2 件の削除を A の commit で止める。teams は commit を呼んだチーム */
  async function deleteHeld() {
    await openEditing({ id: 'A' }, { id: 'B' });
    await select('A', 'B');
    const held = deferred();
    const teams: string[] = [];
    const commit = port.commit.bind(port);
    port.commit = async (teamId, tx) => {
      teams.push(teamId);
      if (tx.deletes.includes('A')) await held.promise;
      await commit(teamId, tx);
    };
    await click('削除');
    await until(() => expect(defined(button('削除する')).disabled).toBe(false));
    await click('削除する');
    return { held, teams };
  }
  const FAILED = `削除できなかったタスクがあります: ${SAVE_ERROR}`;

  it('#799: 削除の実行中にチームが変わると、元のチームに対して最後まで実行してから閉じる', async () => {
    const { held, teams } = await deleteHeld();

    await setTeam('t2', { id: 't2' });
    expect(dialog()).not.toBeNull();
    await act(async () => held.resolve());
    await until(() => expect(dialog()).toBeNull());
    expect(teams).toEqual(['t1', 't1']);
    expect(alertText()).toBeNull();
    expect(button('編集')).toBeDefined();
    expect(container.textContent).not.toContain('件選択中');
  });

  for (const [label, role, arrived] of [
    ['teams の購読が届いた後', 'member', true],
    ['teams の購読が届く前', 'member', false],
    ['変わった後のチームではスタッフ', 'staff', true],
  ] as const) {
    it(`#799: チームが変わった後に削除が失敗すると、通常の表示にエラーを出す（${label}）`, async () => {
      const { held, teams } = await deleteHeld();

      MEMBERS[0].role = role;
      await setTeam('t2', arrived ? { id: 't2' } : undefined);
      await act(async () => held.reject(new Error('unavailable')));
      await until(() => expect(dialog()).toBeNull());
      await setTeam('t2', { id: 't2' });
      expect(teams).toEqual(['t1']);
      expect(alertText()).toBe(FAILED);
      expect(button('編集を終了')).toBeUndefined();
      expect(container.textContent).not.toContain('件選択中');
    });
  }

  it('#799: チームが変わった後の削除の失敗も、md 未満の間は出さず、md 以上に戻ると出す', async () => {
    const { held } = await deleteHeld();

    await setTeam('t2', { id: 't2' });
    await setMobile(true);
    await act(async () => held.reject(new Error('unavailable')));
    await until(() => expect(dialog()).toBeNull());
    expect(alertText()).toBeNull();

    await setMobile(false);
    expect(alertText()).toBe(FAILED);
  });

  it('#799: 削除の実行中にどのチームにも属さなくなっても、失敗のエラーを出す', async () => {
    const { held } = await deleteHeld();

    await setTeam('', null);
    await act(async () => held.reject(new Error('unavailable')));
    await until(() => expect(alertText()).toBe(FAILED));
  });

  it('#799: チームが変わらない更新（名前の変更など）では、確認と選択を破棄しない', async () => {
    await openEditing({ id: 'A' }, { id: 'B' });
    await select('A', 'B');
    await click('削除');
    await until(() => expect(defined(button('削除する')).disabled).toBe(false));

    await setTeam('t1', { id: 't1', name: '新しい名前' });
    expect(dialog()).not.toBeNull();
    expect(checkedIds()).toEqual(['A', 'B']);
  });
});
