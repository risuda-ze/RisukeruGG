import { defined } from '../../helpers/defined';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskStatus } from '@/types/entities';
import type { TaskItem } from '@/types/taskItems';
import { addDaysJst } from '@/lib/taskItems/dates';
import {
  completionStats,
  dueDayOf,
  filterTaskItems,
  formatDue,
  leafItems,
  listRowLabel,
  sortByDue,
  upcomingItems,
} from '@/lib/taskItems/list';
import { getOverDays, getUrgencyLevel } from '@/lib/urgency';

/** JST の日時（実行環境の時刻帯に依らない）。月は 1 始まり */
const jst = (y: number, m: number, day: number, h = 0, min = 0) =>
  new Date(Date.UTC(y, m - 1, day, h - 9, min));
const d = (m: number, day: number, h = 0, min = 0) => jst(2026, m, day, h, min);
/** 表示用の日（JST の暦日をローカル 0:00 で表したもの。jstDayOf と同じ表し方） */
const localDay = (m: number, day: number, y = 2026) => new Date(y, m - 1, day);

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
    createdAt: d(11, 1),
    updatedAt: d(11, 1),
    ...partial,
  };
}

/** 終日のタスク。due は画面に出る締切の日 */
const allDay = (id: string, due: Date, rest: Partial<TaskItem> = {}) =>
  item({
    id,
    startAt: due,
    dueAt: addDaysJst(due, 1),
    allDay: true,
    ...rest,
  });

const status = (id: string, role: 'done' | null, order: number): TaskStatus => ({
  id,
  name: id,
  order,
  color: '#000000',
  role,
  icon: null,
  createdAt: d(11, 1),
});

const STATUSES = [status('todo', null, 0), status('doing', null, 1), status('done', 'done', 2)];
const ids = (items: TaskItem[]) => items.map((i) => i.id);

describe('並びと締切の表示', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(d(12, 10, 9));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const items = [
    item({ id: 'none' }),
    allDay('d20', d(12, 20)),
    allDay('d10', d(12, 10)),
    item({ id: 't10', startAt: d(12, 10, 9), dueAt: d(12, 10, 15) }),
    allDay('d12', d(12, 12)),
    allDay('d8', d(12, 8)),
  ];

  it('dueAt の昇順。同じ日は時刻ありが先で終日が後、日時なしは末尾（AC-23）', () => {
    const sorted = sortByDue(items);
    expect(ids(sorted)).toEqual(['d8', 't10', 'd10', 'd12', 'd20', 'none']);
    expect(sorted.map(formatDue)).toEqual(['12/8', '12/10 15:00', '12/10', '12/12', '12/20', '']);
    // 元の配列は並べ替えない
    expect(items[0].id).toBe('none');
  });

  it('緊急度は締切の日で決まる: 2日超過・今日まで・今日まで・もうすぐ・なし・なし（AC-23）', () => {
    const sorted = sortByDue(items);
    expect(sorted.map((i) => getUrgencyLevel(dueDayOf(i), false))).toEqual([
      'over',
      'today',
      'today',
      'soon',
      'normal',
      'normal',
    ]);
    expect(getOverDays(defined(dueDayOf(sorted[0])))).toBe(2);
    // 完了の状態なら、締切を過ぎていても「完了」
    expect(getUrgencyLevel(dueDayOf(sorted[0]), true)).toBe('done');
  });

  it('終日の 12/10 は、12/10 15:00 より後、12/11 09:00 より前', () => {
    const next = item({ id: 't11', startAt: d(12, 11, 8), dueAt: d(12, 11, 9) });
    expect(ids(sortByDue([next, items[2], items[3]]))).toEqual(['t10', 'd10', 't11']);
  });

  it('dueAt が同じなら開始の早い順、それも同じならタイトルの順', () => {
    const a = item({ id: 'a', title: 'い', startAt: d(12, 1), dueAt: d(12, 5, 12) });
    const b = item({ id: 'b', title: 'あ', startAt: d(12, 2), dueAt: d(12, 5, 12) });
    const c = item({ id: 'c', title: 'あ', startAt: d(12, 1), dueAt: d(12, 5, 12) });
    expect(ids(sortByDue([b, a, c]))).toEqual(['c', 'a', 'b']);
    const x = item({ id: 'x', title: 'B' });
    const y = item({ id: 'y', title: 'A' });
    expect(ids(sortByDue([x, y]))).toEqual(['y', 'x']);
  });

  it('締切の日は、終日なら dueAt の前日、時刻ありなら dueAt の日', () => {
    expect(dueDayOf(items[2])).toEqual(localDay(12, 10));
    expect(dueDayOf(items[3])).toEqual(localDay(12, 10));
    expect(dueDayOf(items[0])).toBeNull();
  });

  it('行の読み上げ名は「タイトル、状態名、締切」（AC-121）', () => {
    expect(listRowLabel(items[3], '作業中')).toBe('t10、作業中、12/10 15:00');
    expect(listRowLabel(items[2], '未着手')).toBe('d10、未着手、12/10');
    expect(listRowLabel(items[0], '未着手')).toBe('none、未着手、締切なし');
  });
});

describe('絞り込み', () => {
  const items = [
    item({ id: 'p', title: '動画A', assigneeId: 'y' }),
    item({ id: 'c1', title: '編集', assigneeId: 'x', parentId: 'p', ancestorIds: ['p'] }),
    item({ id: 'c2', title: 'サムネ', assigneeId: 'x', parentId: 'p', ancestorIds: ['p'] }),
    item({ id: 's', title: '編集の備品購入', assigneeId: 'y', categoryId: 'cat' }),
  ];
  const search = { title: '', assigneeId: '', categoryId: '' };

  it('担当者で絞り、さらにタイトルで絞る。親子は区別せず、一致したタスクだけを残す（AC-25）', () => {
    expect(ids(filterTaskItems(items, { ...search, assigneeId: 'x' }))).toEqual(['c1', 'c2']);
    expect(ids(filterTaskItems(items, { ...search, assigneeId: 'x', title: '編集' }))).toEqual([
      'c1',
    ]);
  });

  it('カテゴリで絞る。条件が無ければ全件', () => {
    expect(ids(filterTaskItems(items, { ...search, categoryId: 'cat' }))).toEqual(['s']);
    expect(filterTaskItems(items, search)).toHaveLength(4);
  });
});

describe('完了率', () => {
  const tree = [
    item({ id: 'p' }),
    item({ id: 'c1', parentId: 'p', ancestorIds: ['p'], columnId: 'done' }),
    item({ id: 'c2', parentId: 'p', ancestorIds: ['p'], columnId: 'done' }),
    item({ id: 'c3', parentId: 'p', ancestorIds: ['p'] }),
    item({ id: 's' }),
  ];

  it('子を持たないタスクだけを数える: 親 1 + 子 3（完了 2）+ 単発 1 は 2/4 で 50%（AC-31）', () => {
    expect(ids(leafItems(tree))).toEqual(['c1', 'c2', 'c3', 's']);
    expect(completionStats(tree, STATUSES)).toEqual({ done: 2, total: 4, rate: 50 });
  });

  it('完了の状態が 2 つあれば、両方を数える（AC-32）', () => {
    const statuses = [...STATUSES, status('done2', 'done', 3)];
    const items = [
      item({ id: 'a', columnId: 'done' }),
      item({ id: 'b', columnId: 'done2' }),
      item({ id: 'c' }),
      item({ id: 'd', columnId: 'doing' }),
    ];
    expect(completionStats(items, statuses)).toEqual({ done: 2, total: 4, rate: 50 });
  });

  it('完了の状態が 0 個、またはタスクが 0 件なら 0%（AC-33）', () => {
    const noDone = STATUSES.filter((s) => s.role !== 'done');
    expect(completionStats(tree, noDone)).toEqual({ done: 0, total: 4, rate: 0 });
    expect(completionStats([], STATUSES)).toEqual({ done: 0, total: 0, rate: 0 });
  });
});

describe('締切が近いタスク', () => {
  it('未完了で子を持たないタスクを、締切の早い順に 6 件まで（AC-34）', () => {
    const items = [
      item({ id: 'parent' }),
      item({ id: 'child', parentId: 'parent', ancestorIds: ['parent'] }),
      allDay('finished', d(12, 1), { columnId: 'done' }),
      ...[8, 7, 6, 5, 4, 3, 2].map((day) => allDay(`d${day}`, d(12, day))),
    ];
    expect(ids(upcomingItems(items, STATUSES))).toEqual(['d2', 'd3', 'd4', 'd5', 'd6', 'd7']);
    // 親と完了のタスクは出ない。日時なしの子は末尾
    expect(ids(upcomingItems(items, STATUSES, 20))).toEqual([
      'd2',
      'd3',
      'd4',
      'd5',
      'd6',
      'd7',
      'd8',
      'child',
    ]);
  });
});
