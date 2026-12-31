import type { CallableRequest } from 'firebase-functions/v2/https';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { createdFields, updatedFields } from '../lib/audit';
import { db, getAuthContext, requireMemberRole } from '../lib/validateAuth';

interface ConfirmCollabDateData {
  teamId: string;
  sessionId: string;
  confirmedDate: string;
}

export const confirmCollabDate = onCall(
  { region: 'asia-northeast1' },
  async (request: CallableRequest<ConfirmCollabDateData>) => {
    const { teamId, sessionId, confirmedDate } = request.data;

    if (!teamId || !sessionId || !confirmedDate) {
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

    if (session.status !== 'open') {
      throw new HttpsError('failed-precondition', 'このセッションは確定できません');
    }

    const confirmedDateObj = new Date(confirmedDate);
    // AI 相談・Discord 経由は空白だけの相手名もあり得るので、trim して空なら「無い」とする
    const partnerName = typeof session.partnerName === 'string' ? session.partnerName.trim() : '';

    await db.runTransaction(async (tx) => {
      // カレンダーにスケジュールエントリを自動作成
      const scheduleRef = db.collection(`teams/${teamId}/schedules`).doc();
      const endDate = new Date(confirmedDateObj);
      endDate.setHours(endDate.getHours() + 1);

      tx.set(scheduleRef, {
        title: partnerName
          ? `[コラボ] ${session.title}（${partnerName}さんと）`
          : `[コラボ] ${session.title}`,
        startAt: confirmedDateObj,
        endAt: endDate,
        description: partnerName ? `コラボ相手: ${partnerName}` : '',
        participantIds: [],
        collabPartnerName: partnerName || null,
        linkedTaskIds: [],
        ...createdFields(ctx.uid),
      });

      tx.update(sessionRef, {
        status: 'confirmed',
        ...updatedFields(ctx.uid),
        confirmedDate: confirmedDateObj,
        linkedScheduleId: scheduleRef.id,
      });
    });

    return { success: true };
  }
);
