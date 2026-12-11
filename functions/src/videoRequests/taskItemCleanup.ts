import { onDocumentDeleted } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions/v2';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../lib/admin';

/**
 * 動画依頼のタスク（新タスク）が削除されたときの片付け。
 * - 動画のタスク: 依頼と、サムネのタスクと、サムネのタスクの配下を削除し、サムネのタスクの item.removed を 1 件記録する
 * - サムネのタスク: 依頼の thumbnailTaskId・thumbnailStatus を null にする
 * 依頼が無い、または依頼が別のタスクを指しているときは何も書かない（何度実行しても結果は同じ）。
 * 失敗したらログを出してエラーを投げ、トリガーの再試行に任せる。
 */
export async function cleanupDeletedVideoTaskItem(
  teamId: string,
  itemId: string,
  deleted: FirebaseFirestore.DocumentData
): Promise<void> {
  const videoRequestId = deleted.videoRequestId as string | null | undefined;
  const thumbnailRequestId = deleted.thumbnailRequestId as string | null | undefined;
  const requestId = videoRequestId || thumbnailRequestId;
  if (!requestId) return;
  const requestRef = db.doc(`teams/${teamId}/videoRequests/${requestId}`);
  const items = db.collection(`teams/${teamId}/taskItems`);
  try {
    await db.runTransaction(async (tx) => {
      const request = (await tx.get(requestRef)).data();
      if (!videoRequestId) {
        if (request?.thumbnailTaskId === itemId)
          tx.update(requestRef, { thumbnailTaskId: null, thumbnailStatus: null });
        return;
      }
      if (request?.taskId !== itemId) return;
      const thumbnailTaskId = request.thumbnailTaskId as string | null | undefined;
      if (thumbnailTaskId) {
        const thumbnail = await tx.get(items.doc(thumbnailTaskId));
        const descendants = (
          await tx.get(items.where('ancestorIds', 'array-contains', thumbnailTaskId))
        ).docs;
        for (const d of descendants) tx.delete(d.ref);
        if (thumbnail.exists) {
          tx.delete(thumbnail.ref);
          const events = db.collection(`teams/${teamId}/taskItemEvents`);
          tx.set(events.doc(), {
            itemId: thumbnailTaskId,
            rootId: (thumbnail.get('ancestorIds') as string[] | undefined)?.[0] ?? thumbnailTaskId,
            type: 'item.removed',
            before: { title: thumbnail.get('title') },
            after: { descendantCount: descendants.length },
            actorId: null,
            source: 'system',
            opId: events.doc().id,
            seq: 0,
            createdAt: FieldValue.serverTimestamp(),
          });
        }
      }
      tx.delete(requestRef);
    });
  } catch (error) {
    logger.error('動画依頼のタスクの削除に伴う片付けに失敗', error, { teamId, requestId, itemId });
    throw error;
  }
}

export const cleanupVideoRequestOnTaskItemDeleted = onDocumentDeleted(
  { region: 'asia-northeast1', document: 'teams/{teamId}/taskItems/{itemId}', retry: true },
  async (event) => {
    const deleted = event.data?.data();
    if (!deleted) return;
    await cleanupDeletedVideoTaskItem(event.params.teamId, event.params.itemId, deleted);
  }
);
