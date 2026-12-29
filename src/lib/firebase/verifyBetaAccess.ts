import type { NextRequest } from 'next/server';
import { getAdminFirestore } from '@/lib/firebase/admin';
import { verifyBearerToken } from '@/lib/firebase/verifyBearerToken';

/**
 * ログイン済みで、クローズドベータの入場制限を通れるかを確認する。通れるなら null、通れないなら返すべき Response。
 * 判定は firestore.rules の passesBetaGate() と揃える（Admin SDK は rules を通らないため、ここで確認する）。
 */
export async function verifyBetaAccess(req: NextRequest): Promise<Response | null> {
  const authResult = await verifyBearerToken(req);
  if (authResult instanceof Response) return authResult;
  const { email } = authResult;

  try {
    const db = getAdminFirestore();
    const gate = await db.doc('app_config/beta').get();
    if (gate.data()?.enabled !== true) return null;
    if (email && (await db.doc(`beta_allowlist/${email.toLowerCase()}`).get()).exists) return null;
  } catch (err) {
    console.error('[beta] 入場制限の確認に失敗:', err);
    return Response.json({ error: '利用権限を確認できませんでした' }, { status: 500 });
  }
  return Response.json({ error: 'クローズドベータの対象者のみ利用できます' }, { status: 403 });
}
