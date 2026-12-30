import type { NextRequest } from 'next/server';
import { getAdminFirestore } from '@/lib/firebase/admin';
import { verifyBearerToken } from '@/lib/firebase/verifyBearerToken';
import type { DiscordTeamConfig, TaskReminderDay } from '@/types/entities';
import { toTeamRole } from '@/lib/utils/teamRoles';

/**
 * Discord 連携設定を Admin SDK 経由で取得する。
 * クライアントSDK（Firestoreセキュリティルール）に依存せず確実に読み込む。
 * メンバーのみアクセス可能。
 */
export async function GET(req: NextRequest): Promise<Response> {
  const authResult = await verifyBearerToken(req);
  if (authResult instanceof Response) return authResult;
  const { uid } = authResult;

  const teamId = req.nextUrl.searchParams.get('teamId');
  if (!teamId) {
    return Response.json({ error: 'teamId が必要です' }, { status: 400 });
  }

  const db = getAdminFirestore();

  // メンバー権限の確認
  const memberSnap = await db.doc(`teams/${teamId}/members/${uid}`).get();
  if (!memberSnap.exists || toTeamRole(memberSnap.data()?.role) !== 'member') {
    return Response.json({ config: null });
  }

  const snap = await db.doc(`teams/${teamId}/discord/config`).get();
  const data = snap.data();
  if (!snap.exists || !data) {
    return Response.json({ config: null });
  }

  // 通知トグルは未設定をデフォルト有効（opt-out）として扱う
  const config: DiscordTeamConfig = {
    webhookUrl: (data.webhookUrl as string | undefined) ?? '',
    guildId: (data.guildId as string | undefined) ?? undefined,
    channelId: (data.channelId as string | undefined) ?? undefined,
    channelName: (data.channelName as string | undefined) ?? undefined,
    notifyOnTaskCreate: (data.notifyOnTaskCreate as boolean | undefined) ?? true,
    notifyOnTaskUpdate: (data.notifyOnTaskUpdate as boolean | undefined) ?? true,
    notifyOnCollabCreate: (data.notifyOnCollabCreate as boolean | undefined) ?? true,
    notifyOnCollabResponse: (data.notifyOnCollabResponse as boolean | undefined) ?? true,
    notifyBefore1h: (data.notifyBefore1h as boolean | undefined) ?? true,
    notifyBefore15min: (data.notifyBefore15min as boolean | undefined) ?? true,
    // 進め方から生成した親タスクの Discord スレッドと朝ダイジェスト。項目名の brief* は保存済みのキーのため変えない。未設定は既定値で返す
    briefThreadsEnabled: (data.briefThreadsEnabled as boolean | undefined) ?? true,
    briefChannelId: (data.briefChannelId as string | undefined) ?? undefined,
    briefChannelName: (data.briefChannelName as string | undefined) ?? undefined,
    digestEnabled: (data.digestEnabled as boolean | undefined) ?? true,
    digestChannelId: (data.digestChannelId as string | undefined) ?? undefined,
    digestChannelName: (data.digestChannelName as string | undefined) ?? undefined,
    digestTime: (data.digestTime as string | undefined) ?? '09:00',
    taskReminderDays: (data.taskReminderDays as TaskReminderDay[] | undefined) ?? [1],
  };

  return Response.json({ config });
}
