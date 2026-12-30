import { defined } from '../../helpers/defined';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TaskItem } from '@/types/taskItems';
import { toDatesInput } from '@/components/gantt/TaskItemDatesFields';
import {
  fromJstWallClock,
  normalizeDates,
  toJstWallClock,
  type DateRange,
} from '@/lib/taskItems/dates';
import {
  barLabel,
  barPosition,
  dayIndex,
  formatDateRange,
  formatItemDates,
  ganttFetchWindow,
  ganttRangeAround,
} from '@/lib/taskItems/gantt';
import { dueDayOf, formatDue } from '@/lib/taskItems/list';
import { getUrgencyLevel } from '@/lib/urgency';

/**
 * 実行環境の時刻帯が JST 以外でも、タスクの日付の入力と表示が JST の日・時刻になること。
 * Node は process.env.TZ の代入で時刻帯を切り替える（Vitest はファイルごとに別プロセス）
 */

/** JST の日時。月は 1 始まり */
const jst = (m: number, day: number, h = 0, min = 0) =>
  new Date(Date.UTC(2026, m - 1, day, h - 9, min));

function task(range: DateRange): TaskItem {
  return {
    id: 'a',
    title: '編集',
    columnId: 'todo',
    categoryId: null,
    description: null,
    assigneeId: null,
    ...range,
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
    createdAt: jst(11, 1),
    updatedAt: jst(11, 1),
  };
}

const originalTz = process.env.TZ;
afterAll(() => {
  process.env.TZ = originalTz;
});

describe.each(['UTC', 'Asia/Tokyo', 'America/Los_Angeles'])('時刻帯 %s', (tz) => {
  beforeAll(() => {
    process.env.TZ = tz;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('時刻帯が切り替わっている', () => {
    const offset = new Date(2026, 11, 15).getTimezoneOffset();
    expect(offset).toBe({ UTC: 0, 'Asia/Tokyo': -540, 'America/Los_Angeles': 480 }[tz]);
  });

  it('終日で開始だけ 12/15 なら、表示は 2026/12/15〜2026/12/15', () => {
    const range = defined(normalizeDates({ startAt: jst(12, 15), dueAt: null, allDay: true }));
    expect(formatDateRange(range)).toBe('2026/12/15〜2026/12/15');
    expect(barLabel(task(range), '未着手')).toBe('編集、未着手、2026/12/15〜2026/12/15');
    expect(formatDue(task(range))).toBe('12/15');
    expect(dueDayOf(task(range))).toEqual(new Date(2026, 11, 15));
  });

  it('時刻ありは JST の日時で出す', () => {
    const range = { startAt: jst(12, 15, 23, 30), dueAt: jst(12, 16, 1, 5), allDay: false };
    expect(formatItemDates(range)).toEqual({ start: '2026/12/15 23:30', due: '2026/12/16 01:05' });
    expect(formatDue(task(range))).toBe('12/16 01:05');
    expect(dueDayOf(task(range))).toEqual(new Date(2026, 11, 16));
  });

  it('ガントのバー・今日の位置・緊急度は JST の暦日で数える', () => {
    // JST 12/15 08:00（UTC では 12/14）
    const now = jst(12, 15, 8);
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const range = ganttRangeAround(now);
    expect(range.from).toEqual(new Date(2026, 10, 15));
    expect(dayIndex(now, range)).toBe(30);
    const item = task(defined(normalizeDates({ startAt: jst(12, 15), dueAt: null, allDay: true })));
    expect(barPosition(item, range)).toEqual({ startIndex: 30, span: 1 });
    const timed = task({ startAt: jst(12, 15, 23), dueAt: jst(12, 16, 0, 30), allDay: false });
    expect(barPosition(timed, range)).toEqual({ startIndex: 30, span: 2 });
    expect(getUrgencyLevel(dueDayOf(item), false)).toBe('today');
  });

  it('読み込む範囲は、最初の日と最後の日の JST の 1 日をすべて含む', () => {
    const range = ganttRangeAround(jst(12, 16, 8));
    const fetchWindow = ganttFetchWindow(range);
    expect(fetchWindow).toEqual({
      from: jst(11, 16),
      to: new Date(Date.UTC(2027, 0, 16, 23 - 9, 59, 59, 999)),
    });
    // 購読の条件（dueAt >= from・startAt <= to）で、端の日の早い締切・遅い開始が落ちない
    const earlyDue = jst(11, 16, 1, 30);
    const lateStart = new Date(Date.UTC(2027, 0, 16, 23 - 9, 30));
    expect(earlyDue >= fetchWindow.from).toBe(true);
    expect(lateStart <= fetchWindow.to).toBe(true);
  });

  it('日付入力で選んだ日・時刻は JST の日・時刻として保存し、開き直すと同じ日・時刻を出す', () => {
    // DateField はローカル時刻の Date を返す
    const picked = fromJstWallClock(new Date(2026, 11, 15));
    expect(picked).toEqual(jst(12, 15));
    const saved = defined(normalizeDates({ startAt: picked, dueAt: null, allDay: true }));
    expect(saved).toEqual({ startAt: jst(12, 15), dueAt: jst(12, 16), allDay: true });
    const input = toDatesInput(saved);
    expect(toJstWallClock(defined(input.startAt))).toEqual(new Date(2026, 11, 15));
    expect(toJstWallClock(defined(input.dueAt))).toEqual(new Date(2026, 11, 15));

    const time = fromJstWallClock(new Date(2026, 11, 15, 10, 30));
    expect(time).toEqual(jst(12, 15, 10, 30));
    expect(toJstWallClock(time)).toEqual(new Date(2026, 11, 15, 10, 30));
  });
});
