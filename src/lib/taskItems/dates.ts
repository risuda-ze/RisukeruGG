import { addDays, max, min, startOfDay } from 'date-fns';
import { getEventLastDay } from '@/lib/utils/eventDays';
import type { TaskItem } from '@/types/taskItems';
import type { TaskItemDatesInput } from '@/lib/validations/taskItems';

/**
 * 新タスクの日時の計算（JST。実行環境のローカル時刻で計算する）。
 * 終日はカレンダーと同じく「開始日の 00:00:00 〜 最終日の翌日 00:00:00（その時刻を含まない）」で持つ。
 */

/** 日時を持つタスクの範囲 */
export interface DateRange {
  startAt: Date;
  dueAt: Date;
  allDay: boolean;
}

/** 日時の入力が保存できないとき */
export class InvalidDatesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidDatesError';
  }
}

function truncateMs(d: Date): Date {
  return new Date(Math.floor(d.getTime() / 1000) * 1000);
}

/**
 * 入力を保存値にする。両方空なら null（日時なし）。
 * 片方だけなら同じ日で補完する。終日は開始日の 00:00:00 と締切日の翌日 00:00:00 にする。
 * 時刻ありで締切だけなら開始はその日の 00:00:00、開始だけなら締切は開始と同じ日時。秒未満は 0 に切り捨てる。
 */
export function normalizeDates(input: TaskItemDatesInput): DateRange | null {
  const { startAt, dueAt, allDay } = input;
  if (!startAt && !dueAt) return null;
  let range: DateRange;
  if (allDay) {
    const startDay = startOfDay((startAt ?? dueAt)!);
    const dueDay = startOfDay((dueAt ?? startAt)!);
    range = { startAt: startDay, dueAt: addDays(dueDay, 1), allDay: true };
  } else {
    const due = truncateMs((dueAt ?? startAt)!);
    const start = startAt ? truncateMs(startAt) : startOfDay(due);
    range = { startAt: start, dueAt: due, allDay: false };
  }
  if (range.startAt > range.dueAt || (range.allDay && range.startAt >= range.dueAt)) {
    throw new InvalidDatesError('開始は締切より前にしてください');
  }
  return range;
}

/** タスクの日時。日時がなければ null */
export function rangeOf(item: Pick<TaskItem, 'startAt' | 'dueAt' | 'allDay'>): DateRange | null {
  return item.startAt && item.dueAt
    ? { startAt: item.startAt, dueAt: item.dueAt, allDay: item.allDay }
    : null;
}

export function sameRange(a: DateRange | null, b: DateRange | null): boolean {
  if (!a || !b) return a === b;
  return (
    a.startAt.getTime() === b.startAt.getTime() &&
    a.dueAt.getTime() === b.dueAt.getTime() &&
    a.allDay === b.allDay
  );
}

/** inner が outer の内側にあるか */
export function contains(outer: DateRange, inner: DateRange): boolean {
  return outer.startAt <= inner.startAt && inner.dueAt <= outer.dueAt;
}

/**
 * 範囲が占める最後の日（00:00:00）。カレンダーと同じく dueAt の時刻を含まない日
 * （getEventLastDay）。startAt と dueAt が同じ値なら startAt の日だけを占める
 */
export function lastDayOf(r: Pick<DateRange, 'startAt' | 'dueAt'>): Date {
  return r.startAt.getTime() === r.dueAt.getTime()
    ? startOfDay(r.startAt)
    : getEventLastDay({ startAt: r.startAt, endAt: r.dueAt });
}

/** 範囲が占める最後の日の翌日 00:00:00 */
function dayEndOf(r: DateRange): Date {
  return addDays(lastDayOf(r), 1);
}

/**
 * 親を子が収まるまで広げた範囲。子が収まっていれば null（変えない）。
 * 親が日時を持たなければ、子と同じ範囲にする。
 * 親か子の一方でも終日なら、親を終日にして日の境界まで広げる。両方とも時刻ありなら、はみ出した側に子の値を入れる。
 */
export function widenToFit(parent: DateRange | null, child: DateRange): DateRange | null {
  if (!parent) return { ...child };
  if (contains(parent, child)) return null;
  if (parent.allDay || child.allDay) {
    return {
      startAt: min([startOfDay(parent.startAt), startOfDay(child.startAt)]),
      dueAt: max([dayEndOf(parent), dayEndOf(child)]),
      allDay: true,
    };
  }
  return {
    startAt: min([parent.startAt, child.startAt]),
    dueAt: max([parent.dueAt, child.dueAt]),
    allDay: false,
  };
}

/**
 * 子の範囲に合わせて、祖先を最上位まで順に広げる。ancestors は直近の親から最上位の順。
 * 日時が変わる祖先だけを、変更前後とともに直近の親から順に返す。
 */
export function planWiden(
  ancestors: ReadonlyArray<Pick<TaskItem, 'id' | 'startAt' | 'dueAt' | 'allDay'>>,
  child: DateRange
): Array<{ id: string; before: DateRange | null; after: DateRange }> {
  const changes: Array<{ id: string; before: DateRange | null; after: DateRange }> = [];
  let inner = child;
  for (const a of ancestors) {
    const before = rangeOf(a);
    const after = widenToFit(before, inner);
    // 変わらない祖先は、さらに上の祖先にも収まっている
    if (!after) break;
    changes.push({ id: a.id, before, after });
    inner = after;
  }
  return changes;
}
