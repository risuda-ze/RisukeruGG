import type { Firestore } from 'firebase-admin/firestore';
import type { TeamRole } from '@/types/entities';

/** 照合の結果。所属者の UID とロール、または拒否の理由 */
export type DiscordActor =
  | { ok: true; uid: string; role: TeamRole }
  | { ok: false; reason: 'unregistered' | 'ambiguous' };

/**
 * Discord で操作した人を所属者と照合する（TE-025）。
 * Discord ユーザーの ID が `discordUserId` と一致する所属者、無ければユーザー名が `discordUsername` と一致する所属者。
 * 0 人なら unregistered、2 人以上なら ambiguous。`discordUserId` への書き戻しは行わない。
 */
export async function resolveDiscordActor(
  db: Firestore,
  teamId: string,
  discordUserId: string,
  username: string | undefined
): Promise<DiscordActor> {
  const members = db.collection(`teams/${teamId}/members`);
  // 保存形式（TE-012-1）に合わせて小文字で比べる
  const lookups: Array<[field: string, value: string | undefined]> = [
    ['discordUserId', discordUserId],
    ['discordUsername', username?.toLowerCase()],
  ];
  for (const [field, value] of lookups) {
    if (!value) continue;
    const snap = await members.where(field, '==', value).get();
    if (snap.size > 1) return { ok: false, reason: 'ambiguous' };
    const doc = snap.docs[0] as (typeof snap.docs)[number] | undefined;
    if (doc) return { ok: true, uid: doc.id, role: doc.get('role') as TeamRole };
  }
  return { ok: false, reason: 'unregistered' };
}
