import type { CallableRequest } from 'firebase-functions/v2/https';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { createdFields } from '../lib/audit';
import { randomUUID } from 'crypto';
import { db, getAuthContext, requireMemberRole, getUserDoc } from '../lib/validateAuth';
import { withErrorBoundary } from '../lib/withErrorBoundary';
import { assertActiveCollabLimit, assertCollabQuota, incrementCollabCount } from './lib';
import { parseProposedDates, normalizeParticipants, isValidExpiresInDays } from './draftValidation';

/** クライアント側 CollabParticipant と同一形状 */
interface CollabParticipantInput {
  id: string;
  name: string;
  type: 'member' | 'external';
}

interface CreateCollabSessionDraftData {
  teamId: string;
  title: string;
  content?: string;
  participants: CollabParticipantInput[];
  proposedDates: string[]; // ISO 文字列
  icon?: string;
  /** 必須。古い画面は渡さないので、型を信用せず検査する */
  partnerName?: unknown;
  expiresInDays?: unknown;
}

/**
 * コラボ詳細画面「新規追加」用の作成 CF。
 * 作成時は常に open 状態で作成し、月次カウントに加算する。
 * クライアントからの直接 addDoc はセキュリティルールで禁止しており、作成はこの CF に集約する。
 * 共有リンク型の作成は createCollabSession を参照。
 *
 * ハンドラ全体を withErrorBoundary で包み、想定外例外がクライアントへ "internal" だけ
 * 渡る事態でもサーバーログに真因（teamId/uid/件数/スタック）が残るようにしている。
 */
export const createCollabSessionDraft = onCall(
  { region: 'asia-northeast1' },
  async (request: CallableRequest<CreateCollabSessionDraftData>) => {
    const { teamId, title, content, participants, proposedDates, icon, expiresInDays } =
      request.data;
    const partnerName =
      typeof request.data.partnerName === 'string' ? request.data.partnerName.trim() : '';

    return withErrorBoundary(
      'createCollabSessionDraft',
      {
        teamId,
        uid: request.auth?.uid,
        proposedDatesCount: Array.isArray(proposedDates) ? proposedDates.length : 0,
        participantsCount: Array.isArray(participants) ? participants.length : 0,
      },
      async () => {
        // --- 基本バリデーション ---
        if (!teamId || !title) {
          throw new HttpsError('invalid-argument', '必須項目が不足しています');
        }
        if (!Array.isArray(participants) || participants.length === 0) {
          throw new HttpsError('invalid-argument', '参加者を1人以上指定してください');
        }
        if (!Array.isArray(proposedDates) || proposedDates.length === 0) {
          throw new HttpsError('invalid-argument', '候補日程を1件以上指定してください');
        }

        // --- 入力ハードニング（Firestore 書き込み前に不正値を弾く） ---
        const { dates: parsedDates, invalidIndices } = parseProposedDates(proposedDates);
        if (invalidIndices.length > 0) {
          throw new HttpsError(
            'invalid-argument',
            `候補日程の形式が不正です（${invalidIndices.length}件）`
          );
        }

        const normalizedParticipants = normalizeParticipants(participants);
        if (normalizedParticipants.length === 0) {
          throw new HttpsError('invalid-argument', '参加者の形式が不正です');
        }

        if (!partnerName) {
          // 相手名の入力欄が無い古い画面にも届くので、再読み込みを案内する
          throw new HttpsError(
            'invalid-argument',
            'コラボ相手名を入力してください。入力欄が表示されていないときは、ページを再読み込みしてください'
          );
        }
        if (partnerName.length > 100) {
          throw new HttpsError('invalid-argument', 'コラボ相手名は100文字以内で入力してください');
        }
        if (!isValidExpiresInDays(expiresInDays)) {
          throw new HttpsError('invalid-argument', '有効期限は1〜30日で設定してください');
        }

        // --- 認証・権限 ---
        const ctx = await getAuthContext(request, teamId);
        requireMemberRole(ctx);

        const userData = await getUserDoc(ctx.uid);

        // 同時進行中（open）の上限チェック
        await assertActiveCollabLimit(teamId, userData);

        // 月次作成上限チェック
        assertCollabQuota(userData);

        // --- 作成 ---
        const sessionId = randomUUID();
        const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);

        await db.runTransaction(async (tx) => {
          const sessionRef = db.doc(`teams/${teamId}/collabSessions/${sessionId}`);

          tx.set(sessionRef, {
            title,
            partnerName,
            status: 'open',
            content: content ?? '',
            participants: normalizedParticipants,
            proposedDates: parsedDates,
            participantResponses: {},
            comments: [],
            teamId,
            expiresAt,
            icon: icon ?? 'sports_esports',
            responses: null,
            confirmedDate: null,
            linkedScheduleId: null,
            ...createdFields(ctx.uid),
          });

          incrementCollabCount(tx, ctx.uid, userData);
        });

        return { sessionId };
      }
    );
  }
);
