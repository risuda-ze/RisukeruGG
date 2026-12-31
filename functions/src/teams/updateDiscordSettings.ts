import type { CallableRequest } from 'firebase-functions/v2/https';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { db, getAuthContext, requireMemberRole } from '../lib/validateAuth';

interface UpdateDiscordSettingsData {
  teamId: string;
  notifyOnTaskCreate?: boolean;
  notifyOnTaskUpdate?: boolean;
  notifyOnCollabCreate?: boolean;
  notifyOnCollabResponse?: boolean;
  notifyBefore1h?: boolean;
  notifyBefore15min?: boolean;
}

/**
 * チームの Discord 通知設定を更新する Callable Function。
 * データは teams/{teamId}/discord/config サブコレクションに保存する。
 * メンバーのみ実行可能（Firestore ルールでも制限済み）。
 */
export const updateDiscordSettings = onCall(
  { region: 'asia-northeast1' },
  async (request: CallableRequest<UpdateDiscordSettingsData>) => {
    const {
      teamId,
      notifyOnTaskCreate,
      notifyOnTaskUpdate,
      notifyOnCollabCreate,
      notifyOnCollabResponse,
      notifyBefore1h,
      notifyBefore15min,
    } = request.data;

    if (!teamId) {
      throw new HttpsError('invalid-argument', 'teamId が必要です');
    }

    const ctx = await getAuthContext(request, teamId);
    requireMemberRole(ctx);

    // teams/{teamId}/discord/config（ドキュメント ID は固定）。merge なしだと通知設定の更新だけで
    // 既存の guildId / channelId（Bot 連携情報）が消え、Bot が「未連携」になる
    await db.doc(`teams/${teamId}/discord/config`).set(
      {
        notifyOnTaskCreate: notifyOnTaskCreate ?? true,
        notifyOnTaskUpdate: notifyOnTaskUpdate ?? true,
        notifyOnCollabCreate: notifyOnCollabCreate ?? true,
        notifyOnCollabResponse: notifyOnCollabResponse ?? true,
        notifyBefore1h: notifyBefore1h ?? true,
        notifyBefore15min: notifyBefore15min ?? true,
      },
      { merge: true }
    );

    return { success: true };
  }
);
