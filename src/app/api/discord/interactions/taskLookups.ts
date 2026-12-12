import type { Firestore } from 'firebase-admin/firestore';
import {
  AI_TASK_CONTEXT_LIMIT,
  buildAiTaskContext,
  type AiTaskLookups,
  type AiTaskSummary,
} from '@/lib/ai/taskItemProposals';
import { doneStatusIds, sortByDue } from '@/lib/taskItems/list';
import { toTaskItem } from '@/lib/taskItems/convert';
import { AdminTaskItemsPort } from '@/lib/repositories/taskItemsAdmin';
import type { TaskStatus, TeamRole } from '@/types/entities';

/** Discord の AI 会話で使うチームの名前の対応。members は role も持つ（プロンプトに渡すため） */
export interface DiscordTaskLookups extends AiTaskLookups {
  statuses: TaskStatus[];
  members: Array<{ userId: string; displayName: string; role: TeamRole }>;
  categories: Array<{ id: string; name: string }>;
}

/** 状態（並び順）・所属者・カテゴリを読む。状態の並びは Web の状態の購読と同じ order 順 */
export async function loadTaskLookups(db: Firestore, teamId: string): Promise<DiscordTaskLookups> {
  const [statusesSnap, membersSnap, categoriesSnap] = await Promise.all([
    db.collection(`teams/${teamId}/taskStatuses`).orderBy('order').get(),
    db.collection(`teams/${teamId}/members`).get(),
    db.collection(`teams/${teamId}/categories`).get(),
  ]);
  return {
    statuses: statusesSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: data.name as string,
        order: data.order as number,
        color: data.color as string,
        role: (data.role as 'done' | null | undefined) ?? null,
        icon: (data.icon as string | null | undefined) ?? null,
        createdAt: (data.createdAt as { toDate: () => Date }).toDate(),
      };
    }),
    members: membersSnap.docs.map((d) => ({
      userId: d.id,
      displayName: d.get('displayName') as string,
      role: d.get('role') as TeamRole,
    })),
    categories: categoriesSnap.docs.map((d) => ({ id: d.id, name: d.get('name') as string })),
  };
}

/**
 * AI に渡すタスク一覧。Web の AI 相談と同じく、未完了の新タスクを締切の早い順に上限まで、
 * 子には最上位タスクのタイトルを添える（最上位タスクが読み込んだ中に無ければ ID で読む）
 */
export async function loadAiTaskContext(
  db: Firestore,
  teamId: string,
  lookups: AiTaskLookups
): Promise<AiTaskSummary[]> {
  const doneIds = doneStatusIds(lookups.statuses);
  const openIds = lookups.statuses.filter((s) => !doneIds.has(s.id)).map((s) => s.id);
  // 状態は最大 10 個のため in で読める。未完了の状態が 0 個なら読まない
  const items =
    openIds.length === 0
      ? []
      : (
          await db.collection(`teams/${teamId}/taskItems`).where('columnId', 'in', openIds).get()
        ).docs.map((d) => toTaskItem(d.id, d.data()));
  const top = sortByDue(items).slice(0, AI_TASK_CONTEXT_LIMIT);
  const rootTitles = new Map(items.map((i) => [i.id, i.title]));
  const missing = [
    ...new Set(
      top.map((i) => i.ancestorIds[0]).filter((id): id is string => !!id && !rootTitles.has(id))
    ),
  ];
  for (const root of await new AdminTaskItemsPort(db).getItems(teamId, missing)) {
    rootTitles.set(root.id, root.title);
  }
  return buildAiTaskContext(top, lookups, rootTitles);
}
