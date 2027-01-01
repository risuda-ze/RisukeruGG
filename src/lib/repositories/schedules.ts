import type { Unsubscribe, Timestamp, FirestoreError } from 'firebase/firestore';
import { collection, doc, deleteDoc, onSnapshot, runTransaction } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '@/lib/firebase/client';
import { updatedFields } from '@/lib/firebase/audit';
import type { ScheduleEntry } from '@/types/entities';

function toSchedule(id: string, data: Record<string, unknown>): ScheduleEntry {
  return {
    id,
    title: data.title as string,
    categoryId: (data.categoryId as string | null) ?? null,
    startAt: (data.startAt as Timestamp).toDate(),
    endAt: (data.endAt as Timestamp).toDate(),
    description: (data.description as string | undefined) ?? '',
    participantIds: (data.participantIds as string[] | undefined) ?? [],
    collabPartnerName: (data.collabPartnerName as string | null) ?? null,
    linkedTaskIds: (data.linkedTaskIds as string[] | undefined) ?? [],
    updatedAt: (data.updatedAt as Timestamp).toDate(),
    createdBy: data.createdBy as string,
    updatedBy: (data.updatedBy as string | null | undefined) ?? null,
    createdAt: (data.createdAt as Timestamp).toDate(),
    allDay: (data.allDay as boolean | undefined) ?? false,
  };
}

const createScheduleFn = httpsCallable<
  {
    teamId: string;
    title: string;
    categoryId: string | null;
    startAt: string;
    endAt: string;
    description: string;
    participantIds: string[];
    collabPartnerName: string | null;
    linkedTaskIds: string[];
    allDay?: boolean;
  },
  { scheduleId: string }
>(functions, 'createSchedule');

export async function createSchedule(
  teamId: string,
  data: Omit<ScheduleEntry, 'id' | 'updatedAt' | 'createdAt'>
): Promise<string> {
  const result = await createScheduleFn({
    teamId,
    title: data.title,
    categoryId: data.categoryId,
    startAt: data.startAt.toISOString(),
    endAt: data.endAt.toISOString(),
    description: data.description,
    participantIds: data.participantIds,
    collabPartnerName: data.collabPartnerName ?? null,
    linkedTaskIds: data.linkedTaskIds,
    allDay: data.allDay,
  });
  return result.data.scheduleId;
}

/** 楽観的ロック: updatedAt が一致しない場合はエラー */
export async function updateSchedule(
  teamId: string,
  scheduleId: string,
  data: Partial<ScheduleEntry>,
  expectedUpdatedAt: Date
): Promise<void> {
  const ref = doc(db, 'teams', teamId, 'schedules', scheduleId);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('スケジュールが見つかりません');

    const currentUpdatedAt = (snap.data().updatedAt as Timestamp).toDate();
    if (currentUpdatedAt.getTime() !== expectedUpdatedAt.getTime()) {
      throw new Error('CONFLICT');
    }

    tx.update(ref, { ...data, ...updatedFields() });
  });
}

export async function deleteSchedule(teamId: string, scheduleId: string): Promise<void> {
  await deleteDoc(doc(db, 'teams', teamId, 'schedules', scheduleId));
}

/**
 * スケジュールを購読する。この端末の書き込みがサーバーに届いてから確定値が届くまでは、updatedAt が直前の値のままなので、
 * その値を updateSchedule に渡すと CONFLICT になる（確定すると更新が届き、確定値に置き換わる）。
 * onError を渡すと、キャッシュの結果がサーバーの値と同じでも、確定した時点（fromCache が false）でもう一度呼ぶ
 */
export function subscribeSchedules(
  teamId: string,
  callback: (schedules: ScheduleEntry[], fromCache: boolean) => void,
  onError?: (err: FirestoreError) => void
): Unsubscribe {
  /* この端末の書き込み直後は updatedAt（serverTimestamp）が未確定で null になるため、確定するまでは直前の確定値で読む。推定値（estimate）では
     updateSchedule の楽観的ロックが確定まで必ず不一致になる。createdAt は Cloud Functions（createSchedule）が書くため未確定にならない */
  return onSnapshot(
    collection(db, 'teams', teamId, 'schedules'),
    { includeMetadataChanges: !!onError },
    (snap) => {
      callback(
        snap.docs.map((d) =>
          toSchedule(d.id, d.data({ serverTimestamps: 'previous' }) as Record<string, unknown>)
        ),
        snap.metadata.fromCache
      );
    },
    onError
  );
}
