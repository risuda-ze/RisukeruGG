import type { DocumentReference, Transaction } from 'firebase-admin/firestore';
import { db } from './validateAuth';

/**
 * 所属者が担当者のタスクをトランザクション内で読む。退出・Kick・アカウント削除で担当者を空にするために使う。
 * トランザクションの読み取りはすべての書き込みより前に呼ぶこと。
 */
export async function getAssignedTaskRefs(
  tx: Transaction,
  teamId: string,
  uid: string
): Promise<DocumentReference[]> {
  const snap = await tx.get(
    db.collection(`teams/${teamId}/taskItems`).where('assigneeId', '==', uid)
  );
  return snap.docs.map((d) => d.ref);
}
