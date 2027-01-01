import type { Unsubscribe, Timestamp } from 'firebase/firestore';
import {
  doc,
  collection,
  addDoc,
  onSnapshot,
  writeBatch,
  query,
  where,
  getDocs,
  getCountFromServer,
  type FirestoreError,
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

/** チームの状態の数の上限（Firestore の in クエリが 30 値までのため） */
export const TASK_STATUS_LIMIT = 30;

/** 状態が上限に達していて追加できないときの例外 */
export class TaskStatusLimitError extends Error {
  constructor() {
    super(`状態は最大${TASK_STATUS_LIMIT}個までです`);
    this.name = 'TaskStatusLimitError';
  }
}

/** 状態を追加する。件数が上限以上なら書き込まずに TaskStatusLimitError を投げる（集計の失敗はそのまま投げる） */
export async function createColumn(
  teamId: string,
  data: Omit<
    TaskStatus,
    'id' | 'role' | 'createdAt' | 'icon' | 'createdBy' | 'updatedAt' | 'updatedBy'
  > & {
    icon?: string | null;
  }
): Promise<string> {
  const col = collection(db, 'teams', teamId, 'taskStatuses');
  const snap = await getCountFromServer(col);
  if (snap.data().count >= TASK_STATUS_LIMIT) throw new TaskStatusLimitError();
  const ref = await addDoc(col, {
    ...data,
    role: null,
    ...createdFields(),
  });
  return ref.id;
}

/**
 * 状態を更新する。prevDoneId を渡すと、その状態の完了の解除も同じまとめ書きにする
 * （解除だけが保存されて、完了の状態が無くならないように）
 */
export async function updateColumn(
  teamId: string,
  columnId: string,
  data: Partial<TaskStatus>,
  prevDoneId?: string
): Promise<void> {
  const ref = (id: string) => doc(db, 'teams', teamId, 'taskStatuses', id);
  const batch = writeBatch(db);
  if (prevDoneId) batch.update(ref(prevDoneId), { role: null, ...updatedFields() });
  batch.update(ref(columnId), { ...data, ...updatedFields() });
  await batch.commit();
}

/** 状態を削除して、その状態のタスクを先頭の状態へ移す（最低1つの状態が必要） */
export async function deleteColumn(
  teamId: string,
  columnId: string,
  columns: TaskStatus[]
): Promise<void> {
  if (columns.length <= 1) {
    throw new Error('最低1つのカラムが必要です');
  }

  const fallbackColumn = columns.find((c) => c.id !== columnId);
  if (!fallbackColumn) throw new Error('移行先カラムが見つかりません');

  // タスクを移行先へ移す（500 件超は分割 commit）
  const itemSnap = await getDocs(
    query(collection(db, 'teams', teamId, 'taskItems'), where('columnId', '==', columnId))
  );

  await commitWithTaskItems(
    itemSnap.docs.map((d) => d.ref),
    { columnId: fallbackColumn.id, ...updatedFields() },
    1,
    (batch) => {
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
    batch.update(doc(db, 'teams', teamId, 'taskStatuses', col.id), {
      order: col.order,
      ...updatedFields(),
    });
  }
  await batch.commit();
}

export function subscribeColumns(
  teamId: string,
  callback: (columns: TaskStatus[]) => void,
  onError: (err: FirestoreError) => void
): Unsubscribe {
  // この端末での作成・更新の直後は createdAt / updatedAt（serverTimestamp）が未確定で、既定の読み方では null になる。
  // 確定までは推定値で読む（確定すると modified が届き、確定値に置き換わる）
  return onSnapshot(
    collection(db, 'teams', teamId, 'taskStatuses'),
    (snap) => {
      const cols = snap.docs
        .map((d) =>
          toColumn(d.id, d.data({ serverTimestamps: 'estimate' }) as Record<string, unknown>)
        )
        .sort((a, b) => a.order - b.order);
      callback(cols);
    },
    onError
  );
}
