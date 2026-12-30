import { defined } from '../../helpers/defined';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AI_TASK_CONTEXT_LIMIT,
  buildAiTaskContext,
  registerTaskProposal,
  registerTaskUpdateProposal,
  type AiTaskLookups,
} from '@/lib/ai/taskItemProposals';
import { canRegisterProposals } from '@/lib/ai/proposalPermission';
import type { TaskItemContext } from '@/lib/taskItems/operations';
import type { TaskStatus } from '@/types/entities';
import { MemoryTaskItemsPort } from '../taskItems/memoryPort';

/* AI 相談（Web）のコンテキストと、提案 task / task_update のタスクへの登録 */

/** 2026 年 month 月 day 日の JST の日時（実行環境の時刻帯に依らない） */
const d = (month: number, day: number, h = 0) => new Date(Date.UTC(2026, month - 1, day, h - 9));

const status = (
  id: string,
  name: string,
  order: number,
  role: 'done' | null = null
): TaskStatus => ({
  id,
  name,
  order,
  color: '#000',
  role,
  icon: null,
  createdAt: new Date(0),
});
const statuses = [
  status('col_todo', '未着手', 0),
  status('col_doing', '作業中', 1),
  status('col_done', '完了', 2, 'done'),
];
const lookups: AiTaskLookups = {
  statuses,
  members: [
    { userId: 'u_me', displayName: '自分' },
    { userId: 'u_tanaka', displayName: '田中' },
  ],
  categories: [{ id: 'cat_edit', name: '編集' }],
};
const ctx: TaskItemContext = { teamId: 't1', actorId: 'u_me', role: 'member', source: 'ai' };

let port: MemoryTaskItemsPort;
beforeEach(() => {
  port = new MemoryTaskItemsPort();
});

describe('コンテキスト', () => {
  it('AC-36: 未完了のタスクを締切の早い順に 30 件。完了は入らず、子には最上位タスクのタイトルが入る', () => {
    const items = [];
    // 未完了 35 件（締切 1/1〜1/35 を逆順に置く）
    for (let i = 35; i >= 1; i--) {
      items.push(port.put({ id: `open_${i}`, startAt: d(1, i), dueAt: d(1, i + 1), allDay: true }));
    }
    // 完了 3 件（締切は最も早い）
    for (let i = 1; i <= 3; i++) {
      items.push(
        port.put({
          id: `done_${i}`,
          columnId: 'col_done',
          startAt: d(0, i),
          dueAt: d(0, i + 1),
          allDay: true,
        })
      );
    }
    const child = defined(items.find((i) => i.id === 'open_1'));
    child.parentId = 'root';
    child.ancestorIds = ['root'];

    const tasks = buildAiTaskContext(items, lookups, new Map([['root', '動画A']]));

    expect(tasks).toHaveLength(AI_TASK_CONTEXT_LIMIT);
    expect(tasks.map((t) => t.id)).toEqual(Array.from({ length: 30 }, (_, i) => `open_${i + 1}`));
    expect(tasks[0]).toMatchObject({
      parentTitle: '動画A',
      columnName: '未着手',
      dueDate: '2026/01/01',
    });
    expect(tasks[1]?.parentTitle).toBeNull();
  });
});

describe('提案 task の登録', () => {
  it('AC-37: 担当・状態を名前で解決し、締切の日の終日の単発タスクを作る。記録は item.created（本人・ai）', async () => {
    const { id } = await registerTaskProposal(
      port,
      ctx,
      { title: 'サムネ作成', dueDate: '2026-12-20', assigneeName: '田中', columnName: '作業中' },
      lookups
    );
    expect(port.items.get(defined(id))).toMatchObject({
      title: 'サムネ作成',
      parentId: null,
      ancestorIds: [],
      assigneeId: 'u_tanaka',
      columnId: 'col_doing',
      startAt: d(12, 20),
      dueAt: d(12, 21),
      allDay: true,
      createdBy: 'u_me',
    });
    expect(port.events).toHaveLength(1);
    expect(port.events[0]).toMatchObject({ type: 'item.created', actorId: 'u_me', source: 'ai' });
  });

  it('AC-38: dueDate と columnName が無ければ、日時なし・先頭の状態で作る', async () => {
    const { id } = await registerTaskProposal(port, ctx, { title: 'タスク' }, lookups);
    expect(port.items.get(defined(id))).toMatchObject({
      columnId: 'col_todo',
      startAt: null,
      dueAt: null,
      assigneeId: null,
    });
  });

  it('AC-41: スタッフは task を含む提案を登録できない（画面の判定と操作層の両方）', async () => {
    expect(canRegisterProposals('staff', [{ type: 'task' }])).toBe(false);
    expect(canRegisterProposals('staff', [{ type: 'schedule' }])).toBe(true);
    await expect(
      registerTaskProposal(port, { ...ctx, role: 'staff' }, { title: 'x' }, lookups)
    ).rejects.toMatchObject({ code: 'permission-denied' });
    expect(port.commits).toHaveLength(0);
  });
});

describe('提案 task_update の登録', () => {
  it('AC-39: タイトル・締切の日・状態を 1 回で保存し、記録 3 件の opId が同じ', async () => {
    port.put({ id: 'a', title: '旧', startAt: d(12, 10), dueAt: d(12, 16), allDay: true });
    await registerTaskUpdateProposal(
      port,
      ctx,
      { taskId: 'a', changes: { title: '新', dueDate: '2026-12-08', columnName: '完了' } },
      lookups
    );
    expect(port.commits).toHaveLength(1);
    expect(port.items.get('a')).toMatchObject({
      title: '新',
      columnId: 'col_done',
      startAt: d(12, 8),
      dueAt: d(12, 9),
      allDay: true,
    });
    expect(port.events.map((e) => e.type).sort()).toEqual([
      'item.dates_changed',
      'item.status_changed',
      'item.title_changed',
    ]);
    expect(new Set(port.events.map((e) => e.opId)).size).toBe(1);
    expect(port.events.every((e) => e.source === 'ai' && e.actorId === 'u_me')).toBe(true);
  });

  it('締切の日だけを変えると、開始は変えない。日時がなかったタスクは、その日の終日になる', async () => {
    port.put({ id: 'a', startAt: d(12, 10), dueAt: d(12, 16), allDay: true });
    port.put({ id: 'b' });
    await registerTaskUpdateProposal(
      port,
      ctx,
      { taskId: 'a', changes: { dueDate: '2026-12-20' } },
      lookups
    );
    await registerTaskUpdateProposal(
      port,
      ctx,
      { taskId: 'b', changes: { dueDate: '2026-12-20' } },
      lookups
    );
    expect(port.items.get('a')).toMatchObject({ startAt: d(12, 10), dueAt: d(12, 21) });
    expect(port.items.get('b')).toMatchObject({
      startAt: d(12, 20),
      dueAt: d(12, 21),
      allDay: true,
    });
  });

  it('時刻ありのタスクは、締切の時刻を保って日を変える。開始が後になるなら開始もその日にする', async () => {
    port.put({
      id: 'a',
      startAt: d(12, 10, 9),
      dueAt: d(12, 12, 18),
      allDay: false,
    });
    await registerTaskUpdateProposal(
      port,
      ctx,
      { taskId: 'a', changes: { dueDate: '2026-12-08' } },
      lookups
    );
    expect(port.items.get('a')).toMatchObject({
      startAt: d(12, 8),
      dueAt: d(12, 8, 18),
      allDay: false,
    });
  });

  it('親からはみ出す締切は、確認なしで親を広げる', async () => {
    port.put({ id: 'p', startAt: d(12, 1), dueAt: d(12, 11), allDay: true });
    port.put({
      id: 'c',
      parentId: 'p',
      ancestorIds: ['p'],
      startAt: d(12, 5),
      dueAt: d(12, 6),
      allDay: true,
    });
    await registerTaskUpdateProposal(
      port,
      ctx,
      { taskId: 'c', changes: { dueDate: '2026-12-20' } },
      lookups
    );
    expect(port.items.get('p')).toMatchObject({ dueAt: d(12, 21) });
  });

  it('AC-40: dueDate null は日時を外す。日時を持つ子がいるタスクでは何も保存せず失敗する', async () => {
    port.put({ id: 'a', startAt: d(12, 10), dueAt: d(12, 11), allDay: true });
    await registerTaskUpdateProposal(
      port,
      ctx,
      { taskId: 'a', changes: { dueDate: null } },
      lookups
    );
    expect(port.items.get('a')).toMatchObject({ startAt: null, dueAt: null });

    port.put({ id: 'p', startAt: d(12, 1), dueAt: d(12, 11), allDay: true });
    port.put({
      id: 'c',
      parentId: 'p',
      ancestorIds: ['p'],
      startAt: d(12, 5),
      dueAt: d(12, 6),
      allDay: true,
    });
    const commits = port.commits.length;
    await expect(
      registerTaskUpdateProposal(port, ctx, { taskId: 'p', changes: { dueDate: null } }, lookups)
    ).rejects.toMatchObject({ code: 'invalid-dates' });
    expect(port.commits).toHaveLength(commits);
  });

  it('担当・状態・カテゴリは名前で解決し、見つからない項目は変えない。null は外す', async () => {
    port.put({ id: 'a', assigneeId: 'u_me', categoryId: 'cat_edit' });
    await registerTaskUpdateProposal(
      port,
      ctx,
      {
        taskId: 'a',
        changes: { assigneeName: '誰か', columnName: '存在しない', categoryName: null, title: 'T' },
      },
      lookups
    );
    expect(port.items.get('a')).toMatchObject({
      title: 'T',
      assigneeId: 'u_me',
      columnId: 'col_todo',
      categoryId: null,
    });
  });

  it('対象のタスクが無い、変えられる項目が無いときは失敗する', async () => {
    await expect(
      registerTaskUpdateProposal(port, ctx, { taskId: 'none', changes: { title: 'x' } }, lookups)
    ).rejects.toMatchObject({ code: 'not-found' });
    port.put({ id: 'a' });
    await expect(
      registerTaskUpdateProposal(
        port,
        ctx,
        { taskId: 'a', changes: { assigneeName: '誰か' } },
        lookups
      )
    ).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(port.commits).toHaveLength(0);
  });
});

describe('状態名の解決（完全一致を優先）', () => {
  // 「未完了」「完了」の順
  const doneLookups: AiTaskLookups = {
    ...lookups,
    statuses: [status('col_open', '未完了', 0), status('col_closed', '完了', 1, 'done')],
  };
  // 「確認待ち」「確認済み」の順で「確認」は無い
  const reviewLookups: AiTaskLookups = {
    ...lookups,
    statuses: [status('col_wait', '確認待ち', 0), status('col_checked', '確認済み', 1)],
  };

  it('AC-1: task は並びで先の部分一致より完全一致の状態で作る', async () => {
    const { id } = await registerTaskProposal(
      port,
      ctx,
      { title: 'x', columnName: '完了' },
      doneLookups
    );
    expect(port.items.get(defined(id))?.columnId).toBe('col_closed');
  });

  it('AC-2: task_update は並びで先の部分一致より完全一致の状態に変える', async () => {
    port.put({ id: 'a', columnId: 'col_open' });
    await registerTaskUpdateProposal(
      port,
      ctx,
      { taskId: 'a', changes: { columnName: '完了' } },
      doneLookups
    );
    expect(port.items.get('a')?.columnId).toBe('col_closed');
  });

  it('AC-3: 完全一致が無ければ task は部分一致のうち並びで先の状態で作る', async () => {
    const { id } = await registerTaskProposal(
      port,
      ctx,
      { title: 'x', columnName: '確認' },
      reviewLookups
    );
    expect(port.items.get(defined(id))?.columnId).toBe('col_wait');
  });

  it('AC-4: 完全一致が無ければ task_update は部分一致のうち並びで先の状態に変える', async () => {
    port.put({ id: 'a', columnId: 'col_checked' });
    await registerTaskUpdateProposal(
      port,
      ctx,
      { taskId: 'a', changes: { columnName: '確認' } },
      reviewLookups
    );
    expect(port.items.get('a')?.columnId).toBe('col_wait');
  });

  it('AC-5: task_update の columnName が空文字なら状態は変えず、ほかの変更は反映する', async () => {
    port.put({ id: 'a', columnId: 'col_closed' });
    await registerTaskUpdateProposal(
      port,
      ctx,
      { taskId: 'a', changes: { columnName: '', title: '新' } },
      doneLookups
    );
    expect(port.items.get('a')).toMatchObject({ columnId: 'col_closed', title: '新' });
  });

  it('AC-6: task の columnName が空文字・未指定なら先頭の状態で作る', async () => {
    const empty = await registerTaskProposal(
      port,
      ctx,
      { title: 'x', columnName: '' },
      doneLookups
    );
    const missing = await registerTaskProposal(port, ctx, { title: 'y' }, doneLookups);
    expect(port.items.get(defined(empty.id))?.columnId).toBe('col_open');
    expect(port.items.get(defined(missing.id))?.columnId).toBe('col_open');
  });

  it('AC-7: task_update の columnName がどの状態名とも一致せず含まれもしなければ状態は変えない', async () => {
    port.put({ id: 'a', columnId: 'col_closed' });
    await registerTaskUpdateProposal(
      port,
      ctx,
      { taskId: 'a', changes: { columnName: '保留', title: '新' } },
      doneLookups
    );
    expect(port.items.get('a')).toMatchObject({ columnId: 'col_closed', title: '新' });
  });
});
