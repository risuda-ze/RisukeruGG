import type { TaskStatus } from '@/types/entities';
import type { Playbook } from '@/types/playbooks';
import type { TaskItem } from '@/types/taskItems';
import type { z } from 'zod';
import {
  applyTaskItemUpdateInputSchema,
  createTaskItemInputSchema,
  generateTaskItemsInputSchema,
  taskItemDatesInputSchema,
  updateTaskItemInputSchema,
  type ApplyTaskItemUpdateInput,
  type CreateTaskItemInput,
  type GenerateTaskItemsInput,
  type TaskItemDatesInput,
  type UpdateTaskItemInput,
} from '@/lib/validations/taskItems';
import {
  addDaysJst,
  contains,
  InvalidDatesError,
  normalizeDates,
  planWiden,
  rangeOf,
  sameRange,
  startOfDayJst,
  type DateRange,
} from '../dates';
import {
  TaskItemOperationError,
  type TaskItemContext,
  type TaskItemDraft,
  type TaskItemEventDraft,
  type TaskItemPatch,
  type TaskItemsPort,
  type TaskItemsTransaction,
} from './port';

/**
 * タスクの操作層。画面からの書き込みはすべてここを通す。
 * 各操作は「権限判定 → 読み込み → 計画 → 変更の記録 → commit」の順で、1 回の commit にまとめる。
 * 1 回の commit で書く記録には、同じ opId と 0 からの連番 seq を付ける。
 * 値が変わらない操作は commit しない。
 */

/** 1 つの最上位タスクの配下の上限。1 回の writeBatch（500 書き込み）に収めるため */
export const MAX_DESCENDANTS = 200;
/** 兄弟の order の間隔。最初の子は 1000 */
export const ORDER_STEP = 1000;
/** 操作層のエラー（TaskItemOperationError）でない保存の失敗に、画面が出す文言 */
export const SAVE_ERROR = '保存に失敗しました。時間をおいてもう一度お試しください';

/** 祖先を広げる前の確認。直近の親の変更前後を渡し、false なら何も保存しない */
export type ConfirmWiden = (change: {
  before: DateRange | null;
  after: DateRange;
}) => Promise<boolean>;

export interface OperationResult {
  committed: boolean;
}

/* ── 権限 ─────────────────────────────────────────────── */

/**
 * タスクの書き込みはメンバーと、操作者がいない操作（'system'）だけ。
 * スタッフができるのは canStaffChangeStatus の状態の変更だけ
 */
export function assertCanWriteTaskItems(ctx: TaskItemContext): void {
  if (ctx.role === 'member' || ctx.role === 'system') return;
  throw new TaskItemOperationError(
    'permission-denied',
    'タスクの作成・編集・削除はメンバーのみ行えます'
  );
}

/** スタッフが状態を変えられるのは、自分が担当者で子を持たないタスクだけ。画面と操作層が同じ判定を使う */
export function canStaffChangeStatus(
  ctx: Pick<TaskItemContext, 'actorId' | 'role'>,
  item: Pick<TaskItem, 'assigneeId'>,
  hasChildren: boolean
): boolean {
  // 操作者がいない文脈（actorId が null）は、担当者なしのタスクと一致させない
  return (
    ctx.role === 'staff' && ctx.actorId !== null && item.assigneeId === ctx.actorId && !hasChildren
  );
}

/* ── 内部ヘルパー ─────────────────────────────────────── */

/** commit 前の 1 操作分の変更。記録の opId・seq は commitPlan が付ける */
type PlannedEvent = Omit<TaskItemEventDraft, 'opId' | 'seq'>;
type Plan = Omit<TaskItemsTransaction, 'events'> & { events: PlannedEvent[] };

function newTx(ctx: TaskItemContext): Plan {
  // 操作者がいない操作の最終更新者は、Discord 由来なら 'discord-bot'、それ以外は 'system'
  const actor = ctx.actorId ?? (ctx.source === 'discord' ? 'discord-bot' : 'system');
  return { actor, creates: [], patches: [], deletes: [], events: [] };
}

/** 記録に同じ opId と、積んだ順の seq を付けて commit する。操作の対象の記録を最初に積むこと */
async function commitPlan(port: TaskItemsPort, ctx: TaskItemContext, plan: Plan): Promise<void> {
  const opId = port.newId();
  await port.commit(ctx.teamId, {
    ...plan,
    events: plan.events.map((e, seq) => ({ ...e, opId, seq })),
  });
}

function rootIdOf(item: Pick<TaskItem, 'id' | 'ancestorIds'>): string {
  return item.ancestorIds[0] ?? item.id;
}

function event(
  ctx: TaskItemContext,
  item: Pick<TaskItem, 'id' | 'ancestorIds'>,
  type: TaskItemEventDraft['type'],
  before: unknown,
  after: unknown
): PlannedEvent {
  return {
    itemId: item.id,
    rootId: rootIdOf(item),
    type,
    before,
    after,
    actorId: ctx.actorId,
    source: ctx.source,
  };
}

function datesFields(r: DateRange | null) {
  return { startAt: r?.startAt ?? null, dueAt: r?.dueAt ?? null, allDay: r?.allDay ?? false };
}

async function loadOrThrow(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  id: string
): Promise<TaskItem> {
  const item = await port.getItem(ctx.teamId, id);
  if (!item) throw new TaskItemOperationError('not-found', 'タスクが見つかりません');
  return item;
}

/** 祖先を直近の親から最上位の順で読む */
async function loadAncestors(port: TaskItemsPort, ctx: TaskItemContext, ancestorIds: string[]) {
  const items = await port.getItems(ctx.teamId, ancestorIds);
  return [...items].reverse();
}

/** 入力を Zod で検証する。不正なら invalid-argument */
function validate<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const r = schema.safeParse(input);
  if (!r.success) {
    throw new TaskItemOperationError(
      'invalid-argument',
      r.error.issues[0]?.message ?? '入力が不正です'
    );
  }
  return r.data;
}

function toRange(input: TaskItemDatesInput): DateRange | null {
  try {
    return normalizeDates(validate(taskItemDatesInputSchema, input));
  } catch (e) {
    if (e instanceof InvalidDatesError)
      throw new TaskItemOperationError('invalid-dates', e.message);
    throw e;
  }
}

/** 兄弟の末尾の order。兄弟がいなければ ORDER_STEP */
async function nextChildOrder(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  parentId: string
): Promise<number> {
  const siblings = await port.listChildren(ctx.teamId, parentId);
  return siblings.reduce((m, s) => Math.max(m, s.order), 0) + ORDER_STEP;
}

async function assertWithinLimit(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  rootId: string,
  adding: number
): Promise<void> {
  const count = await port.countDescendants(ctx.teamId, rootId);
  if (count + adding > MAX_DESCENDANTS) {
    throw new TaskItemOperationError(
      'limit-exceeded',
      `1 つの最上位タスクの配下は ${MAX_DESCENDANTS} 件までです`
    );
  }
}

/**
 * 子の範囲に合わせて祖先を広げる変更を積む。広げる祖先があれば確認し、キャンセルなら false。
 * ancestors は直近の親から最上位の順。
 */
async function applyWiden(
  tx: Plan,
  ctx: TaskItemContext,
  ancestors: TaskItem[],
  range: DateRange,
  confirm: ConfirmWiden | undefined
): Promise<boolean> {
  const changes = planWiden(ancestors, range);
  if (changes.length === 0) return true;
  if (confirm && !(await confirm({ before: changes[0].before, after: changes[0].after })))
    return false;
  for (const c of changes) {
    const a = ancestors.find((x) => x.id === c.id);
    if (!a) throw new Error(`planWiden が祖先にないタスク ${c.id} を返しました`);
    tx.patches.push({ id: c.id, patch: datesFields(c.after) });
    tx.events.push(event(ctx, a, 'item.dates_changed', c.before, c.after));
  }
  return true;
}

/* ── 作成 ─────────────────────────────────────────────── */

/** 状態の先頭（order 最小） */
function firstStatusId(statuses: readonly TaskStatus[]): string {
  const first = [...statuses].sort((a, b) => a.order - b.order)[0] as TaskStatus | undefined;
  if (!first) throw new TaskItemOperationError('invalid-argument', '状態が 1 つもありません');
  return first.id;
}

/**
 * タスクを作成する。状態は input.columnId（チームの状態にあるとき）か、先頭の状態。
 * 親を指定すると、その子の末尾に入る。
 * 日時が親からはみ出す場合は祖先を広げる（confirm がキャンセルなら作らない）。
 */
export async function createTaskItem(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  rawInput: CreateTaskItemInput,
  statuses: readonly TaskStatus[],
  confirm?: ConfirmWiden
): Promise<OperationResult & { id: string | null }> {
  assertCanWriteTaskItems(ctx);
  const input = validate(createTaskItemInputSchema, rawInput);
  const range = toRange(input.dates);
  const parent = input.parentId ? await loadOrThrow(port, ctx, input.parentId) : null;
  const id = port.newId();
  const tx = newTx(ctx);

  let ancestorIds: string[] = [];
  let order = 0;
  if (parent) {
    ancestorIds = [...parent.ancestorIds, parent.id];
    await assertWithinLimit(port, ctx, rootIdOf(parent), 1);
    order = await nextChildOrder(port, ctx, parent.id);
  }
  const draft: TaskItemDraft = {
    id,
    title: input.title,
    columnId: statuses.find((s) => s.id === input.columnId)?.id ?? firstStatusId(statuses),
    categoryId: input.categoryId,
    description: input.description,
    assigneeId: input.assigneeId,
    ...datesFields(range),
    parentId: parent?.id ?? null,
    ancestorIds,
    order,
    playbookId: null,
    playbookVersion: null,
    linkedScheduleId: null,
  };
  tx.creates.push(draft);
  tx.events.push(event(ctx, draft, 'item.created', null, { title: draft.title }));

  if (parent && range) {
    const ancestors = [parent, ...(await loadAncestors(port, ctx, parent.ancestorIds))];
    if (!(await applyWiden(tx, ctx, ancestors, range, confirm)))
      return { committed: false, id: null };
  }
  await commitPlan(port, ctx, tx);
  return { committed: true, id };
}

/* ── 編集 ─────────────────────────────────────────────── */

/** タイトル・カテゴリ・担当者・説明を更新する。説明の変更は記録しない */
export async function updateTaskItem(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  id: string,
  rawInput: UpdateTaskItemInput
): Promise<OperationResult> {
  assertCanWriteTaskItems(ctx);
  const input = validate(updateTaskItemInputSchema, rawInput);
  const item = await loadOrThrow(port, ctx, id);
  const tx = newTx(ctx);
  planFields(tx, ctx, item, input);
  if (tx.patches.length === 0) return { committed: false };
  await commitPlan(port, ctx, tx);
  return { committed: true };
}

/** タイトル・カテゴリ・担当者・説明のうち、値が変わる項目の更新と記録を積む */
function planFields(
  tx: Plan,
  ctx: TaskItemContext,
  item: TaskItem,
  input: UpdateTaskItemInput
): void {
  const patch: TaskItemPatch = {};
  const fields = [
    ['title', 'item.title_changed'],
    ['categoryId', 'item.category_changed'],
    ['assigneeId', 'item.assignee_changed'],
    ['description', null],
  ] as const;
  for (const [key, type] of fields) {
    const next = input[key];
    if (next === undefined || next === item[key]) continue;
    Object.assign(patch, { [key]: next });
    if (type) tx.events.push(event(ctx, item, type, item[key], next));
  }
  if (Object.keys(patch).length > 0) tx.patches.push({ id: item.id, patch });
}

/**
 * 日時を変更する。子より狭くする変更と、日時を持つ子がいるタスクを空にする変更は保存しない。
 * 親からはみ出す場合は祖先を広げる（confirm がキャンセルなら保存しない）。
 */
export async function updateTaskItemDates(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  id: string,
  input: TaskItemDatesInput,
  confirm?: ConfirmWiden
): Promise<OperationResult> {
  assertCanWriteTaskItems(ctx);
  const item = await loadOrThrow(port, ctx, id);
  const tx = newTx(ctx);
  if (!(await planDates(port, tx, ctx, item, toRange(input), confirm))) return { committed: false };
  if (tx.patches.length === 0) return { committed: false };
  await commitPlan(port, ctx, tx);
  return { committed: true };
}

/**
 * 日時の変更と、広げる祖先の更新・記録を積む。値が変わらなければ何も積まない。
 * 祖先を広げる確認がキャンセルなら false。
 */
async function planDates(
  port: TaskItemsPort,
  tx: Plan,
  ctx: TaskItemContext,
  item: TaskItem,
  range: DateRange | null,
  confirm: ConfirmWiden | undefined
): Promise<boolean> {
  const id = item.id;
  if (sameRange(rangeOf(item), range)) return true;

  const datedChildren = (await port.listChildren(ctx.teamId, id))
    .map(rangeOf)
    .filter((r): r is DateRange => r !== null);
  if (datedChildren.length > 0) {
    if (!range) {
      throw new TaskItemOperationError(
        'invalid-dates',
        '日時を持つ子タスクがあるため、日時を空にできません'
      );
    }
    if (!datedChildren.every((c) => contains(range, c))) {
      throw new TaskItemOperationError('invalid-dates', '子タスクの日時より狭くできません');
    }
  }

  tx.patches.push({ id, patch: datesFields(range) });
  tx.events.push(event(ctx, item, 'item.dates_changed', rangeOf(item), range));
  if (range && item.ancestorIds.length > 0) {
    const ancestors = await loadAncestors(port, ctx, item.ancestorIds);
    return applyWiden(tx, ctx, ancestors, range, confirm);
  }
  return true;
}

/**
 * 状態を変更する。配下全員も同じ状態にする。記録は対象の 1 件だけ。
 * スタッフは、自分が担当者で子を持たないタスクだけ変更できる。
 */
export async function changeTaskItemStatus(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  id: string,
  columnId: string
): Promise<OperationResult> {
  // スタッフの可否はタスクを読んでから決まる
  if (ctx.role !== 'staff') assertCanWriteTaskItems(ctx);
  const item = await loadOrThrow(port, ctx, id);
  if (ctx.role === 'staff') {
    const hasChildren = (await port.countDescendants(ctx.teamId, id)) > 0;
    if (!canStaffChangeStatus(ctx, item, hasChildren)) {
      throw new TaskItemOperationError(
        'permission-denied',
        'スタッフが状態を変更できるのは、自分が担当者で子タスクのないタスクだけです'
      );
    }
  }
  const tx = newTx(ctx);
  await planStatus(port, tx, ctx, item, columnId);
  if (tx.patches.length === 0) return { committed: false };
  await commitPlan(port, ctx, tx);
  return { committed: true };
}

/** 対象と配下のうち、状態が変わるタスクの更新と、対象の記録 1 件を積む。全員が同じ状態なら何も積まない */
async function planStatus(
  port: TaskItemsPort,
  tx: Plan,
  ctx: TaskItemContext,
  item: TaskItem,
  columnId: string
): Promise<void> {
  const descendants = await port.listDescendants(ctx.teamId, item.id);
  const targets = [item, ...descendants].filter((t) => t.columnId !== columnId);
  if (targets.length === 0) return;
  for (const t of targets) tx.patches.push({ id: t.id, patch: { columnId } });
  tx.events.push(
    event(ctx, item, 'item.status_changed', item.columnId, {
      columnId,
      descendantCount: descendants.length,
    })
  );
}

/**
 * タイトル・説明・カテゴリ・担当者・日時・状態を 1 回の commit でまとめて変える。
 * 検証・権限・計画は updateTaskItem・updateTaskItemDates・changeTaskItemStatus と同じ。
 * どれか 1 つでも検証に失敗するか、祖先を広げる確認がキャンセルなら、何も保存しない。
 * 記録は項目ごとに 1 件で、対象の記録を先に、広がった祖先の記録を最後に積む。
 */
export async function applyTaskItemUpdate(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  id: string,
  rawInput: ApplyTaskItemUpdateInput,
  confirm?: ConfirmWiden
): Promise<OperationResult> {
  assertCanWriteTaskItems(ctx);
  const input = validate(applyTaskItemUpdateInputSchema, rawInput);
  const range = input.dates === undefined ? undefined : toRange(input.dates);
  const item = await loadOrThrow(port, ctx, id);
  const tx = newTx(ctx);
  planFields(tx, ctx, item, input);
  if (input.columnId !== undefined) await planStatus(port, tx, ctx, item, input.columnId);
  if (range !== undefined && !(await planDates(port, tx, ctx, item, range, confirm)))
    return { committed: false };
  if (tx.patches.length === 0) return { committed: false };
  await commitPlan(port, ctx, tx);
  return { committed: true };
}

/**
 * 親を付け替える。null なら最上位へ戻す。自分と自分の配下は親に選べない。
 * 付け替え先の子の末尾に入る。日時が新しい親からはみ出す場合は広げる（元の親は変えない）。
 */
export async function moveTaskItem(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  id: string,
  newParentId: string | null,
  confirm?: ConfirmWiden
): Promise<OperationResult> {
  assertCanWriteTaskItems(ctx);
  const item = await loadOrThrow(port, ctx, id);
  if (item.parentId === newParentId) return { committed: false };
  const descendants = await port.listDescendants(ctx.teamId, id);
  if (newParentId === id || descendants.some((d) => d.id === newParentId)) {
    throw new TaskItemOperationError('invalid-argument', '自分と自分の配下は親に選べません');
  }
  const parent = newParentId ? await loadOrThrow(port, ctx, newParentId) : null;

  const newAncestorIds = parent ? [...parent.ancestorIds, parent.id] : [];
  const newRootId = newAncestorIds[0] ?? id;
  if (newRootId !== id && newRootId !== rootIdOf(item)) {
    await assertWithinLimit(port, ctx, newRootId, 1 + descendants.length);
  }
  const order = parent ? await nextChildOrder(port, ctx, parent.id) : 0;

  const tx = newTx(ctx);
  tx.patches.push({ id, patch: { parentId: newParentId, ancestorIds: newAncestorIds, order } });
  for (const d of descendants) {
    const below = d.ancestorIds.slice(d.ancestorIds.indexOf(id));
    tx.patches.push({ id: d.id, patch: { ancestorIds: [...newAncestorIds, ...below] } });
  }
  const moved = { id, ancestorIds: newAncestorIds };
  tx.events.push(
    event(
      ctx,
      moved,
      'item.parent_changed',
      { parentId: item.parentId },
      {
        parentId: newParentId,
        descendantCount: descendants.length,
      }
    )
  );

  const range = rangeOf(item);
  if (parent && range) {
    const ancestors = [parent, ...(await loadAncestors(port, ctx, parent.ancestorIds))];
    if (!(await applyWiden(tx, ctx, ancestors, range, confirm))) return { committed: false };
  }
  await commitPlan(port, ctx, tx);
  return { committed: true };
}

/** 配下ごと削除する。変更の記録は残し、対象の item.removed を 1 件追記する */
export async function deleteTaskItem(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  id: string
): Promise<OperationResult> {
  assertCanWriteTaskItems(ctx);
  const item = await loadOrThrow(port, ctx, id);
  const descendants = await port.listDescendants(ctx.teamId, id);
  const tx = newTx(ctx);
  tx.deletes.push(id, ...descendants.map((d) => d.id));
  tx.events.push(
    event(ctx, item, 'item.removed', { title: item.title }, { descendantCount: descendants.length })
  );
  await commitPlan(port, ctx, tx);
  return { committed: true };
}

/**
 * 複数のタスクを、渡された順に 1 件ずつ deleteTaskItem で削除する（対象 1 件が 1 操作）。
 * すでに無い対象は削除済みとして次へ進む。それ以外の失敗はそこで止めて投げ、前の分は取り消さない
 */
export async function deleteTaskItems(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  ids: readonly string[]
): Promise<void> {
  assertCanWriteTaskItems(ctx);
  for (const id of ids) {
    try {
      await deleteTaskItem(port, ctx, id);
    } catch (e) {
      if (!(e instanceof TaskItemOperationError && e.code === 'not-found')) throw e;
    }
  }
}

/* ── 進め方から生成 ───────────────────────────────────── */

/**
 * 進め方から親と子を終日で生成する。基準は親の締切日。
 * 子の締切日は「親の締切日 −（leadDays − 最小の leadDays）日」、開始は「締切日 −（所要日数 − 1）日」。
 * 既定の担当が所属者でなければ、既定カテゴリが存在しなければ null にする。
 */
export async function generateTaskItemsFromPlaybook(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  rawInput: GenerateTaskItemsInput,
  playbook: Playbook,
  statuses: readonly TaskStatus[],
  memberIds: readonly string[],
  categoryIds: readonly string[]
): Promise<{ parentId: string; childIds: string[] }> {
  assertCanWriteTaskItems(ctx);
  const input = validate(generateTaskItemsInputSchema, rawInput);
  if (playbook.steps.length === 0) {
    throw new TaskItemOperationError('invalid-argument', '工程のない進め方からは生成できません');
  }
  const columnId = firstStatusId(statuses);
  const dueDay = startOfDayJst(input.dueDate);
  const minLead = Math.min(...playbook.steps.map((s) => s.leadDays));
  const parentId = port.newId();
  const base = {
    columnId,
    description: null,
    allDay: true,
    linkedScheduleId: null,
  };

  const children = playbook.steps.map((s, i) => {
    const childDueDay = addDaysJst(dueDay, -(s.leadDays - minLead));
    return {
      ...base,
      id: port.newId(),
      title: s.title,
      categoryId:
        s.defaultCategoryId && categoryIds.includes(s.defaultCategoryId)
          ? s.defaultCategoryId
          : null,
      assigneeId:
        s.defaultAssigneeId && memberIds.includes(s.defaultAssigneeId) ? s.defaultAssigneeId : null,
      startAt: addDaysJst(childDueDay, -((s.durationDays ?? 1) - 1)),
      dueAt: addDaysJst(childDueDay, 1),
      parentId,
      ancestorIds: [parentId],
      order: (i + 1) * ORDER_STEP,
      playbookId: null,
      playbookVersion: null,
    } satisfies TaskItemDraft;
  });
  const parent: TaskItemDraft = {
    ...base,
    id: parentId,
    title: input.title,
    categoryId: null,
    assigneeId: null,
    startAt: new Date(Math.min(...children.map((c) => c.startAt.getTime()))),
    dueAt: addDaysJst(dueDay, 1),
    parentId: null,
    ancestorIds: [],
    order: 0,
    playbookId: playbook.id,
    playbookVersion: playbook.version,
  };

  const tx = newTx(ctx);
  tx.creates.push(parent, ...children);
  tx.events.push(
    event(ctx, parent, 'item.created', null, {
      title: parent.title,
      playbookId: playbook.id,
      childCount: children.length,
    })
  );
  await commitPlan(port, ctx, tx);
  return { parentId, childIds: children.map((c) => c.id) };
}

export { TaskItemOperationError, type TaskItemContext, type TaskItemsPort } from './port';
