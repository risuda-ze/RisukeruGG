import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import { db } from '../lib/admin';
import { SYSTEM_TASK_ITEM_ACTOR, writeEvents } from './write';

/** 完了したタスクの保持期間（日数） */
export const RETENTION_DAYS = 7;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

type Row = FirebaseFirestore.DocumentData;

function updatedAtMillis(item: Row): number | null {
  const t = item.updatedAt as { toMillis?: () => number } | null | undefined;
  return typeof t?.toMillis === 'function' ? t.toMillis() : null;
}

/** 完了の状態にあり、最後の更新が基準時刻より前か（updatedAt が読めないものは消さない） */
export function isExpiredDone(item: Row, doneIds: ReadonlySet<string>, cutoffMs: number): boolean {
  const updated = updatedAtMillis(item);
  return doneIds.has(item.columnId as string) && updated !== null && updated < cutoffMs;
}

/** サムネ付きの依頼で、動画・サムネのどちらかが完了していなければ、タスクの削除を見送る */
export function blocksDeletion(request: Row | undefined): boolean {
  return Boolean(
    request?.thumbnailTaskId &&
    (request.status !== 'completed' || request.thumbnailStatus !== 'completed')
  );
}

/**
 * 最上位 1 件と配下を、条件を満たすときだけ 1 つのトランザクションで削除し、最上位の item.removed を 1 件記録する。
 * 候補を読んだ後の変更に備え、トランザクションの中で読み直して判定する。返り値は削除したタスクの件数（0 は見送り）。
 */
async function deleteTree(
  teamId: string,
  rootId: string,
  doneIds: ReadonlySet<string>,
  cutoffMs: number
): Promise<number> {
  const items = db.collection(`teams/${teamId}/taskItems`);
  return db.runTransaction(async (tx) => {
    const root = await tx.get(items.doc(rootId));
    const rootData = root.data();
    if (!root.exists || !rootData) return 0;
    const descendants = (await tx.get(items.where('ancestorIds', 'array-contains', rootId))).docs;
    const tree = [root, ...descendants];
    const treeData = [rootData, ...descendants.map((d) => d.data())];
    if (!treeData.every((data) => isExpiredDone(data, doneIds, cutoffMs))) return 0;
    const requestIds = new Set(
      tree
        .map((d) => (d.get('videoRequestId') ?? d.get('thumbnailRequestId')) as string | undefined)
        .filter((id): id is string => Boolean(id))
    );
    for (const id of requestIds) {
      const request = (await tx.get(db.doc(`teams/${teamId}/videoRequests/${id}`))).data();
      if (blocksDeletion(request)) return 0;
    }
    for (const d of tree) tx.delete(d.ref);
    writeEvents(tx, teamId, rootId, rootId, SYSTEM_TASK_ITEM_ACTOR, [
      {
        type: 'item.removed',
        before: { title: root.get('title') },
        after: { descendantCount: descendants.length },
      },
    ]);
    return tree.length;
  });
}

/**
 * 全チームの、完了から RETENTION_DAYS 日たったタスクを、最上位と配下の単位で削除する。
 * 削除に失敗したら、ログを出してエラーを投げる（残りは次の実行で削除する）。依頼の片付けは削除のトリガーに任せる。
 */
export async function deleteCompletedTaskItemsAt(
  now: Date
): Promise<{ roots: number; items: number }> {
  const cutoffMs = now.getTime() - RETENTION_DAYS * MS_PER_DAY;
  const result = { roots: 0, items: 0 };
  for (const team of (await db.collection('teams').get()).docs) {
    const teamId = team.id;
    const done = await db
      .collection(`teams/${teamId}/taskStatuses`)
      .where('role', '==', 'done')
      .get();
    if (done.empty) continue;
    const doneIds = new Set(done.docs.map((d) => d.id));
    const candidates = (
      await db
        .collection(`teams/${teamId}/taskItems`)
        .where('columnId', 'in', [...doneIds])
        .get()
    ).docs.filter((d) => !d.get('parentId') && isExpiredDone(d.data(), doneIds, cutoffMs));
    for (const candidate of candidates) {
      try {
        const count = await deleteTree(teamId, candidate.id, doneIds, cutoffMs);
        if (count > 0) {
          result.roots += 1;
          result.items += count;
        }
      } catch (error) {
        logger.error('完了したタスクの削除に失敗', error, { teamId, rootId: candidate.id });
        throw error;
      }
    }
  }
  logger.info(
    `完了から${RETENTION_DAYS}日経過したタスクを削除: 最上位${result.roots}件・タスク${result.items}件`
  );
  return result;
}

/** 毎日 0:30 JST（UTC 15:30 前日）に実行する */
export const deleteCompletedTaskItems = onSchedule(
  { schedule: '30 15 * * *', timeZone: 'UTC', region: 'asia-northeast1' },
  async () => {
    await deleteCompletedTaskItemsAt(new Date());
  }
);
