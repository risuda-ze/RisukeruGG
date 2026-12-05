import type { DocumentReference, Transaction } from 'firebase-admin/firestore';
import { db } from './validateAuth';

/** 担当者を持つタスクのコレクション（旧カンバンの tasks と、新タスク構造の taskItems） */
const ASSIGNABLE_COLLECTIONS = ['tasks', 'taskItems'] as const;

/**
 * 所属者が担当者のタスクをトランザクション内で読む。退出・Kick・アカウント削除で担当者を空にするために使う。
 * トランザクションの読み取りはすべての書き込みより前に呼ぶこと。
 */
export async function getAssignedTaskRefs(
  tx: Transaction,
  teamId: string,
  uid: string
): Promise<DocumentReference[]> {
  const snaps = await Promise.all(
    ASSIGNABLE_COLLECTIONS.map((c) =>
      tx.get(db.collection(`teams/${teamId}/${c}`).where('assigneeId', '==', uid))
    )
  );
  return snaps.flatMap((s) => s.docs.map((d) => d.ref));
}
