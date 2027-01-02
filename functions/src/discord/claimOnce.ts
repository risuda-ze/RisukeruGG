import { logger } from 'firebase-functions/v2';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../lib/admin';

/**
 * 処理済みの記録を、無いときだけ作る（IN-003-3 / IN-003-5 / IN-024-6 / IN-027-3）。作れたら true、
 * すでにある（同じ記録・同じ起動の 2 回目）なら false。それ以外の失敗は例外を投げる。
 * 作った記録は削除しない（その後の送信に失敗しても、2 回目では送り直さない）
 */
export async function claimOnce(docPath: string): Promise<boolean> {
  try {
    await db.doc(docPath).create({ createdAt: FieldValue.serverTimestamp() });
    return true;
  } catch (err) {
    // 6 = ALREADY_EXISTS
    if ((err as { code?: unknown }).code !== 6) throw err;
    logger.info('処理済みの記録があるので、Discord へ送りません', { docPath });
    return false;
  }
}
