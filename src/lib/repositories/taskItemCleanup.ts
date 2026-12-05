import { writeBatch, type DocumentReference, type WriteBatch } from 'firebase/firestore';
import { db } from '@/lib/firebase/client';

const BATCH_LIMIT = 500;

/**
 * 新タスク（taskItems）の更新と、既存の更新＋本体の削除をまとめて commit する。
 * 500 書き込みに収まらない場合は taskItems だけ先に分割 commit し、本体の削除は最後にする
 * （途中で失敗しても本体が残るので、再実行で続きから処理できる）。
 */
export async function commitWithTaskItems(
  itemRefs: DocumentReference[],
  patch: Record<string, unknown>,
  restCount: number,
  applyRest: (batch: WriteBatch) => void
): Promise<void> {
  const last = writeBatch(db);
  if (restCount + itemRefs.length <= BATCH_LIMIT) {
    for (const ref of itemRefs) last.update(ref, patch);
  } else {
    for (let i = 0; i < itemRefs.length; i += BATCH_LIMIT) {
      const chunk = writeBatch(db);
      for (const ref of itemRefs.slice(i, i + BATCH_LIMIT)) chunk.update(ref, patch);
      await chunk.commit();
    }
  }
  applyRest(last);
  await last.commit();
}
