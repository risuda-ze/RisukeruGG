import { describe, expect, it } from 'vitest';
import type { TaskItem } from '@/types/taskItems';
import {
  barLabel,
  barPosition,
  buildGanttRows,
  dayIndex,
  formatDateRange,
  formatItemDates,
  ganttDays,
  ganttRangeAround,
} from '@/lib/taskItems/gantt';

/** JST（ローカル時刻）の日時。月は 1 始まり */
const d = (m: number, day: number, h = 0, min = 0) => new Date(2026, m - 1, day, h, min);

function item(partial: Partial<TaskItem> & { id: string }): TaskItem {
  return {
    title: partial.id,
    columnId: 'col',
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
    createdBy: 'u',
    updatedBy: 'u',
    createdAt: d(11, 1),
    updatedAt: d(11, 1),
    ...partial,
  };
}

/** 終日のタスク。due は画面に出る締切日 */
const allDay = (id: string, start: Date, due: Date, rest: Partial<TaskItem> = {}) =>
  item({
    id,
    startAt: start,
    dueAt: new Date(due.getFullYear(), due.getMonth(), due.getDate() + 1),
    allDay: true,
    ...rest,
  });

const range = ganttRangeAround(d(12, 5, 14, 30));
const ids = (rows: ReturnType<typeof buildGanttRows>) => rows.map((r) => r.item.id);

describe('表示範囲', () => {
  it('当日の前後 1 か月（AC-34）', () => {
    expect(range).toEqual({ from: d(11, 5), to: new Date(2027, 0, 5) });
    const days = ganttDays(range);
    expect(days).toHaveLength(62);
    expect(days[0]).toEqual(d(11, 5));
    expect(dayIndex(d(12, 5, 9), range)).toBe(30);
    expect(dayIndex(d(11, 4), range)).toBeNull();
  });
});

describe('barPosition', () => {
  it('終日は開始日から締切日まで（AC-3）', () => {
    expect(barPosition(allDay('a', d(12, 10), d(12, 12)), range)).toEqual({
      startIndex: 35,
      span: 3,
    });
  });

  it('時刻ありは dueAt の時刻を含まない最後の日まで。同じ値ならその日だけ（AC-54）', () => {
    const timed = item({ id: 'a', startAt: d(12, 10, 10), dueAt: d(12, 13) });
    expect(barPosition(timed, range)).toEqual({ startIndex: 35, span: 3 });
    const point = item({ id: 'b', startAt: d(12, 12, 15), dueAt: d(12, 12, 15) });
    expect(barPosition(point, range)).toEqual({ startIndex: 37, span: 1 });
  });

  it('範囲をはみ出すバーは両端まで伸びる（AC-36）', () => {
    const wide = allDay('a', d(10, 1), new Date(2027, 1, 1));
    expect(barPosition(wide, range)).toEqual({ startIndex: 0, span: 62 });
  });

  it('日時がない・範囲と交わらないタスクは null', () => {
    expect(barPosition(item({ id: 'a' }), range)).toBeNull();
    // 範囲の最初の日の前日で終わる終日（dueAt は範囲の最初の日の 00:00）
    expect(barPosition(allDay('b', d(11, 1), d(11, 4)), range)).toBeNull();
    expect(barPosition(allDay('c', new Date(2027, 0, 6), new Date(2027, 0, 7)), range)).toBeNull();
  });
});

describe('buildGanttRows', () => {
  it('最上位は開始日の早い順、日時なしは末尾。子は親の下に order 順（AC-34）', () => {
    const rows = buildGanttRows([
      item({ id: 'undated' }),
      allDay('late', d(12, 20), d(12, 21)),
      allDay('early', d(12, 1), d(12, 10)),
      allDay('c2', d(12, 2), d(12, 3), { parentId: 'early', ancestorIds: ['early'], order: 2000 }),
      item({ id: 'c1', parentId: 'early', ancestorIds: ['early'], order: 1000 }),
      item({ id: 'g1', parentId: 'c1', ancestorIds: ['early', 'c1'], order: 1000 }),
    ]);
    expect(ids(rows)).toEqual(['early', 'c1', 'g1', 'c2', 'late', 'undated']);
    expect(rows.map((r) => r.depth)).toEqual([0, 1, 2, 1, 0, 0]);
    expect(rows.map((r) => r.hasChildren)).toEqual([true, true, false, false, false, false]);
  });

  it('閉じた親の配下は出さない（AC-38）', () => {
    const items = [
      item({ id: 'p' }),
      item({ id: 'c', parentId: 'p', ancestorIds: ['p'], order: 1000 }),
      item({ id: 'g', parentId: 'c', ancestorIds: ['p', 'c'], order: 1000 }),
    ];
    const rows = buildGanttRows(items, { collapsedIds: new Set(['p']) });
    expect(ids(rows)).toEqual(['p']);
    expect(rows[0]!.hasChildren).toBe(true);
    expect(ids(buildGanttRows(items))).toEqual(['p', 'c', 'g']);
  });

  it('親が読み込まれていない子は出さない。親が読み込まれると親の下に出る（AC-50）', () => {
    const child = item({ id: 'c', parentId: 'far', ancestorIds: ['far'], order: 1000 });
    const grandchild = item({ id: 'g', parentId: 'c', ancestorIds: ['far', 'c'], order: 1000 });
    expect(buildGanttRows([child, grandchild])).toEqual([]);
    const far = allDay('far', new Date(2027, 2, 1), new Date(2027, 2, 5));
    expect(ids(buildGanttRows([child, grandchild, far]))).toEqual(['far', 'c', 'g']);
  });

  it('渡した配列を並べ替えない', () => {
    const items = [item({ id: 'b' }), allDay('a', d(12, 1), d(12, 2))];
    buildGanttRows(items);
    expect(items.map((i) => i.id)).toEqual(['b', 'a']);
  });
});

describe('日時の表示', () => {
  it('終日は日付だけで、締切は dueAt の前日。時刻ありは dueAt をそのまま出す（AC-51）', () => {
    expect(formatItemDates(allDay('a', d(12, 12), d(12, 12)))).toEqual({
      start: '2026/12/12',
      due: '2026/12/12',
    });
    expect(formatItemDates(item({ id: 'b', startAt: d(12, 13), dueAt: d(12, 13) }))).toEqual({
      start: '2026/12/13 00:00',
      due: '2026/12/13 00:00',
    });
    expect(formatItemDates(item({ id: 'c' }))).toBeNull();
  });

  it('範囲の文字列。日時がなければ「未設定」（AC-11）', () => {
    expect(formatDateRange(null)).toBe('未設定');
    expect(formatDateRange({ startAt: d(12, 12), dueAt: d(12, 15), allDay: true })).toBe(
      '2026/12/12〜2026/12/14'
    );
  });

  it('バーの読み上げ名は「タイトル、状態名、開始〜締切」', () => {
    expect(barLabel(allDay('編集', d(12, 10), d(12, 12)), '進行中')).toBe(
      '編集、進行中、2026/12/10〜2026/12/12'
    );
  });
});
