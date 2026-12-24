import type { NextRequest } from 'next/server';
import { getAdminFirestore } from '@/lib/firebase/admin';
import { verifyBearerToken } from '@/lib/firebase/verifyBearerToken';
import { toTeamRole } from '@/lib/utils/teamRoles';

/**
 * Bot 招待フロー中のチャンネル選択画面でチャンネル一覧を取得する。
 * nonce をキーに Firestore の discord_bot_invite_pending から読み出す。
 *
 * 認証: Firebase Bearer トークンを必須とし、対象チームのメンバーのみ取得可能。
 * nonce は URL に露出するため、認証なしでは Discord サーバーのチャンネル情報が漏洩するリスクがある。
 */
export async function GET(req: NextRequest): Promise<Response> {
  const authResult = await verifyBearerToken(req);
  if (authResult instanceof Response) return authResult;
  const { uid } = authResult;

  const nonce = req.nextUrl.searchParams.get('nonce');
  if (!nonce) {
    return Response.json({ error: 'nonce が必要です' }, { status: 400 });
  }

  const db = getAdminFirestore();
  const snap = await db.doc(`discord_bot_invite_pending/${nonce}`).get();

  const data = snap.data();
  if (!snap.exists || !data) {
    return Response.json(
      { error: 'チャンネル情報が見つかりません。やり直してください。' },
      { status: 404 }
    );
  }

  const teamId = data.teamId as string;

  // 対象チームのメンバーであることを確認
  const memberSnap = await db.doc(`teams/${teamId}/members/${uid}`).get();
  if (!memberSnap.exists || toTeamRole(memberSnap.data()?.role) !== 'member') {
    return Response.json({ error: 'アクセス権限がありません' }, { status: 403 });
  }

  return Response.json({
    guildId: data.guildId as string,
    channels: (data.channels as Array<{ id: string; name: string }> | undefined) ?? [],
  });
}
