import { defined } from '../../helpers/defined';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyTaskItemUpdate,
  changeTaskItemStatus,
  createTaskItem,
  deleteTaskItem,
  deleteTaskItems,
  generateTaskItemsFromPlaybook,
  MAX_DESCENDANTS,
  moveTaskItem,
  TaskItemOperationError,
  updateTaskItem,
  updateTaskItemDates,
  type TaskItemContext,
} from '@/lib/taskItems/operations';
import {
  createTaskItemInputSchema,
  generateTaskItemsInputSchema,
} from '@/lib/validations/taskItems';
import { stepDefSchema } from '@/lib/validations/playbooks';
import type { TaskStatus } from '@/types/entities';
import type { Playbook, StepDef } from '@/types/playbooks';
import { MemoryTaskItemsPort } from './memoryPort';

/** 2026 年 12 月 day 日の JST の日時（実行環境の時刻帯に依らない） */
const d = (day: number, h = 0) => new Date(Date.UTC(2026, 11, day, h - 9));
const ctx: TaskItemContext = { teamId: 't_1', actorId: 'u_me', role: 'member', source: 'web' };
const staff: TaskItemContext = { ...ctx, role: 'staff' };

const status = (id: string, order: number): TaskStatus => ({
  id,
  name: id,
  order,
  color: '#000',
  role: null,
  icon: null,
  createdAt: new Date(0),
});
const statuses = [status('col_done', 2), status('col_todo', 0), status('col_doing', 1)];

const create = (
  input: Parameters<typeof createTaskItemInputSchema.parse>[0],
  confirm?: () => Promise<boolean>
) => createTaskItem(port, ctx, createTaskItemInputSchema.parse(input), statuses, confirm);

let port: MemoryTaskItemsPort;
beforeEach(() => {
  port = new MemoryTaskItemsPort();
});

describe('権限', () => {
  it('AC-28: スタッフは作成・更新・付け替え・削除ができない（担当者でも）', async () => {
    port.put({ id: 'a', assigneeId: 'u_me' });
    const denied = { code: 'permission-denied' };
    await expect(
      createTaskItem(port, staff, createTaskItemInputSchema.parse({ title: 'x' }), statuses)
    ).rejects.toMatchObject(denied);
    await expect(updateTaskItem(port, staff, 'a', { title: 'y' })).rejects.toMatchObject(denied);
    await expect(moveTaskItem(port, staff, 'a', null)).rejects.toMatchObject(denied);
    await expect(deleteTaskItem(port, staff, 'a')).rejects.toMatchObject(denied);
    expect(port.commits).toHaveLength(0);
  });

  it('AC-30: メンバーは別のメンバーが作ったタスクを編集・付け替え・削除できる', async () => {
    port.put({ id: 'root' });
    port.put({ id: 'c', parentId: 'root', ancestorIds: ['root'], order: 1000 });
    port.put({ id: 'other' });
    await updateTaskItem(port, ctx, 'c', { title: '変更' });
    await moveTaskItem(port, ctx, 'c', 'other');
    await deleteTaskItem(port, ctx, 'other');
    expect(port.items.has('c')).toBe(false);
  });
});

describe('作成', () => {
  it('AC-1: タイトルだけで最上位のタスクができる。状態は先頭、作成者・最終更新者は操作者', async () => {
    const { id } = await create({ title: 'タスク' });
    expect(port.items.get(defined(id))).toMatchObject({
      parentId: null,
      ancestorIds: [],
      order: 0,
      columnId: 'col_todo',
      startAt: null,
      dueAt: null,
      allDay: false,
      createdBy: 'u_me',
      updatedBy: 'u_me',
    });
    expect(port.events).toEqual([
      expect.objectContaining({ itemId: id, rootId: id, type: 'item.created' }),
    ]);
  });

  it('AC-2 / order: 子は親の ancestorIds に親を足し、末尾（最初は 1000、以降は最大値 + 1000）に入る', async () => {
    port.put({ id: 'root' });
    port.put({ id: 'p', parentId: 'root', ancestorIds: ['root'], order: 1000 });
    const first = await create({ title: '子1', parentId: 'p' });
    expect(port.items.get(defined(first.id))).toMatchObject({
      parentId: 'p',
      ancestorIds: ['root', 'p'],
      order: 1000,
    });
    port.put({ id: 'x', parentId: 'p', ancestorIds: ['root', 'p'], order: 5000 });
    const next = await create({ title: '子2', parentId: 'p' });
    expect(defined(port.items.get(defined(next.id))).order).toBe(6000);
    expect(port.events.at(-1)).toMatchObject({ rootId: 'root' });
  });

  it('AC-17: 配下が 200 件ある最上位タスクには子を追加できない', async () => {
    port.put({ id: 'root' });
    for (let i = 0; i < MAX_DESCENDANTS; i++) {
      port.put({ id: `c${i}`, parentId: 'root', ancestorIds: ['root'], order: (i + 1) * 1000 });
    }
    await expect(create({ title: 'x', parentId: 'c3' })).rejects.toMatchObject({
      code: 'limit-exceeded',
    });
    expect(port.commits).toHaveLength(0);
  });

  it('AC-47: 親からはみ出す子の作成は確認し、OK で親を広げ、キャンセルで作らない', async () => {
    port.put({ id: 'p', startAt: d(10), dueAt: d(21), allDay: true });
    const cancel = vi.fn(async () => false);
    const r = await create(
      { title: '子', parentId: 'p', dates: { startAt: d(18), dueAt: d(22), allDay: true } },
      cancel
    );
    expect(r.committed).toBe(false);
    expect(cancel).toHaveBeenCalledWith({
      before: { startAt: d(10), dueAt: d(21), allDay: true },
      after: { startAt: d(10), dueAt: d(23), allDay: true },
    });
    expect(port.items.size).toBe(1);

    await create(
      { title: '子', parentId: 'p', dates: { startAt: d(18), dueAt: d(22), allDay: true } },
      async () => true
    );
    expect(defined(port.items.get('p')).dueAt).toEqual(d(23));
  });

  it('状態が 1 つもなければ作れない', async () => {
    await expect(
      createTaskItem(port, ctx, createTaskItemInputSchema.parse({ title: 'x' }), [])
    ).rejects.toMatchObject({
      code: 'invalid-argument',
    });
  });
});

describe('日時の変更', () => {
  beforeEach(() => {
    port.put({ id: 'p', startAt: d(10), dueAt: d(21), allDay: true });
    port.put({
      id: 'c',
      parentId: 'p',
      ancestorIds: ['p'],
      order: 1000,
      startAt: d(12),
      dueAt: d(19),
      allDay: true,
    });
  });
  const due = (day: number, startDay = 12) => ({
    startAt: d(startDay),
    dueAt: d(day),
    allDay: true,
  });

  it('AC-7: 子の締切を 12/22 にすると確認が出て、OK で子と親の締切が 12/22 になる。キャンセルで変わらない', async () => {
    expect((await updateTaskItemDates(port, ctx, 'c', due(22), async () => false)).committed).toBe(
      false
    );
    expect(defined(port.items.get('p')).dueAt).toEqual(d(21));
    expect(defined(port.items.get('c')).dueAt).toEqual(d(19));

    await updateTaskItemDates(port, ctx, 'c', due(22), async () => true);
    expect(defined(port.items.get('c')).dueAt).toEqual(d(23));
    expect(defined(port.items.get('p')).dueAt).toEqual(d(23));
  });

  it('AC-8: 親の範囲内なら確認せず、親は変わらない', async () => {
    const confirm = vi.fn(async () => true);
    await updateTaskItemDates(port, ctx, 'c', due(18), confirm);
    expect(confirm).not.toHaveBeenCalled();
    expect(defined(port.items.get('p')).dueAt).toEqual(d(21));
  });

  it('AC-9: 子より狭くできない', async () => {
    await expect(updateTaskItemDates(port, ctx, 'p', due(15, 10))).rejects.toMatchObject({
      code: 'invalid-dates',
    });
  });

  it('AC-10 / AC-19: 親を広げても子は動かず、その後に子を範囲内で編集しても親はそのまま', async () => {
    await updateTaskItemDates(port, ctx, 'p', due(25, 10));
    expect(defined(port.items.get('c')).dueAt).toEqual(d(19));
    await updateTaskItemDates(port, ctx, 'c', due(17));
    expect(defined(port.items.get('p')).dueAt).toEqual(d(26));
  });

  it('AC-11: 日時がない親の子に日時を入れると、親にも同じ範囲が入る（変更元は未設定）', async () => {
    port.put({ id: 'q' });
    port.put({ id: 'qc', parentId: 'q', ancestorIds: ['q'], order: 1000 });
    const confirm = vi.fn(async () => true);
    await updateTaskItemDates(
      port,
      ctx,
      'qc',
      { startAt: d(12), dueAt: d(14), allDay: true },
      confirm
    );
    expect(confirm).toHaveBeenCalledWith({
      before: null,
      after: { startAt: d(12), dueAt: d(15), allDay: true },
    });
    expect(port.items.get('q')).toMatchObject({ startAt: d(12), dueAt: d(15), allDay: true });
  });

  it('AC-12: 日時を持つ子がいる親の日時は空にできない', async () => {
    await expect(
      updateTaskItemDates(port, ctx, 'p', { startAt: null, dueAt: null, allDay: false })
    ).rejects.toMatchObject({ code: 'invalid-dates' });
  });

  it('AC-5: 開始が締切より後なら保存しない', async () => {
    await expect(updateTaskItemDates(port, ctx, 'c', due(10, 12))).rejects.toMatchObject({
      code: 'invalid-dates',
    });
  });

  it('AC-25: 祖先が広がったら、広がった祖先 1 件ごとに記録する。値が変わらなければ commit しない', async () => {
    await updateTaskItemDates(port, ctx, 'c', due(22), async () => true);
    expect(port.events.map((e) => [e.itemId, e.type])).toEqual([
      ['c', 'item.dates_changed'],
      ['p', 'item.dates_changed'],
    ]);
    const before = port.commits.length;
    expect((await updateTaskItemDates(port, ctx, 'c', due(22))).committed).toBe(false);
    expect(port.commits).toHaveLength(before);
  });
});

describe('編集', () => {
  it('AC-25: タイトル・担当者・カテゴリの変更をそれぞれ 1 件記録し、説明は記録しない', async () => {
    port.put({ id: 'a' });
    await updateTaskItem(port, ctx, 'a', {
      title: '新',
      assigneeId: 'u_x',
      categoryId: 'cat',
      description: 'メモ',
    });
    expect(port.items.get('a')).toMatchObject({
      title: '新',
      assigneeId: 'u_x',
      categoryId: 'cat',
      description: 'メモ',
    });
    expect(port.events.map((e) => e.type)).toEqual([
      'item.title_changed',
      'item.category_changed',
      'item.assignee_changed',
    ]);
    expect((await updateTaskItem(port, ctx, 'a', { title: '新' })).committed).toBe(false);
  });
});

describe('状態の変更', () => {
  it('AC-13: 親と子 3 件が同じ状態になり、日時は変わらず、記録は親の 1 件だけ', async () => {
    port.put({ id: 'p' });
    for (const id of ['c1', 'c2', 'c3']) {
      port.put({
        id,
        parentId: 'p',
        ancestorIds: ['p'],
        startAt: d(12),
        dueAt: d(13),
        allDay: true,
      });
    }
    await changeTaskItemStatus(port, ctx, 'p', 'col_done');
    expect([...port.items.values()].map((i) => i.columnId)).toEqual(Array(4).fill('col_done'));
    expect(defined(port.items.get('c1')).dueAt).toEqual(d(13));
    expect(port.events).toEqual([
      expect.objectContaining({
        itemId: 'p',
        type: 'item.status_changed',
        before: 'col_todo',
        after: { columnId: 'col_done', descendantCount: 3 },
      }),
    ]);
  });

  // 以下は変更仕様 briefs-to-task-items の「スタッフの権限」
  const denied = { code: 'permission-denied' };

  it('スタッフ AC-1: 担当スタッフは、子を持たないタスクの状態を変えられる', async () => {
    port.put({ id: 'a', assigneeId: 'u_me' });
    await expect(changeTaskItemStatus(port, staff, 'a', 'col_doing')).resolves.toEqual({
      committed: true,
    });
    expect(port.items.get('a')).toMatchObject({ columnId: 'col_doing', updatedBy: 'u_me' });
    expect(port.events).toEqual([
      expect.objectContaining({
        itemId: 'a',
        type: 'item.status_changed',
        actorId: 'u_me',
        source: 'web',
      }),
    ]);
  });

  it('スタッフ AC-2: 担当者でないスタッフは状態を変えられない（担当者なしを含む）', async () => {
    port.put({ id: 'other', assigneeId: 'u_other' });
    port.put({ id: 'none' });
    for (const id of ['other', 'none']) {
      await expect(changeTaskItemStatus(port, staff, id, 'col_doing')).rejects.toMatchObject(
        denied
      );
    }
    expect(port.commits).toHaveLength(0);
  });

  it('スタッフ AC-3: 担当スタッフでも、子を 1 件持つタスクの状態は変えられない', async () => {
    port.put({ id: 'p', assigneeId: 'u_me' });
    port.put({ id: 'c', parentId: 'p', ancestorIds: ['p'], order: 1000 });
    await expect(changeTaskItemStatus(port, staff, 'p', 'col_doing')).rejects.toMatchObject(denied);
    expect(port.commits).toHaveLength(0);
    expect(defined(port.items.get('p')).columnId).toBe('col_todo');
  });

  it('スタッフ AC-8: メンバーが担当者を変えた後、元の担当スタッフは状態を変えられない', async () => {
    port.put({ id: 'a', assigneeId: 'u_me' });
    await updateTaskItem(port, { ...ctx, actorId: 'u_member' }, 'a', { assigneeId: 'u_other' });
    await expect(changeTaskItemStatus(port, staff, 'a', 'col_doing')).rejects.toMatchObject(denied);
    expect(defined(port.items.get('a')).columnId).toBe('col_todo');
  });

  it('ロールが無い操作者は、担当者でも状態を変えられない', async () => {
    port.put({ id: 'a', assigneeId: 'u_me' });
    await expect(
      changeTaskItemStatus(port, { ...ctx, role: null }, 'a', 'col_doing')
    ).rejects.toMatchObject(denied);
  });

  it('操作者がいないスタッフの文脈は、担当者なしのタスクの状態を変えられない', async () => {
    port.put({ id: 'none' });
    await expect(
      changeTaskItemStatus(port, { ...staff, actorId: null }, 'none', 'col_doing')
    ).rejects.toMatchObject(denied);
    expect(port.commits).toHaveLength(0);
  });
});

describe('親の付け替え', () => {
  beforeEach(() => {
    port.put({ id: 'a' });
    port.put({ id: 'a1', parentId: 'a', ancestorIds: ['a'], order: 1000 });
    port.put({ id: 'a11', parentId: 'a1', ancestorIds: ['a', 'a1'], order: 1000 });
    port.put({ id: 'b', startAt: d(10), dueAt: d(21), allDay: true });
    port.put({ id: 'b1', parentId: 'b', ancestorIds: ['b'], order: 3000 });
  });

  it('AC-14: 対象と配下の ancestorIds を更新し、新しい親の末尾に入る', async () => {
    await moveTaskItem(port, ctx, 'a1', 'b1');
    expect(port.items.get('a1')).toMatchObject({
      parentId: 'b1',
      ancestorIds: ['b', 'b1'],
      order: 1000,
    });
    expect(port.items.get('a11')).toMatchObject({ parentId: 'a1', ancestorIds: ['b', 'b1', 'a1'] });
    expect(port.events).toEqual([
      expect.objectContaining({
        itemId: 'a1',
        rootId: 'b',
        type: 'item.parent_changed',
        after: { parentId: 'b1', descendantCount: 1 },
      }),
    ]);
  });

  it('AC-14: 自分と自分の配下は親に選べない', async () => {
    await expect(moveTaskItem(port, ctx, 'a1', 'a1')).rejects.toMatchObject({
      code: 'invalid-argument',
    });
    await expect(moveTaskItem(port, ctx, 'a', 'a11')).rejects.toMatchObject({
      code: 'invalid-argument',
    });
  });

  it('AC-15: 新しい親からはみ出すなら確認して広げ、元の親は変えない', async () => {
    port.put({
      id: 'm',
      parentId: 'a',
      ancestorIds: ['a'],
      startAt: d(18),
      dueAt: d(25),
      allDay: true,
    });
    const confirm = vi.fn(async () => true);
    await moveTaskItem(port, ctx, 'm', 'b', confirm);
    expect(confirm).toHaveBeenCalledOnce();
    expect(defined(port.items.get('b')).dueAt).toEqual(d(25));
    expect(defined(port.items.get('m')).order).toBe(4000);
    expect(defined(port.items.get('a')).dueAt).toBeNull();
  });

  it('AC-16: 親なしで最上位に戻る（order 0）', async () => {
    await moveTaskItem(port, ctx, 'a1', null);
    expect(port.items.get('a1')).toMatchObject({ parentId: null, ancestorIds: [], order: 0 });
    expect(defined(port.items.get('a11')).ancestorIds).toEqual(['a1']);
  });

  it('付け替え後の最上位の配下が 200 件を超えるなら保存しない', async () => {
    for (let i = 0; i < MAX_DESCENDANTS - 1; i++)
      port.put({ id: `x${i}`, parentId: 'b', ancestorIds: ['b'] });
    await expect(moveTaskItem(port, ctx, 'a1', 'b')).rejects.toMatchObject({
      code: 'limit-exceeded',
    });
  });
});

describe('削除', () => {
  it('AC-26: 子を 2 件持つタスクを配下ごと消し、item.removed を 1 件記録する。過去の記録は残る', async () => {
    port.put({ id: 'r' });
    port.put({ id: 'p', parentId: 'r', ancestorIds: ['r'] });
    port.put({ id: 'c1', parentId: 'p', ancestorIds: ['r', 'p'] });
    port.put({ id: 'c2', parentId: 'p', ancestorIds: ['r', 'p'] });
    await updateTaskItem(port, ctx, 'p', { title: '旧' });
    await deleteTaskItem(port, ctx, 'p');
    expect([...port.items.keys()]).toEqual(['r']);
    expect(port.events.map((e) => [e.itemId, e.type])).toEqual([
      ['p', 'item.title_changed'],
      ['p', 'item.removed'],
    ]);
    expect(port.events[1]).toMatchObject({ rootId: 'r', after: { descendantCount: 2 } });
  });

  it('存在しないタスクは not-found', async () => {
    await expect(deleteTaskItem(port, ctx, 'none')).rejects.toBeInstanceOf(TaskItemOperationError);
  });
});

describe('まとめて削除（gantt-bulk-delete）', () => {
  const removed = () => port.commits.map((c) => c.events.map((e) => [e.itemId, e.type]));

  it('AC-14: 途中の commit が失敗したら止める。前の分は取り消さず、残りは削除しない', async () => {
    port.put({ id: 'a' });
    port.put({ id: 'a1', parentId: 'a', ancestorIds: ['a'] });
    port.put({ id: 'b' });
    port.put({ id: 'b1', parentId: 'b', ancestorIds: ['b'] });
    port.put({ id: 'c' });
    const failure = new Error('unavailable');
    const commit = port.commit.bind(port);
    port.commit = (teamId, tx) =>
      tx.deletes.includes('b') ? Promise.reject(failure) : commit(teamId, tx);

    await expect(deleteTaskItems(port, ctx, ['a', 'b', 'c'])).rejects.toBe(failure);
    expect([...port.items.keys()]).toEqual(['b', 'b1', 'c']);
    expect(removed()).toEqual([[['a', 'item.removed']]]);
  });

  it('AC-15: すでに無い対象は削除済みとして次へ進み、何も書かない', async () => {
    port.put({ id: 'a' });
    await expect(deleteTaskItems(port, ctx, ['x', 'a'])).resolves.toBeUndefined();
    expect(port.items.size).toBe(0);
    expect(removed()).toEqual([[['a', 'item.removed']]]);
  });

  it('AC-20: スタッフは permission-denied で、どのタスクも消えず記録も追記されない', async () => {
    port.put({ id: 'a', assigneeId: 'u_me' });
    port.put({ id: 'b' });
    await expect(deleteTaskItems(port, staff, ['a', 'b'])).rejects.toMatchObject({
      code: 'permission-denied',
    });
    expect([...port.items.keys()]).toEqual(['a', 'b']);
    expect(port.commits).toHaveLength(0);
    expect(port.events).toHaveLength(0);
  });
});

describe('進め方から生成', () => {
  const step = (key: string, leadDays: number, extra: Partial<StepDef> = {}): StepDef => ({
    key,
    title: key,
    defaultAssigneeId: null,
    leadDays,
    ...extra,
  });
  const playbook = (steps: StepDef[]): Playbook => ({
    id: 'pb_1',
    name: '動画',
    version: 3,
    origin: 'manual',
    steps,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    createdBy: null,
    updatedBy: null,
  });
  const generate = (pb: Playbook) =>
    generateTaskItemsFromPlaybook(
      port,
      ctx,
      generateTaskItemsInputSchema.parse({ title: '第10回', dueDate: d(20), playbookId: pb.id }),
      pb,
      statuses,
      ['u_a', 'u_b'],
      ['cat_edit']
    );

  it('AC-18: leadDays 7 / 3 / 1、所要日数 2 / 1 / 未設定で、締切 12/20 から逆算する', async () => {
    const pb = playbook([
      step('s1', 7, { durationDays: 2, defaultAssigneeId: 'u_a', defaultCategoryId: 'cat_edit' }),
      step('s2', 3, { durationDays: 1 }),
      step('s3', 1),
    ]);
    const { parentId, childIds } = await generate(pb);
    const children = childIds.map((id) => defined(port.items.get(id)));
    expect(children.map((c) => [c.startAt, c.dueAt])).toEqual([
      [d(13), d(15)],
      [d(18), d(19)],
      [d(20), d(21)],
    ]);
    expect(children.map((c) => c.order)).toEqual([1000, 2000, 3000]);
    expect(children[0]).toMatchObject({
      assigneeId: 'u_a',
      categoryId: 'cat_edit',
      columnId: 'col_todo',
    });
    expect(children.every((c) => c.allDay && c.parentId === parentId)).toBe(true);
    expect(port.items.get(parentId)).toMatchObject({
      startAt: d(13),
      dueAt: d(21),
      allDay: true,
      playbookId: 'pb_1',
      playbookVersion: 3,
      columnId: 'col_todo',
    });
    expect(port.events).toEqual([
      expect.objectContaining({
        itemId: parentId,
        type: 'item.created',
        after: expect.objectContaining({ childCount: 3 }),
      }),
    ]);
  });

  it('AC-48: 既定カテゴリが削除済み・既定の担当が退出済みなら null にし、他は通常どおり作る', async () => {
    const { childIds } = await generate(
      playbook([
        step('s1', 1, { defaultAssigneeId: 'u_gone', defaultCategoryId: 'cat_gone' }),
        step('s2', 0, { defaultAssigneeId: 'u_b' }),
      ])
    );
    expect(port.items.get(childIds[0])).toMatchObject({ assigneeId: null, categoryId: null });
    expect(port.items.get(childIds[1])).toMatchObject({ assigneeId: 'u_b' });
  });

  it('AC-20: 締切なしは入力エラー、工程 0 件の進め方からは生成できない', async () => {
    expect(
      generateTaskItemsInputSchema.safeParse({ title: 'x', dueDate: null, playbookId: 'pb_1' })
        .success
    ).toBe(false);
    await expect(generate(playbook([]))).rejects.toMatchObject({ code: 'invalid-argument' });
  });

  it('AC-49: 所要日数は 1〜365', () => {
    const base = { key: 'k', title: 't' };
    expect(stepDefSchema.safeParse({ ...base, durationDays: 0 }).success).toBe(false);
    expect(stepDefSchema.safeParse({ ...base, durationDays: 366 }).success).toBe(false);
    expect(
      stepDefSchema.safeParse({ ...base, durationDays: 3, defaultCategoryId: 'c' }).success
    ).toBe(true);
  });
});

describe('入力の検証', () => {
  it('操作層でも Zod で検証し、タイトルが空や 101 文字なら invalid-argument', async () => {
    port.put({ id: 'a' });
    await expect(updateTaskItem(port, ctx, 'a', { title: ' ' })).rejects.toMatchObject({
      code: 'invalid-argument',
    });
    await expect(
      createTaskItem(
        port,
        ctx,
        { ...createTaskItemInputSchema.parse({ title: 'x' }), title: 'あ'.repeat(101) },
        statuses
      )
    ).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(port.commits).toHaveLength(0);
  });
});

describe('操作層の土台（opId・seq、作成時の状態、まとめて変える操作、操作の文脈）', () => {
  const allDay = (start: number, due: number) => ({
    startAt: d(start),
    dueAt: d(due),
    allDay: true,
  });
  /** 親（12/1〜12/10）と、その子 */
  const putParentAndChild = (childStart: number, childDue: number) => {
    port.put({ id: 'p', title: 'A', startAt: d(1), dueAt: d(11), allDay: true });
    port.put({
      id: 'c',
      parentId: 'p',
      ancestorIds: ['p'],
      startAt: d(childStart),
      dueAt: d(childDue + 1),
      allDay: true,
    });
  };

  it('AC-11: 子の日時の変更で親が広がると、子の記録が seq 0、親の記録が seq 1 で、opId が同じになる', async () => {
    putParentAndChild(1, 1);
    await updateTaskItemDates(port, ctx, 'c', allDay(5, 15));
    expect(port.events.map((e) => [e.itemId, e.type, e.seq])).toEqual([
      ['c', 'item.dates_changed', 0],
      ['p', 'item.dates_changed', 1],
    ]);
    expect(port.events[0].opId).toEqual(expect.any(String));
    expect(port.events[1].opId).toBe(port.events[0].opId);
  });

  it('AC-12: 単発タスクを 2 回作ると、どちらの item.created も seq 0 で、opId は異なる', async () => {
    await create({ title: '1' });
    await create({ title: '2' });
    expect(port.events.map((e) => [e.type, e.seq])).toEqual([
      ['item.created', 0],
      ['item.created', 0],
    ]);
    expect(port.events[0].opId).not.toBe(port.events[1].opId);
  });

  it('AC-13: 作成時の状態は、チームにある columnId ならその状態、無い ID・省略なら先頭の状態', async () => {
    const columnOf = async (columnId?: string) =>
      defined(port.items.get(defined((await create({ title: 'x', columnId })).id))).columnId;
    expect(await columnOf('col_doing')).toBe('col_doing');
    expect(await columnOf('col_none')).toBe('col_todo');
    expect(await columnOf()).toBe('col_todo');
  });

  it('AC-14: applyTaskItemUpdate は 1 回の commit で 3 項目を変え、同じ opId・seq 0〜2 の記録を 3 件残す', async () => {
    port.put({ id: 'a', title: 'A' });
    const r = await applyTaskItemUpdate(port, ctx, 'a', {
      title: 'B',
      assigneeId: 'u_x',
      columnId: 'col_done',
    });
    expect(r.committed).toBe(true);
    expect(port.commits).toHaveLength(1);
    expect(port.items.get('a')).toMatchObject({
      title: 'B',
      assigneeId: 'u_x',
      columnId: 'col_done',
    });
    expect(port.events.map((e) => [e.type, e.seq])).toEqual([
      ['item.title_changed', 0],
      ['item.assignee_changed', 1],
      ['item.status_changed', 2],
    ]);
    expect(new Set(port.events.map((e) => e.opId)).size).toBe(1);
  });

  it('AC-15: applyTaskItemUpdate は日時の検証に失敗したら、タイトルも変えず、記録も残さない', async () => {
    putParentAndChild(8, 10);
    await expect(
      applyTaskItemUpdate(port, ctx, 'p', { title: 'B', dates: allDay(1, 5) })
    ).rejects.toMatchObject({ code: 'invalid-dates' });
    expect(defined(port.items.get('p')).title).toBe('A');
    expect(port.commits).toHaveLength(0);
    expect(port.events).toHaveLength(0);
  });

  it('AC-16: applyTaskItemUpdate に現在と同じ値だけを渡すと commit せず、記録も残さない', async () => {
    port.put({ id: 'a', title: 'A', startAt: d(1), dueAt: d(3), allDay: true });
    const r = await applyTaskItemUpdate(port, ctx, 'a', {
      title: 'A',
      description: null,
      categoryId: null,
      assigneeId: null,
      dates: allDay(1, 2),
      columnId: 'col_todo',
    });
    expect(r.committed).toBe(false);
    expect(port.commits).toHaveLength(0);
    expect(port.events).toHaveLength(0);
  });

  it('applyTaskItemUpdate: 日時で親が広がるとき、対象の記録を先に、親の記録を最後に積む。キャンセルなら何も保存しない', async () => {
    putParentAndChild(1, 1);
    const input = { title: '新', dates: allDay(5, 15), columnId: 'col_doing' };
    expect((await applyTaskItemUpdate(port, ctx, 'c', input, async () => false)).committed).toBe(
      false
    );
    expect(port.commits).toHaveLength(0);

    await applyTaskItemUpdate(port, ctx, 'c', input, async () => true);
    expect(port.commits).toHaveLength(1);
    expect(port.events.map((e) => [e.itemId, e.type, e.seq])).toEqual([
      ['c', 'item.title_changed', 0],
      ['c', 'item.status_changed', 1],
      ['c', 'item.dates_changed', 2],
      ['p', 'item.dates_changed', 3],
    ]);
    expect(defined(port.items.get('p')).dueAt).toEqual(d(16));
  });

  it('applyTaskItemUpdate: スタッフは permission-denied、タイトルが空なら invalid-argument', async () => {
    port.put({ id: 'a', assigneeId: 'u_me' });
    await expect(
      applyTaskItemUpdate(port, staff, 'a', { columnId: 'col_done' })
    ).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(applyTaskItemUpdate(port, ctx, 'a', { title: ' ' })).rejects.toMatchObject({
      code: 'invalid-argument',
    });
    expect(port.commits).toHaveLength(0);
  });

  it("AC-17: role 'system'・actorId null・source discord は保存され、最終更新者は 'discord-bot'。role null は拒否", async () => {
    port.put({ id: 'a' });
    const system: TaskItemContext = { ...ctx, actorId: null, role: 'system', source: 'discord' };
    await changeTaskItemStatus(port, system, 'a', 'col_done');
    expect(port.items.get('a')).toMatchObject({ columnId: 'col_done', updatedBy: 'discord-bot' });
    expect(port.events[0]).toMatchObject({ actorId: null, source: 'discord' });

    await expect(
      changeTaskItemStatus(port, { ...system, role: null }, 'a', 'col_todo')
    ).rejects.toMatchObject({ code: 'permission-denied' });
    expect(port.commits).toHaveLength(1);
  });

  it("操作者がいない操作の最終更新者は、source が discord 以外なら 'system'", async () => {
    port.put({ id: 'a' });
    await changeTaskItemStatus(
      port,
      { ...ctx, actorId: null, role: 'system', source: 'system' },
      'a',
      'col_done'
    );
    expect(defined(port.items.get('a')).updatedBy).toBe('system');
  });
});
