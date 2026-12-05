import {
  addMonths,
  differenceInCalendarDays,
  eachDayOfInterval,
  format,
  max,
  min,
  startOfDay,
  subMonths,
} from 'date-fns';
import type { TaskItem } from '@/types/taskItems';
import { lastDayOf, rangeOf, type DateRange } from './dates';

/**
 * ガントの表示用の純関数（行の並び・バーの位置・日時の表示文字列）。
 * 日付は JST（実行環境のローカル時刻）で計算する。
 */

/** 表示範囲。from は最初の日、to は最後の日（どちらも 00:00:00。to の日を含む） */
export interface GanttRange {
  from: Date;
  to: Date;
}

/** 当日の前後 1 か月 */
export function ganttRangeAround(today: Date): GanttRange {
  const day = startOfDay(today);
  return { from: subMonths(day, 1), to: addMonths(day, 1) };
}

export function ganttDays(range: GanttRange): Date[] {
  return eachDayOfInterval({ start: range.from, end: range.to });
}

/** 範囲の中での日の位置（0 始まり）。範囲の外なら null */
export function dayIndex(day: Date, range: GanttRange): number | null {
  const d = startOfDay(day);
  return d < range.from || d > range.to ? null : differenceInCalendarDays(d, range.from);
}

/**
 * バーの位置（最初の日の位置と日数）。日時がない、または範囲と交わらなければ null。
 * 範囲をはみ出す分は範囲の端で切る（端まで伸びたバーになる）。
 */
export function barPosition(
  item: Pick<TaskItem, 'startAt' | 'dueAt' | 'allDay'>,
  range: GanttRange
): { startIndex: number; span: number } | null {
  const r = rangeOf(item);
  if (!r) return null;
  const first = max([startOfDay(r.startAt), range.from]);
  const last = min([lastDayOf(r), range.to]);
  if (first > last) return null;
  return {
    startIndex: differenceInCalendarDays(first, range.from),
    span: differenceInCalendarDays(last, first) + 1,
  };
}

export interface GanttRow {
  item: TaskItem;
  /** 最上位は 0 */
  depth: number;
  hasChildren: boolean;
}

/** 行の並びの条件。PR C で並び替えキーと検索条件をここに足す */
export interface GanttRowsOptions {
  /** 閉じている親の ID */
  collapsedIds?: ReadonlySet<string>;
}

/** 最上位の並び: 開始日の早い順。日時がないタスクは末尾 */
function compareRoots(a: TaskItem, b: TaskItem): number {
  if (a.startAt && b.startAt) {
    return a.startAt.getTime() - b.startAt.getTime() || a.id.localeCompare(b.id);
  }
  if (a.startAt || b.startAt) return a.startAt ? -1 : 1;
  return a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
}

/**
 * 読み込み済みのタスクを行に並べる。最上位の下に子を order 順で置く。
 * 親が読み込まれていない子は出さない（日時を持つ子は親の範囲の内側にあるので、
 * 該当するのは、日時を持つ祖先が範囲の外にある日時なしの子だけ）。
 */
export function buildGanttRows(
  items: readonly TaskItem[],
  options: GanttRowsOptions = {}
): GanttRow[] {
  const childrenOf = new Map<string, TaskItem[]>();
  for (const item of items) {
    if (!item.parentId) continue;
    const siblings = childrenOf.get(item.parentId);
    if (siblings) siblings.push(item);
    else childrenOf.set(item.parentId, [item]);
  }
  const rows: GanttRow[] = [];
  const visit = (item: TaskItem, depth: number) => {
    const children = childrenOf.get(item.id) ?? [];
    rows.push({ item, depth, hasChildren: children.length > 0 });
    if (options.collapsedIds?.has(item.id)) return;
    children.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    for (const child of children) visit(child, depth + 1);
  };
  for (const root of items.filter((i) => !i.parentId).sort(compareRoots)) visit(root, 0);
  return rows;
}

/* ── 日時の表示 ─────────────────────────────────────────── */

const DATE_FORMAT = 'yyyy/M/d';
const DATE_TIME_FORMAT = 'yyyy/M/d HH:mm';

/**
 * 開始と締切の表示文字列。終日は日付だけで、締切は dueAt の前日（最後の日）を出す。
 * 時刻ありは dueAt の日時をそのまま出す。日時がなければ null。
 */
export function formatItemDates(
  item: Pick<TaskItem, 'startAt' | 'dueAt' | 'allDay'>
): { start: string; due: string } | null {
  const r = rangeOf(item);
  if (!r) return null;
  return r.allDay
    ? { start: format(r.startAt, DATE_FORMAT), due: format(lastDayOf(r), DATE_FORMAT) }
    : { start: format(r.startAt, DATE_TIME_FORMAT), due: format(r.dueAt, DATE_TIME_FORMAT) };
}

/** 「開始〜締切」。日時がなければ「未設定」 */
export function formatDateRange(range: DateRange | null): string {
  const d = range && formatItemDates(range);
  return d ? `${d.start}〜${d.due}` : '未設定';
}

/** バーの読み上げ名「タイトル、状態名、開始〜締切」 */
export function barLabel(item: TaskItem, statusName: string): string {
  return `${item.title}、${statusName}、${formatDateRange(rangeOf(item))}`;
}
