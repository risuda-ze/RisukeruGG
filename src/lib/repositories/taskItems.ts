import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type FirestoreError,
  type Query,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '@/lib/firebase/client';
import { createdFields, updatedFields } from '@/lib/firebase/audit';
import type { EventSource } from '@/types/briefs';
import type { TaskItem, TaskItemEvent, TaskItemEventType } from '@/types/taskItems';
import type { TaskItemsPort, TaskItemsTransaction } from '@/lib/taskItems/operations/port';

/* ── 変換 ─────────────────────────────────────────────── */

function isTimestampLike(v: unknown): v is { toDate: () => Date } {
  return (
    typeof v === 'object' && v !== null && typeof (v as { toDate?: unknown }).toDate === 'function'
  );
}

function toDateOrNull(v: unknown): Date | null {
  return isTimestampLike(v) ? v.toDate() : null;
}

/** 変更の記録の before / after に入った Timestamp を Date に戻す（1 段のオブジェクトまで） */
function unwrapDates(v: unknown): unknown {
  if (isTimestampLike(v)) return v.toDate();
  if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, isTimestampLike(x) ? x.toDate() : x])
    );
  }
  return v;
}

export function toTaskItem(id: string, data: Record<string, unknown>): TaskItem {
  return {
    id,
    title: data.title as string,
    columnId: data.columnId as string,
    categoryId: (data.categoryId as string | null | undefined) ?? null,
    description: (data.description as string | null | undefined) ?? null,
    assigneeId: (data.assigneeId as string | null | undefined) ?? null,
    startAt: toDateOrNull(data.startAt),
    dueAt: toDateOrNull(data.dueAt),
    allDay: data.allDay === true,
    parentId: (data.parentId as string | null | undefined) ?? null,
    ancestorIds: (data.ancestorIds as string[] | undefined) ?? [],
    order: (data.order as number | undefined) ?? 0,
    playbookId: (data.playbookId as string | null | undefined) ?? null,
    playbookVersion: (data.playbookVersion as number | null | undefined) ?? null,
    linkedScheduleId: (data.linkedScheduleId as string | null | undefined) ?? null,
    createdBy: data.createdBy as string,
    updatedBy: data.updatedBy as string,
    createdAt: toDateOrNull(data.createdAt) ?? new Date(0),
    updatedAt: toDateOrNull(data.updatedAt) ?? new Date(0),
  };
}

export function toTaskItemEvent(id: string, data: Record<string, unknown>): TaskItemEvent {
  return {
    id,
    itemId: data.itemId as string,
    rootId: data.rootId as string,
    type: data.type as TaskItemEventType,
    before: unwrapDates(data.before ?? null),
    after: unwrapDates(data.after ?? null),
    actorId: (data.actorId as string | null | undefined) ?? null,
    source: (data.source as EventSource | undefined) ?? 'web',
    createdAt: toDateOrNull(data.createdAt) ?? new Date(0),
  };
}

/* ── 参照パス ─────────────────────────────────────────── */

const itemsCol = (teamId: string) => collection(db, 'teams', teamId, 'taskItems');
const itemDoc = (teamId: string, id: string) => doc(db, 'teams', teamId, 'taskItems', id);
const eventsCol = (teamId: string) => collection(db, 'teams', teamId, 'taskItemEvents');

async function fetchItems(q: Query): Promise<TaskItem[]> {
  const snap = await getDocs(q);
  return snap.docs.map((d) => toTaskItem(d.id, d.data()));
}

function subscribeItems(
  q: Query,
  callback: (items: TaskItem[]) => void,
  onError?: (err: FirestoreError) => void
): Unsubscribe {
  return onSnapshot(
    q,
    (snap) => callback(snap.docs.map((d) => toTaskItem(d.id, d.data()))),
    onError
  );
}

/* ── 購読 ─────────────────────────────────────────────── */

/** 範囲 [from, to] と交わる日時ありのタスク（startAt <= to かつ dueAt >= from）。開始の早い順 */
export function subscribeTaskItemsInRange(
  teamId: string,
  from: Date,
  to: Date,
  callback: (items: TaskItem[]) => void,
  onError?: (err: FirestoreError) => void
): Unsubscribe {
  const q = query(
    itemsCol(teamId),
    where('startAt', '<=', to),
    where('dueAt', '>=', from),
    orderBy('startAt', 'asc'),
    orderBy('dueAt', 'asc')
  );
  return subscribeItems(q, callback, onError);
}

/** 日時がないタスク全件 */
export function subscribeUndatedTaskItems(
  teamId: string,
  callback: (items: TaskItem[]) => void,
  onError?: (err: FirestoreError) => void
): Unsubscribe {
  return subscribeItems(query(itemsCol(teamId), where('dueAt', '==', null)), callback, onError);
}

/** 直下の子。order 順 */
export function subscribeTaskItemChildren(
  teamId: string,
  parentId: string,
  callback: (items: TaskItem[]) => void,
  onError?: (err: FirestoreError) => void
): Unsubscribe {
  return subscribeItems(
    query(itemsCol(teamId), where('parentId', '==', parentId)),
    (items) => callback(items.sort((a, b) => a.order - b.order)),
    onError
  );
}

/** タスクの変更の記録。新しい順 */
export function subscribeTaskItemEvents(
  teamId: string,
  itemId: string,
  callback: (events: TaskItemEvent[]) => void,
  onError?: (err: FirestoreError) => void
): Unsubscribe {
  const q = query(eventsCol(teamId), where('itemId', '==', itemId), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    // 書き込み直後のローカルスナップショットでも、未確定の createdAt を推定値で出す
    (snap) =>
      callback(
        snap.docs.map((d) => toTaskItemEvent(d.id, d.data({ serverTimestamps: 'estimate' })))
      ),
    onError
  );
}

/* ── 操作層ポート（クライアント SDK 実装） ───────────────── */

/**
 * Firestore クライアント SDK で操作層のポートを実装する。
 * commit は 1 回の writeBatch で原子的に適用し、Firestore ルールによる権限チェックを受ける。
 */
export class FirestoreTaskItemsPort implements TaskItemsPort {
  newId(): string {
    return doc(itemsCol('_')).id;
  }

  async getItem(teamId: string, id: string): Promise<TaskItem | null> {
    const snap = await getDoc(itemDoc(teamId, id));
    return snap.exists() ? toTaskItem(snap.id, snap.data()) : null;
  }

  async getItems(teamId: string, ids: readonly string[]): Promise<TaskItem[]> {
    const items = await Promise.all(ids.map((id) => this.getItem(teamId, id)));
    return items.filter((i): i is TaskItem => i !== null);
  }

  listChildren(teamId: string, parentId: string): Promise<TaskItem[]> {
    return fetchItems(query(itemsCol(teamId), where('parentId', '==', parentId)));
  }

  listDescendants(teamId: string, id: string): Promise<TaskItem[]> {
    return fetchItems(query(itemsCol(teamId), where('ancestorIds', 'array-contains', id)));
  }

  async countDescendants(teamId: string, id: string): Promise<number> {
    const snap = await getCountFromServer(
      query(itemsCol(teamId), where('ancestorIds', 'array-contains', id))
    );
    return snap.data().count;
  }

  async commit(teamId: string, tx: TaskItemsTransaction): Promise<void> {
    const batch = writeBatch(db);
    for (const { id, ...rest } of tx.creates) {
      batch.set(itemDoc(teamId, id), { ...rest, ...createdFields(tx.actor) });
    }
    for (const { id, patch } of tx.patches) {
      batch.update(itemDoc(teamId, id), { ...patch, ...updatedFields(tx.actor) });
    }
    for (const id of tx.deletes) batch.delete(itemDoc(teamId, id));
    const now = serverTimestamp();
    for (const e of tx.events) batch.set(doc(eventsCol(teamId)), { ...e, createdAt: now });
    await batch.commit();
  }
}

export const firestoreTaskItemsPort = new FirestoreTaskItemsPort();
