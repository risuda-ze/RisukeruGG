import { format } from 'date-fns';
import type { TaskStatus } from '@/types/entities';
import type { TaskItem } from '@/types/taskItems';
import { deadlineDayOf, rangeOf, toJstWallClock } from './dates';
import { matchesGanttSearch, type GanttSearch } from './gantt';

/**
 * 一覧（/gantt/list）・所属者詳細・ダッシュボードが共用する、並び・絞り込み・集計の純関数。
 * 日付は実行環境の時刻帯に依らず JST で数える（締切の日は deadlineDayOf）。
 */

/**
 * 締切の早い順。比べるのは dueAt の値で、締切の日ではない
 * （終日の dueAt は締切の日の翌日 00:00 なので、同じ日なら時刻ありが先になる）。
 * 同じ値なら開始の早い順、タイトルの順。日時がないタスクは末尾。
 */
export function compareByDue(a: TaskItem, b: TaskItem): number {
  if (a.dueAt && b.dueAt) {
    const byDates =
      a.dueAt.getTime() - b.dueAt.getTime() ||
      (a.startAt?.getTime() ?? 0) - (b.startAt?.getTime() ?? 0);
    if (byDates) return byDates;
  } else if (a.dueAt || b.dueAt) {
    return a.dueAt ? -1 : 1;
  }
  return a.title.localeCompare(b.title, 'ja') || a.id.localeCompare(b.id);
}

export function sortByDue(items: readonly TaskItem[]): TaskItem[] {
  return [...items].sort(compareByDue);
}

/** ガントの検索条件で絞る。一覧は親子を区別しないので、一致したタスクだけを残す */
export function filterTaskItems(items: readonly TaskItem[], search: GanttSearch): TaskItem[] {
  return items.filter((i) => matchesGanttSearch(i, search));
}

/** 完了の状態（role: 'done'）の ID */
export function doneStatusIds(statuses: readonly TaskStatus[]): Set<string> {
  return new Set(statuses.filter((s) => s.role === 'done').map((s) => s.id));
}

/** 締切の日（00:00）。終日なら dueAt の前日、時刻ありなら dueAt の日。日時がなければ null */
export function dueDayOf(item: Pick<TaskItem, 'startAt' | 'dueAt' | 'allDay'>): Date | null {
  const r = rangeOf(item);
  return r ? deadlineDayOf(r) : null;
}

/** 締切の表示。終日は `M/d`、時刻ありは `M/d HH:mm`、日時がなければ空文字 */
export function formatDue(item: Pick<TaskItem, 'startAt' | 'dueAt' | 'allDay'>): string {
  const r = rangeOf(item);
  if (!r) return '';
  return r.allDay ? format(deadlineDayOf(r), 'M/d') : format(toJstWallClock(r.dueAt), 'M/d HH:mm');
}

/** 行の読み上げ名「タイトル、状態名、締切」 */
export function listRowLabel(item: TaskItem, statusName: string): string {
  return `${item.title}、${statusName}、${formatDue(item) || '締切なし'}`;
}

/** 子を持たないタスク（どのタスクの parentId にもなっていないもの） */
export function leafItems(items: readonly TaskItem[]): TaskItem[] {
  const parentIds = new Set(items.map((i) => i.parentId));
  return items.filter((i) => !parentIds.has(i.id));
}

/**
 * タスク完了率。分母は子を持たないタスク、分子はそのうち完了の状態（すべて）にあるもの。
 * 分母が 0、または完了の状態が 0 個なら 0%。items にはチームの全タスクを渡す
 */
export function completionStats(
  items: readonly TaskItem[],
  statuses: readonly TaskStatus[]
): { done: number; total: number; rate: number } {
  const doneIds = doneStatusIds(statuses);
  const leaves = leafItems(items);
  const done = leaves.filter((i) => doneIds.has(i.columnId)).length;
  return { done, total: leaves.length, rate: done ? Math.round((done / leaves.length) * 100) : 0 };
}

/** 締切が近いタスク: 未完了で子を持たないタスクを、締切の早い順に limit 件まで */
export function upcomingItems(
  items: readonly TaskItem[],
  statuses: readonly TaskStatus[],
  limit = 6
): TaskItem[] {
  const doneIds = doneStatusIds(statuses);
  return sortByDue(leafItems(items).filter((i) => !doneIds.has(i.columnId))).slice(0, limit);
}
