import type { CallableRequest } from 'firebase-functions/v2/https';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { SYSTEM_ACTOR, updatedFields } from '../lib/audit';
import { db } from '../lib/admin';
import { notifyDiscord } from '../discord/notifyDiscord';
import { discordBotToken } from '../discord/botToken';

const INVALID_INPUT = '入力内容が正しくありません';
const NAME_TOO_LONG = 'お名前は50文字以内で入力してください';
const INVALID_ALTERNATIVE_DATE = '別の日程の日時が正しくありません';
const OUTDATED_DATES = '候補日程が変更されました。ページを開き直して回答してください';

/** Firestore が予約している名前の形 */
const RESERVED_NAME = /^__[\s\S]*__$/;

const documentId = z
  .string()
  .refine(
    (v) =>
      v !== '' &&
      v !== '.' &&
      v !== '..' &&
      !v.includes('/') &&
      !RESERVED_NAME.test(v) &&
      Buffer.byteLength(v) <= 1500
  );

/* 文字数は入力欄の maxLength と同じ UTF-16 コード単位で数える（zod の max() はコードポイントで数える） */
const trimmedText = z.string().refine((v) => v !== '' && v === v.trim());

const inputSchema = z.strictObject({
  teamId: documentId,
  sessionId: documentId,
  respondentName: trimmedText.refine((v) => v.length <= 50, NAME_TOO_LONG),
  dates: z.record(z.string().regex(/^(0|[1-9]\d*)$/), z.enum(['ok', 'ng', 'pending'])),
  alternativeDates: z
    .array(
      z.iso
        .datetime({ precision: 3, error: INVALID_ALTERNATIVE_DATE })
        // Firestore の Timestamp は 0001 年から
        .refine((v) => !v.startsWith('0000'), INVALID_ALTERNATIVE_DATE)
    )
    .max(1),
  note: trimmedText.refine((v) => v.length <= 200).nullable(),
});

/** participantResponses のキー。記号を置き換え、保存先の名前に使えないものは末尾に「.」を付ける */
function toRespondentKey(name: string): string {
  const key = name.replace(/[.#$[\]/]/g, '_');
  return RESERVED_NAME.test(key) || key in Object.prototype ? `${key}.` : key;
}

export const respondToCollab = onCall(
  { region: 'asia-northeast1', secrets: [discordBotToken] },
  async (request: CallableRequest<unknown>) => {
    const parsed = inputSchema.safeParse(request.data, { error: () => INVALID_INPUT });
    if (!parsed.success) {
      throw new HttpsError('invalid-argument', parsed.error.issues[0].message);
    }
    const { teamId, sessionId, respondentName, dates, alternativeDates, note } = parsed.data;

    const sessionRef = db.doc(`teams/${teamId}/collabSessions/${sessionId}`);
    const sessionSnap = await sessionRef.get();

    const session = sessionSnap.data();
    if (!sessionSnap.exists || !session) {
      throw new HttpsError('not-found', 'セッションが見つかりません');
    }

    if (session.status !== 'open') {
      throw new HttpsError('failed-precondition', 'このセッションは受付終了しています');
    }

    const expiresAt = (session.expiresAt as Timestamp).toDate();
    if (expiresAt < new Date()) {
      throw new HttpsError('failed-precondition', 'このセッションは有効期限切れです');
    }

    const proposedCount = (session.proposedDates as Timestamp[]).length;
    if (Object.keys(dates).some((index) => Number(index) >= proposedCount)) {
      throw new HttpsError('invalid-argument', OUTDATED_DATES);
    }

    const now = FieldValue.serverTimestamp();
    const respondentKey = toRespondentKey(respondentName);

    /* 'ok' / 'ng' のみを responses.dates に保存（'pending' は除外） */
    const datesForResponse: Record<string, 'ok' | 'ng'> = {};
    for (const [k, v] of Object.entries(dates)) {
      if (v === 'ok' || v === 'ng') datesForResponse[k] = v;
    }

    /* 代替日程を Timestamp に変換 */
    const altTimestamps = alternativeDates.map((d) => Timestamp.fromDate(new Date(d)));

    const updatePayload: Record<string, unknown> = {
      responses: {
        dates: datesForResponse,
        alternativeDates: altTimestamps,
        respondedAt: now,
        note,
      },
    };

    /* 代替日程があれば proposedDates に追加 */
    if (altTimestamps.length > 0) {
      updatePayload['proposedDates'] = FieldValue.arrayUnion(...altTimestamps);
    }

    /* メモをコメントとして追記（Timestamp.now() を使用 — serverTimestamp は arrayUnion 内で使用不可） */
    if (note) {
      updatePayload['comments'] = FieldValue.arrayUnion({
        id: `resp_${Date.now()}`,
        authorId: respondentKey,
        authorName: respondentName,
        text: note,
        createdAt: Timestamp.now(),
      });
    }

    // 回答者は未認証の外部参加者を含むため、最終更新者は個人ではなくシステムとして記録する
    await sessionRef.update(
      // 文字列のフィールドパスは `*` や `~` を含む名前を受け付けないため FieldPath で指定する
      new FieldPath('participantResponses', respondentKey),
      dates,
      ...Object.entries({ ...updatePayload, ...updatedFields(SYSTEM_ACTOR) }).flat()
    );

    // Discord 通知（失敗しても回答本体を失敗させない）
    try {
      await notifyDiscord(teamId, 'notifyOnCollabResponse', () => ({
        title: '💬 コラボ調整に回答がありました',
        color: 0x5865f2,
        fields: [
          { name: 'タイトル', value: session.title as string, inline: true },
          { name: '回答者', value: respondentName, inline: true },
        ],
      }));
    } catch (err) {
      logger.warn('コラボ回答 Discord 通知に失敗しました', { teamId, err });
    }

    return { success: true };
  }
);
