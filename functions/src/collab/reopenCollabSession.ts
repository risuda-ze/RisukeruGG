import type { CallableRequest } from 'firebase-functions/v2/https';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { updatedFields } from '../lib/audit';
import { db, getAuthContext, requireMemberRole } from '../lib/validateAuth';

interface ReopenCollabSessionData {
  teamId: string;
  sessionId: string;
}

export const reopenCollabSession = onCall(
  { region: 'asia-northeast1' },
  async (request: CallableRequest<ReopenCollabSessionData>) => {
    const { teamId, sessionId } = request.data;

    if (!teamId || !sessionId) {
      throw new HttpsError('invalid-argument', '必須項目が不足しています');
    }

    const ctx = await getAuthContext(request, teamId);
    requireMemberRole(ctx);

    const sessionRef = db.doc(`teams/${teamId}/collabSessions/${sessionId}`);
    const sessionSnap = await sessionRef.get();

    const session = sessionSnap.data();
    if (!sessionSnap.exists || !session) {
      throw new HttpsError('not-found', 'セッションが見つかりません');
    }

    if (session.status !== 'confirmed') {
      throw new HttpsError('failed-precondition', 'このセッションは確定済みではありません');
    }

    await db.runTransaction(async (tx) => {
      /* 確定時に作成されたスケジュールを削除（存在する場合のみ） */
      if (session.linkedScheduleId) {
        const scheduleRef = db.doc(`teams/${teamId}/schedules/${session.linkedScheduleId}`);
        const scheduleSnap = await tx.get(scheduleRef);
        if (scheduleSnap.exists) {
          tx.delete(scheduleRef);
        }
      }

      /* セッションを open 状態に戻す */
      tx.update(sessionRef, {
        status: 'open',
        ...updatedFields(ctx.uid),
        confirmedDate: FieldValue.delete(),
        linkedScheduleId: FieldValue.delete(),
      });
    });

    return { success: true };
  }
);
