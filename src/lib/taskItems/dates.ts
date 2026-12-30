import { max, min, startOfDay } from 'date-fns';
import { startOfTodayJst } from '@/lib/googleCalendar/export';
import type { TaskItem } from '@/types/taskItems';
import type { TaskItemDatesInput } from '@/lib/validations/taskItems';

/**
 * タスクの日時の計算。保存する値の日の境界は、実行環境の時刻帯に依らず JST で決める（サーバーは UTC で動くため）。
 * 終日はカレンダーと同じく「開始日の 00:00:00 〜 最終日の翌日 00:00:00（その時刻を含まない）」で持つ。
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** JST は UTC+9 固定（夏時間が無い） */
const JST_OFFSET_MS = 9 * HOUR_MS;

/** その日時を含む JST の日の 00:00:00 */
export function startOfDayJst(d: Date): Date {
  return startOfTodayJst(d);
}

/** JST の日を days 日ずらす（JST は夏時間が無いため 1 日 = 24 時間） */
export function addDaysJst(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY_MS);
}

/**
 * JST の年月日時分秒を、同じ年月日時分秒を持つローカル時刻の Date に写す（表す時点は変わる）
 * date-fns の format・暦日の計算や日付入力はローカル時刻で扱うため、表示・入力の境界でこれに変換する
 */
export function toJstWallClock(d: Date): Date {
  const j = new Date(d.getTime() + JST_OFFSET_MS);
  return new Date(
    j.getUTCFullYear(),
    j.getUTCMonth(),
    j.getUTCDate(),
    j.getUTCHours(),
    j.getUTCMinutes(),
    j.getUTCSeconds(),
    j.getUTCMilliseconds()
  );
}

/** ローカル時刻の年月日時分秒を JST の日時に変換する */
export function fromJstWallClock(d: Date): Date {
  return new Date(
    Date.UTC(
      d.getFullYear(),
      d.getMonth(),
      d.getDate(),
      d.getHours(),
      d.getMinutes(),
      d.getSeconds(),
      d.getMilliseconds()
    ) - JST_OFFSET_MS
  );
}

/** その日時を含む JST の暦日を、ローカル 0:00 の Date で表す（表示・ガントの格子用） */
export function jstDayOf(d: Date): Date {
  return startOfDay(toJstWallClock(d));
}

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
  const startOrDue = startAt ?? dueAt;
  const dueOrStart = dueAt ?? startAt;
  if (!startOrDue || !dueOrStart) return null;
  let range: DateRange;
  if (allDay) {
    const startDay = startOfDayJst(startOrDue);
    const dueDay = startOfDayJst(dueOrStart);
    range = { startAt: startDay, dueAt: addDaysJst(dueDay, 1), allDay: true };
  } else {
    const due = truncateMs(dueOrStart);
    const start = startAt ? truncateMs(startAt) : startOfDayJst(due);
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
 * 範囲が占める最後の日。カレンダーと同じく dueAt の時刻を含まない日。
 * startAt と dueAt が同じ値なら startAt の日だけを占める。
 * 一覧・ガントの表示用で、JST の暦日をローカル 0:00 の Date で返す（jstDayOf）
 */
export function lastDayOf(r: Pick<DateRange, 'startAt' | 'dueAt'>): Date {
  return jstDayOf(
    r.startAt.getTime() === r.dueAt.getTime() ? r.startAt : new Date(r.dueAt.getTime() - 1)
  );
}

/**
 * 締切の日。終日なら dueAt の前日、時刻ありなら dueAt の日（00:00 ちょうどでもその日）。
 * 範囲が占める最後の日（lastDayOf）とは、時刻ありで dueAt が 00:00 のときに異なる。
 * JST の暦日をローカル 0:00 の Date で返す（jstDayOf）
 */
export function deadlineDayOf(r: Pick<DateRange, 'dueAt' | 'allDay'>): Date {
  return jstDayOf(r.allDay ? new Date(r.dueAt.getTime() - 1) : r.dueAt);
}

/** 範囲が占める最後の日の翌日（JST の 00:00:00）。lastDayOf と同じ日を JST で数える */
function dayEndOf(r: DateRange): Date {
  const last =
    r.startAt.getTime() === r.dueAt.getTime() ? r.startAt : new Date(r.dueAt.getTime() - 1);
  return addDaysJst(startOfDayJst(last), 1);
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
      startAt: min([startOfDayJst(parent.startAt), startOfDayJst(child.startAt)]),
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
