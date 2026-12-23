import type { Timestamp } from 'firebase/firestore';
import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  increment,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  type FirestoreError,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '@/lib/firebase/client';
import { createdFields, updatedFields } from '@/lib/firebase/audit';
import type { Playbook, PlaybookOrigin, StepDef } from '@/types/playbooks';
import type { PlaybookInput } from '@/lib/validations/playbooks';

function toStepDefs(v: unknown): StepDef[] {
  if (!Array.isArray(v)) return [];
  return v.map((s) => ({
    key: String(s.key),
    title: String(s.title),
    defaultAssigneeId: (s.defaultAssigneeId as string | null | undefined) ?? null,
    leadDays: (s.leadDays as number | undefined) ?? 0,
    // 未設定の既存データにキーを足さない（Firestore は undefined を書けないため）
    ...(typeof s.durationDays === 'number' ? { durationDays: s.durationDays as number } : {}),
    ...(s.defaultCategoryId !== undefined
      ? { defaultCategoryId: (s.defaultCategoryId as string | null) ?? null }
      : {}),
  }));
}

function toPlaybook(id: string, data: Record<string, unknown>): Playbook {
  return {
    id,
    name: data.name as string,
    version: (data.version as number | undefined) ?? 1,
    origin: (data.origin as PlaybookOrigin | undefined) ?? 'manual',
    steps: toStepDefs(data.steps),
    createdAt: (data.createdAt as Timestamp).toDate(),
    updatedAt: (data.updatedAt as Timestamp).toDate(),
    createdBy: (data.createdBy as string | null | undefined) ?? null,
    updatedBy: (data.updatedBy as string | null | undefined) ?? null,
  };
}

const playbooksCol = (teamId: string) => collection(db, 'teams', teamId, 'playbooks');

export function subscribePlaybooks(
  teamId: string,
  callback: (playbooks: Playbook[]) => void,
  onError?: (err: FirestoreError) => void
): Unsubscribe {
  const q = query(playbooksCol(teamId), orderBy('createdAt', 'asc'));
  return onSnapshot(
    q,
    (snap) => {
      // この端末の書き込み直後は serverTimestamp が未確定のため、確定するまでは推定値で読む
      callback(
        snap.docs.map((d) =>
          toPlaybook(d.id, d.data({ serverTimestamps: 'estimate' }) as Record<string, unknown>)
        )
      );
    },
    onError
  );
}

export async function createPlaybook(teamId: string, input: PlaybookInput): Promise<string> {
  const ref = await addDoc(playbooksCol(teamId), {
    name: input.name,
    origin: input.origin,
    version: 1,
    steps: input.steps,
    ...createdFields(),
  });
  return ref.id;
}

/**
 * 更新のたびに version を +1 する（生成した親タスクは生成時の版を保持する）。
 * steps は配列ごと書き直すため、型に無い工程の項目は消える。廃止した見出し項目（headerFields）は項目ごと消す
 */
export async function updatePlaybook(
  teamId: string,
  playbookId: string,
  input: Pick<PlaybookInput, 'name' | 'steps'>
): Promise<void> {
  await updateDoc(doc(playbooksCol(teamId), playbookId), {
    name: input.name,
    headerFields: deleteField(),
    steps: input.steps,
    version: increment(1),
    ...updatedFields(),
  });
}

export async function deletePlaybook(teamId: string, playbookId: string): Promise<void> {
  await deleteDoc(doc(playbooksCol(teamId), playbookId));
}
