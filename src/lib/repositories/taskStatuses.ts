import {
  doc,
  collection,
  addDoc,
  updateDoc,
  onSnapshot,
  Unsubscribe,
  Timestamp,
  writeBatch,
  query,
  where,
  getDocs,
} from 'firebase/firestore';
import { db } from '@/lib/firebase/client';
import { createdFields, updatedFields } from '@/lib/firebase/audit';
import { commitWithTaskItems } from '@/lib/repositories/taskItemCleanup';
import type { TaskStatus } from '@/types/entities';

function toColumn(id: string, data: Record<string, unknown>): TaskStatus {
  return {
    id,
    name: data.name as string,
    order: data.order as number,
    color: data.color as string,
    role: (data.role as 'done' | null) ?? null,
    icon: (data.icon as string | null) ?? null,
    createdAt: (data.createdAt as Timestamp).toDate(),
    createdBy: (data.createdBy as string | null | undefined) ?? null,
    updatedAt: (data.updatedAt as Timestamp | null | undefined)?.toDate() ?? null,
    updatedBy: (data.updatedBy as string | null | undefined) ?? null,
  };
}

export async function createColumn(
  teamId: string,
  data: Omit<TaskStatus, 'id' | 'role' | 'createdAt' | 'icon' | 'createdBy' | 'updatedAt' | 'updatedBy'> & {
    icon?: string | null;
  }
): Promise<string> {
  const ref = await addDoc(collection(db, 'teams', teamId, 'taskStatuses'), {
    ...data,
    role: null,
    ...createdFields(),
  });
  return ref.id;
}

export async function updateColumn(
  teamId: string,
  columnId: string,
  data: Partial<TaskStatus>
): Promise<void> {
  await updateDoc(doc(db, 'teams', teamId, 'taskStatuses', columnId), {
    ...data,
    ...updatedFields(),
  });
}

/** カラムを削除して残タスクを先頭カラムへ移行する（最低1カラム制約） */
export async function deleteColumn(
  teamId: string,
  columnId: string,
  columns: TaskStatus[],
  taskIds: string[]
): Promise<void> {
  if (columns.length <= 1) {
    throw new Error('最低1つのカラムが必要です');
  }

  const fallbackColumn = columns.find((c) => c.id !== columnId);
  if (!fallbackColumn) throw new Error('移行先カラムが見つかりません');

  // 新タスクも同じ移行先へ移す（500 件超は分割 commit）
  const itemSnap = await getDocs(
    query(collection(db, 'teams', teamId, 'taskItems'), where('columnId', '==', columnId))
  );

  await commitWithTaskItems(
    itemSnap.docs.map((d) => d.ref),
    { columnId: fallbackColumn.id, ...updatedFields() },
    taskIds.length + 1,
    (batch) => {
      // タスクを先頭カラムへ移行
      for (const taskId of taskIds) {
        batch.update(doc(db, 'teams', teamId, 'tasks', taskId), { columnId: fallbackColumn.id, ...updatedFields() });
      }
      batch.delete(doc(db, 'teams', teamId, 'taskStatuses', columnId));
    }
  );
}

export async function reorderColumns(
  teamId: string,
  columns: { id: string; order: number }[]
): Promise<void> {
  const batch = writeBatch(db);
  for (const col of columns) {
    batch.update(doc(db, 'teams', teamId, 'taskStatuses', col.id), { order: col.order, ...updatedFields() });
  }
  await batch.commit();
}

export function subscribeColumns(
  teamId: string,
  callback: (columns: TaskStatus[]) => void
): Unsubscribe {
  // この端末での作成・更新の直後は createdAt / updatedAt（serverTimestamp）が未確定で、既定の読み方では null になる。
  // 確定までは推定値で読む（確定すると modified が届き、確定値に置き換わる）
  return onSnapshot(collection(db, 'teams', teamId, 'taskStatuses'), (snap) => {
    const cols = snap.docs
      .map((d) => toColumn(d.id, d.data({ serverTimestamps: 'estimate' }) as Record<string, unknown>))
      .sort((a, b) => a.order - b.order);
    callback(cols);
  });
}


