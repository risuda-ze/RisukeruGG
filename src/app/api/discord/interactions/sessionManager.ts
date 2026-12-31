import { getAdminFirestore } from '@/lib/firebase/admin';
import { FieldValue, type DocumentSnapshot } from 'firebase-admin/firestore';
import type { DiscordSession } from '@/types/entities';

/**
 * セッションがタイムアウトしているか確認する（30分無操作で自動リセット）。
 * discord_sessions/{guildId} の updatedAt を基準にする。
 */
export function isSessionExpired(session: DiscordSession): boolean {
  const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000);
  return session.updatedAt < thirtyMinutesAgo;
}

function toSession(snap: DocumentSnapshot): DiscordSession | null {
  const data = snap.data();
  if (!snap.exists || !data) return null;

  return {
    guildId: data.guildId as string,
    teamId: data.teamId as string,
    messages: (data.messages as DiscordSession['messages'] | undefined) ?? [],
    pendingProposals: data.pendingProposals as DiscordSession['pendingProposals'],
    initiatorDiscordUserId: (data.initiatorDiscordUserId as string | undefined) ?? undefined,
    updatedAt: (data.updatedAt as { toDate: () => Date }).toDate(),
  };
}

/**
 * discord_sessions/{guildId} からセッションを取得する。
 * セッションキーはDiscordサーバーID（guildId）。個人ユーザーは追跡しない。
 */
export async function getSession(guildId: string): Promise<DiscordSession | null> {
  const db = getAdminFirestore();
  return toSession(await db.doc(`discord_sessions/${guildId}`).get());
}

/** 提案の「登録する」「修正する」を操作できるのは、提案を出した本人だけ（IN-019） */
export function canOperate(session: DiscordSession, discordUserId: string): boolean {
  const initiator = session.initiatorDiscordUserId;
  return !initiator || !discordUserId || initiator === discordUserId;
}

/**
 * 「登録する」の開始時に、確認待ちの提案をセッションから取り出す（IN-020-4）。
 * 返すのは取り出す前のセッション。本人でない・提案が無いときは何も書かない。
 */
export async function takePendingProposals(
  guildId: string,
  discordUserId: string
): Promise<DiscordSession | null> {
  const db = getAdminFirestore();
  const ref = db.doc(`discord_sessions/${guildId}`);
  return db.runTransaction(async (tx) => {
    const session = toSession(await tx.get(ref));
    if (session && canOperate(session, discordUserId) && session.pendingProposals?.length) {
      tx.update(ref, {
        pendingProposals: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    return session;
  });
}

/**
 * 取り出した提案を確認待ちに戻す（IN-020-4）。セッションが無い、別の提案がある、
 * 発行者が取り出したときと違う場合は、何も書かず false を返す。
 */
export async function restorePendingProposals(
  guildId: string,
  proposals: Array<Record<string, unknown>>,
  initiatorDiscordUserId: string | undefined
): Promise<boolean> {
  const db = getAdminFirestore();
  const ref = db.doc(`discord_sessions/${guildId}`);
  return db.runTransaction(async (tx) => {
    const session = toSession(await tx.get(ref));
    if (
      !session ||
      session.pendingProposals?.length ||
      session.initiatorDiscordUserId !== initiatorDiscordUserId
    ) {
      return false;
    }
    tx.update(ref, { pendingProposals: proposals, updatedAt: FieldValue.serverTimestamp() });
    return true;
  });
}

/** discord_sessions/{guildId} を新規作成または更新する */
export async function upsertSession(
  guildId: string,
  update: Partial<Omit<DiscordSession, 'updatedAt'>>
): Promise<void> {
  const db = getAdminFirestore();
  // undefined の値は Firestore がエラーにするため除外する（フィールド削除は clearPendingProposals を使う）
  const sanitized = Object.fromEntries(
    Object.entries<unknown>(update).filter(([, v]) => v !== undefined)
  );
  await db.doc(`discord_sessions/${guildId}`).set(
    {
      ...sanitized,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
}

/**
 * 確認待ちプロポーザルのみ削除して会話履歴は保持する（「修正する」ボタン用）。
 */
export async function clearPendingProposals(guildId: string): Promise<void> {
  const db = getAdminFirestore();
  await db.doc(`discord_sessions/${guildId}`).set(
    {
      pendingProposals: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
}

/** discord_sessions/{guildId} を削除する */
export async function deleteSession(guildId: string): Promise<void> {
  const db = getAdminFirestore();
  await db.doc(`discord_sessions/${guildId}`).delete();
}

/**
 * 「登録する」の処理が終わるときの削除（IN-020-4）。処理中に出た新しい提案があれば残す。
 * 判定と削除を分けると、間に書かれた提案が消えるためトランザクションにする。
 */
export async function deleteSessionUnlessPending(guildId: string): Promise<void> {
  const db = getAdminFirestore();
  const ref = db.doc(`discord_sessions/${guildId}`);
  await db.runTransaction(async (tx) => {
    const session = toSession(await tx.get(ref));
    if (!session?.pendingProposals?.length) tx.delete(ref);
  });
}
