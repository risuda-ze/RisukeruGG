import { defined } from '../../helpers/defined';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerTaskUpdateProposal, toAiTaskSummary } from '@/lib/ai/taskItemProposals';
import { deadlineDayOf, lastDayOf } from '@/lib/taskItems/dates';
import { barPosition, ganttRangeAround } from '@/lib/taskItems/gantt';
import { dueDayOf, formatDue } from '@/lib/taskItems/list';
import { getOverDays, getUrgencyLevel } from '@/lib/urgency';
import type { TaskItemContext } from '@/lib/taskItems/operations';
import { MemoryTaskItemsPort } from './memoryPort';

/* 締切の日: 終日なら dueAt の前日、時刻ありなら dueAt の日（JST）。ガントのバーの最終日とは分ける */

/** 2026 年 12 月 day 日の JST の日時（実行環境の時刻帯に依らない） */
const d = (day: number, h = 0) => new Date(Date.UTC(2026, 11, day, h - 9));
/** JST の暦日を表すローカル 0:00 */
const localDay = (day: number) => new Date(2026, 11, day);

const timedMidnight = { startAt: d(12, 9), dueAt: d(13), allDay: false };
const allDay = { startAt: d(12), dueAt: d(14), allDay: true };

afterEach(() => {
  vi.useRealTimers();
});

describe('締切の日', () => {
  it('AC-1: 時刻ありは dueAt の日（00:00 ちょうどでもその日）、終日は dueAt の前日', () => {
    expect(deadlineDayOf(timedMidnight)).toEqual(localDay(13));
    expect(deadlineDayOf({ dueAt: d(13, 18), allDay: false })).toEqual(localDay(13));
    expect(deadlineDayOf(allDay)).toEqual(localDay(13));
  });

  it('AC-2: 時刻あり 12/13 00:00 は、12/13 に「今日まで」、12/14 に 1 日超過', () => {
    vi.useFakeTimers();
    vi.setSystemTime(d(13, 8));
    expect(getUrgencyLevel(dueDayOf(timedMidnight), false)).toBe('today');
    vi.setSystemTime(d(14, 8));
    expect(getOverDays(defined(dueDayOf(timedMidnight)))).toBe(1);
    expect(formatDue(timedMidnight)).toBe('12/13 00:00');
  });

  it('AC-3: AI 相談に渡す締切の日は 12/13', () => {
    const port = new MemoryTaskItemsPort();
    const lookups = { statuses: [], members: [], categories: [] };
    const item = port.put({ id: 'a', ...timedMidnight });
    expect(toAiTaskSummary(item, lookups, new Map()).dueDate).toBe('2026/12/13');
  });

  it('AC-4: 時刻あり 00:00 は、AI の dueDate を同じ日にすると変わらず、翌日にすると 1 日延びる', async () => {
    const ctx: TaskItemContext = { teamId: 't1', actorId: 'u_me', role: 'member', source: 'ai' };
    const lookups = { statuses: [], members: [], categories: [] };
    const port = new MemoryTaskItemsPort();
    const item = port.put({ id: 'a', ...timedMidnight });
    const same = defined(toAiTaskSummary(item, lookups, new Map()).dueDate).replaceAll('/', '-');
    await registerTaskUpdateProposal(
      port,
      ctx,
      { taskId: 'a', changes: { dueDate: same } },
      lookups
    );
    expect(port.items.get('a')).toMatchObject(timedMidnight);
    await registerTaskUpdateProposal(
      port,
      ctx,
      { taskId: 'a', changes: { dueDate: '2026-12-14' } },
      lookups
    );
    expect(port.items.get('a')).toMatchObject({ ...timedMidnight, dueAt: d(14) });
  });

  it('AC-5: ガントのバーの最終日は変えない（時刻あり 12/13 00:00 のバーは 12/12 まで）', () => {
    expect(lastDayOf(timedMidnight)).toEqual(localDay(12));
    const range = ganttRangeAround(d(12, 8));
    expect(barPosition(timedMidnight, range)).toEqual({ startIndex: 30, span: 1 });
  });

  it('AC-6: 終日の締切の日は dueAt の前日のまま', () => {
    expect(dueDayOf(allDay)).toEqual(localDay(13));
    expect(formatDue(allDay)).toBe('12/13');
  });
});
