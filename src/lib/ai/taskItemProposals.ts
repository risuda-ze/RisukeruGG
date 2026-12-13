import type { Category, TaskStatus, TeamMember } from '@/types/entities';
import type { TaskItem } from '@/types/taskItems';
import { toJstDateString } from '@/lib/googleCalendar/export';
import { rangeOf, startOfDayJst } from '@/lib/taskItems/dates';
import { doneStatusIds, sortByDue } from '@/lib/taskItems/list';
import {
  applyTaskItemUpdate,
  createTaskItem,
  TaskItemOperationError,
  type TaskItemContext,
  type TaskItemsPort,
} from '@/lib/taskItems/operations';
import type { ApplyTaskItemUpdateInput, TaskItemDatesInput } from '@/lib/validations/taskItems';

/**
 * AI 相談と新タスクの対応。コンテキストに入れるタスクの選び方と、提案 task / task_update の登録。
 * 登録は操作層を通すので、権限・検証・変更の記録は画面と同じになる。
 * サーバー（Discord）でも使うため、日付の解釈と締切の日は実行環境の時刻帯に依らず JST で決める。
 */

/** コンテキストに入れるタスクの上限 */
export const AI_TASK_CONTEXT_LIMIT = 30;

export interface AiTaskLookups {
  statuses: readonly TaskStatus[];
  members: ReadonlyArray<Pick<TeamMember, 'userId' | 'displayName'>>;
  categories: ReadonlyArray<Pick<Category, 'id' | 'name'>>;
}

/** AI に渡すタスク 1 件。parentTitle は最上位タスクのタイトルで、子のときだけ入る */
export interface AiTaskSummary {
  id: string;
  title: string;
  parentTitle: string | null;
  columnName: string | null;
  assigneeName: string | null;
  /** 締切の日（yyyy/MM/dd） */
  dueDate: string | null;
  description: string | null;
  categoryName: string | null;
}

export function toAiTaskSummary(
  item: TaskItem,
  lookups: AiTaskLookups,
  rootTitles: ReadonlyMap<string, string>
): AiTaskSummary {
  const rootId = item.ancestorIds[0];
  // 締切の日は dueAt の時刻を含まない日（lastDayOf と同じ規則）を JST で数える
  const r = rangeOf(item);
  const last = !r
    ? null
    : r.startAt.getTime() === r.dueAt.getTime()
      ? r.startAt
      : new Date(r.dueAt.getTime() - 1);
  return {
    id: item.id,
    title: item.title,
    parentTitle: rootId ? (rootTitles.get(rootId) ?? null) : null,
    columnName: lookups.statuses.find((s) => s.id === item.columnId)?.name ?? null,
    assigneeName: lookups.members.find((m) => m.userId === item.assigneeId)?.displayName ?? null,
    dueDate: last ? toJstDateString(last).replaceAll('-', '/') : null,
    description: item.description,
    categoryName: lookups.categories.find((c) => c.id === item.categoryId)?.name ?? null,
  };
}

/** 未完了のタスクを、締切の早い順に上限まで */
export function buildAiTaskContext(
  items: readonly TaskItem[],
  lookups: AiTaskLookups,
  rootTitles: ReadonlyMap<string, string>
): AiTaskSummary[] {
  const doneIds = doneStatusIds(lookups.statuses);
  return sortByDue(items.filter((i) => !doneIds.has(i.columnId)))
    .slice(0, AI_TASK_CONTEXT_LIMIT)
    .map((i) => toAiTaskSummary(i, lookups, rootTitles));
}

/* ── 提案の登録 ───────────────────────────────────────── */

export interface TaskProposalInput {
  title?: string;
  description?: string;
  /** 締切の日（YYYY-MM-DD） */
  dueDate?: string;
  assigneeName?: string;
  columnName?: string;
}

export interface TaskUpdateProposalInput {
  taskId?: string;
  changes?: {
    title?: string;
    description?: string | null;
    dueDate?: string | null;
    assigneeName?: string | null;
    columnName?: string;
    categoryName?: string | null;
  };
}

/** 状態名から ID。名前が一致するか、名前を含む状態のうち、並びで先のもの。見つからなければ undefined */
function resolveStatusId(statuses: readonly TaskStatus[], name: string | undefined) {
  if (!name) return undefined;
  return statuses.find((s) => s.name === name || s.name.includes(name))?.id;
}

function resolveMemberId(lookups: AiTaskLookups, name: string | undefined) {
  return lookups.members.find((m) => m.displayName === name)?.userId;
}

/**
 * 締切の日を変える日時の入力。開始は変えず、開始が新しい締切より後なら開始も同じ日にする。
 * 日時がなかったタスクはその日の終日、null なら日時を外す。時刻ありは締切の時刻を保つ
 */
export function datesForDueDay(
  item: Pick<TaskItem, 'startAt' | 'dueAt' | 'allDay'>,
  day: Date | null
): TaskItemDatesInput {
  if (!day) return { startAt: null, dueAt: null, allDay: false };
  const r = rangeOf(item);
  if (!r) return { startAt: day, dueAt: day, allDay: true };
  if (r.allDay) {
    // 終日の入力は日付で渡す（startAt は開始日の 00:00）
    return { startAt: r.startAt > day ? day : r.startAt, dueAt: day, allDay: true };
  }
  // 締切の JST の時刻を保つ
  const due = new Date(day.getTime() + (r.dueAt.getTime() - startOfDayJst(r.dueAt).getTime()));
  return { startAt: r.startAt > due ? day : r.startAt, dueAt: due, allDay: false };
}

/**
 * 提案の日付（YYYY-MM-DD）を、その日の JST の 00:00 にする。
 * 日付だけの文字列は UTC の 00:00（JST の同じ日の 09:00）として読まれるため、実行環境の時刻帯に依らない
 */
function parseDueDay(value: string): Date {
  return startOfDayJst(new Date(value));
}

/** 提案 task を単発タスクとして作る。担当・状態は名前で解決し、見つからなければ担当なし・先頭の状態 */
export function registerTaskProposal(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  p: TaskProposalInput,
  lookups: AiTaskLookups
) {
  const day = p.dueDate ? parseDueDay(p.dueDate) : null;
  return createTaskItem(
    port,
    ctx,
    {
      title: p.title ?? '',
      parentId: null,
      categoryId: null,
      assigneeId: resolveMemberId(lookups, p.assigneeName) ?? null,
      description: p.description ?? null,
      dates: day
        ? { startAt: day, dueAt: day, allDay: true }
        : { startAt: null, dueAt: null, allDay: false },
      columnId: resolveStatusId(lookups.statuses, p.columnName),
    },
    lookups.statuses
  );
}

/**
 * 提案 task_update を 1 回の保存で反映する。名前が見つからない項目は変えない。
 * 親からはみ出す日時は、確認なしで親を広げる
 */
export async function registerTaskUpdateProposal(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  p: TaskUpdateProposalInput,
  lookups: AiTaskLookups
) {
  const item = p.taskId ? await port.getItem(ctx.teamId, p.taskId) : null;
  if (!item) throw new TaskItemOperationError('not-found', '更新対象のタスクが見つかりません');
  const c = p.changes ?? {};
  const input: ApplyTaskItemUpdateInput = {};
  if (c.title !== undefined) input.title = c.title;
  // null は「値を外す」操作（説明・担当・カテゴリ・日時）
  if (c.description !== undefined) input.description = c.description;
  if (c.assigneeName !== undefined) {
    const id = c.assigneeName === null ? null : resolveMemberId(lookups, c.assigneeName);
    if (id !== undefined) input.assigneeId = id;
  }
  if (c.categoryName !== undefined) {
    const id =
      c.categoryName === null
        ? null
        : lookups.categories.find((cat) => cat.name === c.categoryName)?.id;
    if (id !== undefined) input.categoryId = id;
  }
  const columnId = resolveStatusId(lookups.statuses, c.columnName);
  if (columnId) input.columnId = columnId;
  if (c.dueDate !== undefined) {
    input.dates = datesForDueDay(item, c.dueDate === null ? null : parseDueDay(c.dueDate));
  }
  if (Object.keys(input).length === 0) {
    throw new TaskItemOperationError('invalid-argument', '更新できる変更内容がありません');
  }
  return applyTaskItemUpdate(port, ctx, item.id, input);
}
