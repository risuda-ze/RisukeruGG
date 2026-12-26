import {
  addMonths,
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfDay,
  format,
  max,
  min,
  subMonths,
} from 'date-fns';
import type { TaskItem } from '@/types/taskItems';
import {
  deadlineDayOf,
  fromJstWallClock,
  jstDayOf,
  lastDayOf,
  rangeOf,
  toJstWallClock,
  type DateRange,
} from './dates';

/**
 * ガントの表示用の純関数（行の並び・バーの位置・日時の表示文字列）。
 * 日付は実行環境の時刻帯に依らず JST で数える。日は JST の暦日をローカル 0:00 の Date で表す（jstDayOf）。
 */

/** 表示範囲。from は最初の日、to は最後の日（どちらも 00:00:00。to の日を含む） */
export interface GanttRange {
  from: Date;
  to: Date;
}

/** 当日の前後 1 か月 */
export function ganttRangeAround(today: Date): GanttRange {
  const day = jstDayOf(today);
  return { from: subMonths(day, 1), to: addMonths(day, 1) };
}

/** 追加読み込み: 過去か未来へ 1 か月広げる */
export function extendGanttRange(range: GanttRange, direction: 'past' | 'future'): GanttRange {
  return direction === 'past'
    ? { from: subMonths(range.from, 1), to: range.to }
    : { from: range.from, to: addMonths(range.to, 1) };
}

/** 読み込む日時の範囲。範囲の最初の日の JST 00:00 から最後の日の JST 23:59:59.999 まで */
export function ganttFetchWindow(range: GanttRange): { from: Date; to: Date } {
  return { from: fromJstWallClock(range.from), to: fromJstWallClock(endOfDay(range.to)) };
}

/**
 * 日時ありと日時なしの 2 本の購読の結果から、同じタスクの重複を除く。
 * 日時を入れた・外した直後は届く順により両方に入るため、`updatedAt` が新しい方を残す（同じなら日時あり）
 */
export function dedupeDatedUndated(
  dated: TaskItem[],
  undated: TaskItem[]
): { dated: TaskItem[]; undated: TaskItem[] } {
  const undatedById = new Map(undated.map((i) => [i.id, i]));
  const datedById = new Map(dated.map((i) => [i.id, i]));
  const isOlder = (a: TaskItem, b: TaskItem | undefined) => !!b && a.updatedAt < b.updatedAt;
  return {
    dated: dated.filter((i) => !isOlder(i, undatedById.get(i.id))),
    undated: undated.filter((i) => {
      const other = datedById.get(i.id);
      return !other || isOlder(other, i);
    }),
  };
}

export function ganttDays(range: GanttRange): Date[] {
  return eachDayOfInterval({ start: range.from, end: range.to });
}

/** 日時 day を含む JST の日の、範囲の中での位置（0 始まり）。範囲の外なら null */
export function dayIndex(day: Date, range: GanttRange): number | null {
  const d = jstDayOf(day);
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
  const first = max([jstDayOf(r.startAt), range.from]);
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

export type GanttSortKey = 'title' | 'status' | 'startAt' | 'dueAt';

export interface GanttSort {
  key: GanttSortKey;
  desc: boolean;
}

/** 検索条件。空文字は「指定なし」。条件同士は AND */
export interface GanttSearch {
  /** タイトルの部分一致（大文字小文字を区別しない） */
  title: string;
  assigneeId: string;
  categoryId: string;
}

export const EMPTY_GANTT_SEARCH: GanttSearch = { title: '', assigneeId: '', categoryId: '' };

export function isSearching(search: GanttSearch | undefined): search is GanttSearch {
  return !!search && (search.title.trim() !== '' || !!search.assigneeId || !!search.categoryId);
}

/** タスク 1 件が検索条件に一致するか（一覧の絞り込みと共用） */
export function matchesGanttSearch(
  item: Pick<TaskItem, 'title' | 'assigneeId' | 'categoryId'>,
  search: GanttSearch
): boolean {
  const title = search.title.trim().toLowerCase();
  return (
    (!title || item.title.toLowerCase().includes(title)) &&
    (!search.assigneeId || item.assigneeId === search.assigneeId) &&
    (!search.categoryId || item.categoryId === search.categoryId)
  );
}

/** 行の並びの条件 */
export interface GanttRowsOptions {
  /** 閉じている親の ID */
  collapsedIds?: ReadonlySet<string>;
  /** 最上位の並び替え。省略時は開始日の早い順（モバイルはこの並びのまま） */
  sort?: GanttSort;
  /** 状態で並び替えるときの TaskStatus.id → order */
  statusOrder?: ReadonlyMap<string, number>;
  search?: GanttSearch;
}

/** 日時なし同士、同じ値同士の並び: 作成の早い順 */
function compareCreated(a: TaskItem, b: TaskItem): number {
  return a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
}

/** 最上位の並び。日時がないタスクは、開始日・締切では昇順・降順とも末尾 */
function rootComparator(
  sort: GanttSort,
  statusOrder: ReadonlyMap<string, number> | undefined
): (a: TaskItem, b: TaskItem) => number {
  const sign = sort.desc ? -1 : 1;
  if (sort.key === 'startAt' || sort.key === 'dueAt') {
    const key = sort.key;
    return (a, b) => {
      const x = a[key];
      const y = b[key];
      if (x && y) return sign * (x.getTime() - y.getTime()) || compareCreated(a, b);
      if (x || y) return x ? -1 : 1;
      return compareCreated(a, b);
    };
  }
  if (sort.key === 'title') {
    return (a, b) => sign * a.title.localeCompare(b.title, 'ja') || compareCreated(a, b);
  }
  // 削除済みなど、見つからない状態は末尾
  const orderOf = (i: TaskItem) => statusOrder?.get(i.columnId) ?? Number.MAX_SAFE_INTEGER;
  return (a, b) => sign * (orderOf(a) - orderOf(b)) || compareCreated(a, b);
}

/**
 * 検索で残すタスク。一致したタスクと、その配下すべて、その祖先を残す
 * （子だけ一致したときは、祖先と一致した子だけが残る）。
 */
function filterBySearch(items: readonly TaskItem[], search: GanttSearch): TaskItem[] {
  const matched = new Set<string>();
  for (const i of items) {
    if (matchesGanttSearch(i, search)) matched.add(i.id);
  }
  const kept = new Set(matched);
  for (const i of items) {
    if (matched.has(i.id)) for (const id of i.ancestorIds) kept.add(id);
    else if (i.ancestorIds.some((id) => matched.has(id))) kept.add(i.id);
  }
  return items.filter((i) => kept.has(i.id));
}

/**
 * 読み込み済みのタスクを行に並べる。最上位の下に子を order 順で置く。
 * 親が読み込まれていない子は出さない（日時を持つ子は親の範囲の内側にあるので、
 * 該当するのは、日時を持つ祖先が範囲の外にある日時なしの子だけ）。
 * モバイルの列もこの並び（親の列の右に子の列）を使う。
 */
export function buildGanttRows(
  allItems: readonly TaskItem[],
  options: GanttRowsOptions = {}
): GanttRow[] {
  const items = isSearching(options.search) ? filterBySearch(allItems, options.search) : allItems;
  const compareRoots = rootComparator(
    options.sort ?? { key: 'startAt', desc: false },
    options.statusOrder
  );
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

/**
 * まとめて削除の対象の ID。選択したタスク（行の表示順）から、祖先が選択に含まれるものを除く
 * （祖先の削除で配下として消えるため）。並びは渡された順のまま
 */
export function bulkDeleteTargetIds(
  selected: readonly Pick<TaskItem, 'id' | 'ancestorIds'>[]
): string[] {
  const selectedIds = new Set(selected.map((i) => i.id));
  return selected.filter((i) => !i.ancestorIds.some((id) => selectedIds.has(id))).map((i) => i.id);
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
    ? {
        start: format(jstDayOf(r.startAt), DATE_FORMAT),
        due: format(deadlineDayOf(r), DATE_FORMAT),
      }
    : {
        start: format(toJstWallClock(r.startAt), DATE_TIME_FORMAT),
        due: format(toJstWallClock(r.dueAt), DATE_TIME_FORMAT),
      };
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
