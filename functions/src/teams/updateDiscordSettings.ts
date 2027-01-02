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

    // teams/{teamId}/discord/config（ドキュメント ID は固定）。set ではなく update にするのは、
    // 接続の解除で消えたドキュメントを作り直さないため（IN-011-1）
    try {
      await db.doc(`teams/${teamId}/discord/config`).update({
        notifyOnTaskCreate: notifyOnTaskCreate ?? true,
        notifyOnTaskUpdate: notifyOnTaskUpdate ?? true,
        notifyOnCollabCreate: notifyOnCollabCreate ?? true,
        notifyOnCollabResponse: notifyOnCollabResponse ?? true,
        notifyBefore1h: notifyBefore1h ?? true,
        notifyBefore15min: notifyBefore15min ?? true,
      });
    } catch (err) {
      // 5 = NOT_FOUND
      if ((err as { code?: unknown }).code !== 5) throw err;
      throw new HttpsError('failed-precondition', 'Discord Bot が接続されていません');
    }

    return { success: true };
  }
);
