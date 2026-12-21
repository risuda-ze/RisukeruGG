import { doc, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase/client';
import type { ThemePreference } from '@/types/entities';

/**
 * 表示名・アイコンを users/{uid} に書き、所属チームがあればそのメンバー情報にも同じ値を書く。
 * users を先に書き、成功してからメンバー側を書く
 */
export async function updateUserProfile(
  uid: string,
  teamId: string | null,
  fields: { displayName: string } | { avatarUrl: string }
): Promise<void> {
  await updateDoc(doc(db, 'users', uid), fields);
  if (teamId) {
    await updateDoc(doc(db, 'teams', teamId, 'members', uid), fields);
  }
}

/** テーマの選択を users/{uid}.theme に保存する（UI-036） */
export async function updateUserTheme(uid: string, theme: ThemePreference): Promise<void> {
  await updateDoc(doc(db, 'users', uid), { theme });
}
