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
  type Query,
  type QuerySnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '@/lib/firebase/client';
import { createdFields, updatedFields } from '@/lib/firebase/audit';
import { convertSnapshot } from '@/lib/firebase/snapshot';
import { toTaskItem, toTaskItemEvent } from '@/lib/taskItems/convert';
import type { TaskItem, TaskItemEvent } from '@/types/taskItems';
import type { TaskItemsPort, TaskItemsTransaction } from '@/lib/taskItems/operations/port';

/* ── 参照パス ─────────────────────────────────────────── */

const itemsCol = (teamId: string) => collection(db, 'teams', teamId, 'taskItems');
const itemDoc = (teamId: string, id: string) => doc(db, 'teams', teamId, 'taskItems', id);
const eventsCol = (teamId: string) => collection(db, 'teams', teamId, 'taskItemEvents');

async function fetchItems(q: Query): Promise<TaskItem[]> {
  const snap = await getDocs(q);
  return snap.docs.map((d) => toTaskItem(d.id, d.data({ serverTimestamps: 'estimate' })));
}

function subscribeItems(
  q: Query,
  callback: (items: TaskItem[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    q,
    convertSnapshot(
      // 書き込み直後の未確定の日時は推定値で読む（null のままだと変換が例外になる。1 回読みも同じ）
      (snap: QuerySnapshot) =>
        snap.docs.map((d) => toTaskItem(d.id, d.data({ serverTimestamps: 'estimate' }))),
      callback,
      onError
    ),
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
  onError?: (err: Error) => void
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
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribeItems(query(itemsCol(teamId), where('dueAt', '==', null)), callback, onError);
}

/** 直下の子。order 順 */
export function subscribeTaskItemChildren(
  teamId: string,
  parentId: string,
  callback: (items: TaskItem[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribeItems(
    query(itemsCol(teamId), where('parentId', '==', parentId)),
    (items) => callback(items.sort((a, b) => a.order - b.order)),
    onError
  );
}

/** 状態ごとのタスクの件数（状態の設定画面用。集計クエリで 1 回数え、購読しない） */
export async function countTaskItemsByStatus(
  teamId: string,
  statusIds: readonly string[]
): Promise<Record<string, number>> {
  const counts = await Promise.all(
    statusIds.map(async (id) => {
      const snap = await getCountFromServer(query(itemsCol(teamId), where('columnId', '==', id)));
      return [id, snap.data().count] as const;
    })
  );
  return Object.fromEntries(counts);
}

/**
 * 一覧用。statusIds（完了でない状態の ID。状態は最大 30 個）のどれかにあるタスク。
 * includeAll なら全件を購読する。statusIds が空なら何も出さない
 */
export function subscribeTaskItemsForList(
  teamId: string,
  statusIds: readonly string[],
  includeAll: boolean,
  callback: (items: TaskItem[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (includeAll) return subscribeItems(itemsCol(teamId), callback, onError);
  if (statusIds.length === 0) {
    callback([]);
    return () => {};
  }
  return subscribeItems(
    query(itemsCol(teamId), where('columnId', 'in', statusIds)),
    callback,
    onError
  );
}

/** 担当者が uid のタスク全件 */
export function subscribeTaskItemsByAssignee(
  teamId: string,
  uid: string,
  callback: (items: TaskItem[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribeItems(query(itemsCol(teamId), where('assigneeId', '==', uid)), callback, onError);
}

/** statusIds（状態は最大 30 個）のどれかにあるタスクを 1 回読む（AI 相談用）。空なら読まない */
export function fetchTaskItemsInStatuses(
  teamId: string,
  statusIds: readonly string[]
): Promise<TaskItem[]> {
  if (statusIds.length === 0) return Promise.resolve([]);
  return fetchItems(query(itemsCol(teamId), where('columnId', 'in', statusIds)));
}

/** チームの全タスクを 1 回読む（ダッシュボード用） */
export function fetchAllTaskItems(teamId: string): Promise<TaskItem[]> {
  return fetchItems(itemsCol(teamId));
}

/** タスクの変更の記録。新しい順 */
export function subscribeTaskItemEvents(
  teamId: string,
  itemId: string,
  callback: (events: TaskItemEvent[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(eventsCol(teamId), where('itemId', '==', itemId), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    convertSnapshot(
      // 書き込み直後のローカルスナップショットでも、未確定の createdAt を推定値で出す
      (snap: QuerySnapshot) =>
        snap.docs.map((d) => toTaskItemEvent(d.id, d.data({ serverTimestamps: 'estimate' }))),
      callback,
      onError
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
    return snap.exists() ? toTaskItem(snap.id, snap.data({ serverTimestamps: 'estimate' })) : null;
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
