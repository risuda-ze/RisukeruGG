import { HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../lib/admin';
import { SYSTEM_ACTOR, createdFields, updatedFields } from '../lib/audit';

/**
 * 動画依頼の Functions が使う、新タスク（teams/{teamId}/taskItems）への書き込み。
 * Functions はアプリ側の操作層（src/lib/taskItems/operations）を import できないため、同じ規則をここに持つ。
 * - 状態の変更は対象と配下に及び、記録は対象の 1 件だけ
 * - 1 つのタスクへの 1 回の変更で書く記録には、同じ opId と 0 からの連番 seq を付ける
 * - 値が変わらない変更は書かない
 * 親を広げる・子より狭くしない処理は持たない。親か子が付いたタスクの日時は変えない。
 *
 * Firestore のトランザクションは書き込みの後に読み込めないため、読み込み（plan〜）と書き込み（返り値の関数）を分ける。
 * 呼び出し側は、すべての読み込みを済ませてから、返り値の関数を呼ぶ。
 */

type Tx = FirebaseFirestore.Transaction;
type Row = FirebaseFirestore.DocumentData;

/** 変更の主体。actorId が null の変更（トリガー）の最終更新者は 'system' */
export interface TaskItemActor {
  actorId: string | null;
  source: 'web' | 'system';
}

export const SYSTEM_TASK_ITEM_ACTOR: TaskItemActor = { actorId: null, source: 'system' };

interface DateRange {
  startAt: Date;
  dueAt: Date;
  allDay: true;
}

type PlannedEvent = { type: string; before: unknown; after: unknown };

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function items(teamId: string) {
  return db.collection(`teams/${teamId}/taskItems`);
}

/** その日時を含む JST の日の 00:00（Functions の実行環境は UTC のため、ローカル時刻を使わない） */
function jstDayStart(d: Date): Date {
  return new Date(Math.floor((d.getTime() + JST_OFFSET_MS) / DAY_MS) * DAY_MS - JST_OFFSET_MS);
}

/** 動画依頼のタスクの日時。終日で、開始は編集開始日（無ければ完パケ納期の日）、締切は完パケ納期の日の翌日 00:00 */
export function videoTaskDates(startAt: Date | null, finalPackageDueAt: Date): DateRange {
  return {
    startAt: jstDayStart(startAt ?? finalPackageDueAt),
    dueAt: new Date(jstDayStart(finalPackageDueAt).getTime() + DAY_MS),
    allDay: true,
  };
}

function millis(v: unknown): number | null {
  if (v instanceof Date) return v.getTime();
  const t = v as { toMillis?: unknown } | null | undefined;
  return typeof t?.toMillis === 'function' ? (t as { toMillis: () => number }).toMillis() : null;
}

function rootIdOf(id: string, item: Row): string {
  return (item.ancestorIds as string[] | undefined)?.[0] ?? id;
}

/** 1 つのタスクへの 1 回の変更の記録を、同じ opId と積んだ順の seq で書く */
export function writeEvents(
  tx: Tx,
  teamId: string,
  itemId: string,
  rootId: string,
  actor: TaskItemActor,
  events: PlannedEvent[]
): void {
  const collection = db.collection(`teams/${teamId}/taskItemEvents`);
  const opId = collection.doc().id;
  events.forEach((e, seq) =>
    tx.set(collection.doc(), {
      itemId,
      rootId,
      ...e,
      actorId: actor.actorId,
      source: actor.source,
      opId,
      seq,
      createdAt: FieldValue.serverTimestamp(),
    })
  );
}

async function getOrThrow(tx: Tx, teamId: string, itemId: string): Promise<Row> {
  const item = (await tx.get(items(teamId).doc(itemId))).data();
  if (!item) throw new HttpsError('not-found', '対応するタスクが見つかりません');
  return item;
}

/** 動画依頼のタスクを単発タスクとして作り、item.created を記録する。読み込みはしない */
export function createVideoTaskItem(
  tx: Tx,
  teamId: string,
  itemId: string,
  uid: string,
  fields: {
    title: string;
    columnId: string;
    description: string | null;
    dates: DateRange;
    videoRequestId: string | null;
    thumbnailRequestId: string | null;
  }
): void {
  const { dates, ...rest } = fields;
  tx.set(items(teamId).doc(itemId), {
    ...rest,
    ...dates,
    categoryId: null,
    assigneeId: null,
    parentId: null,
    ancestorIds: [],
    order: 0,
    playbookId: null,
    playbookVersion: null,
    linkedScheduleId: null,
    ...createdFields(uid),
  });
  writeEvents(tx, teamId, itemId, itemId, { actorId: uid, source: 'web' }, [
    { type: 'item.created', before: null, after: { title: fields.title } },
  ]);
}

/**
 * 状態の変更を計画する。対象と配下のうち状態が変わるタスクを更新し、対象の item.status_changed を 1 件記録する。
 * 対象のタスクが無ければ not-found。返り値の関数が書き込む。
 */
export async function planTaskItemStatusChange(
  tx: Tx,
  teamId: string,
  itemId: string,
  columnId: string,
  actor: TaskItemActor
): Promise<() => void> {
  const item = await getOrThrow(tx, teamId, itemId);
  const descendants = (await tx.get(items(teamId).where('ancestorIds', 'array-contains', itemId)))
    .docs;
  const targets = [
    ...(item.columnId !== columnId ? [itemId] : []),
    ...descendants.filter((d) => d.get('columnId') !== columnId).map((d) => d.id),
  ];
  return () => {
    if (targets.length === 0) return;
    const fields = { columnId, ...updatedFields(actor.actorId ?? SYSTEM_ACTOR) };
    for (const id of targets) tx.update(items(teamId).doc(id), fields);
    writeEvents(tx, teamId, itemId, rootIdOf(itemId, item), actor, [
      {
        type: 'item.status_changed',
        before: item.columnId,
        after: { columnId, descendantCount: descendants.length },
      },
    ]);
  };
}

/**
 * 依頼の編集に合わせたタスクの変更を計画する。タイトル・説明（指定時）は常に、日時は親も子も持たないときだけ変える。
 * 記録は変わった項目ごと（説明は記録しない）。対象のタスクが無ければ not-found。返り値の関数が書き込む。
 */
export async function planVideoTaskItemEdit(
  tx: Tx,
  teamId: string,
  itemId: string,
  input: { title: string; description?: string | null; dates: DateRange },
  actor: TaskItemActor
): Promise<() => void> {
  const item = await getOrThrow(tx, teamId, itemId);
  const hasChild = !(await tx.get(items(teamId).where('parentId', '==', itemId).limit(1))).empty;
  const patch: Row = {};
  const events: PlannedEvent[] = [];
  if (item.title !== input.title) {
    patch.title = input.title;
    events.push({ type: 'item.title_changed', before: item.title, after: input.title });
  }
  if (input.description !== undefined && (item.description ?? null) !== input.description)
    patch.description = input.description;
  const sameDates =
    millis(item.startAt) === input.dates.startAt.getTime() &&
    millis(item.dueAt) === input.dates.dueAt.getTime() &&
    item.allDay === true;
  if (!item.parentId && !hasChild && !sameDates) {
    Object.assign(patch, input.dates);
    events.push({
      type: 'item.dates_changed',
      before:
        item.startAt && item.dueAt
          ? { startAt: item.startAt, dueAt: item.dueAt, allDay: item.allDay === true }
          : null,
      after: input.dates,
    });
  }
  return () => {
    if (Object.keys(patch).length === 0) return;
    tx.update(items(teamId).doc(itemId), {
      ...patch,
      ...updatedFields(actor.actorId ?? SYSTEM_ACTOR),
    });
    if (events.length > 0) writeEvents(tx, teamId, itemId, rootIdOf(itemId, item), actor, events);
  };
}
