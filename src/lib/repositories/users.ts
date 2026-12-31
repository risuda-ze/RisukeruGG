import { doc, onSnapshot, updateDoc } from 'firebase/firestore';
import type { DocumentData, FirestoreError, Unsubscribe } from 'firebase/firestore';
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

/**
 * users/{uid} を購読する。ドキュメントが無いことも分かるように、その場合は null を渡す。
 * fromCache が true の null は、サーバーに届かず（オフライン）有無を確かめられていないことを表す
 */
export function subscribeUserDoc(
  uid: string,
  callback: (data: DocumentData | null, fromCache: boolean) => void,
  onError: (err: FirestoreError) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => callback(snap.exists() ? snap.data() : null, snap.metadata.fromCache),
    onError
  );
}
