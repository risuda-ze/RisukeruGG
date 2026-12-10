import type { EventSource } from '@/types/briefs';
import type { TaskItem, TaskItemEvent, TaskItemEventType } from '@/types/taskItems';

/**
 * Firestore のドキュメント → 新タスクの型への変換。
 * クライアント SDK と Admin SDK の両方のポートが使うため、SDK に依存させない。
 */

function isTimestampLike(v: unknown): v is { toDate: () => Date } {
  return (
    typeof v === 'object' && v !== null && typeof (v as { toDate?: unknown }).toDate === 'function'
  );
}

function toDateOrNull(v: unknown): Date | null {
  return isTimestampLike(v) ? v.toDate() : null;
}

/** 変更の記録の before / after に入った Timestamp を Date に戻す（1 段のオブジェクトまで） */
function unwrapDates(v: unknown): unknown {
  if (isTimestampLike(v)) return v.toDate();
  if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, isTimestampLike(x) ? x.toDate() : x])
    );
  }
  return v;
}

export function toTaskItem(id: string, data: Record<string, unknown>): TaskItem {
  return {
    id,
    title: data.title as string,
    columnId: data.columnId as string,
    categoryId: (data.categoryId as string | null | undefined) ?? null,
    description: (data.description as string | null | undefined) ?? null,
    assigneeId: (data.assigneeId as string | null | undefined) ?? null,
    startAt: toDateOrNull(data.startAt),
    dueAt: toDateOrNull(data.dueAt),
    allDay: data.allDay === true,
    parentId: (data.parentId as string | null | undefined) ?? null,
    ancestorIds: (data.ancestorIds as string[] | undefined) ?? [],
    order: (data.order as number | undefined) ?? 0,
    playbookId: (data.playbookId as string | null | undefined) ?? null,
    playbookVersion: (data.playbookVersion as number | null | undefined) ?? null,
    linkedScheduleId: (data.linkedScheduleId as string | null | undefined) ?? null,
    // 以下 3 項目は Functions だけが書く。項目の無いドキュメントは null として読む
    discord: (data.discord as TaskItem['discord'] | undefined) ?? null,
    videoRequestId: (data.videoRequestId as string | null | undefined) ?? null,
    thumbnailRequestId: (data.thumbnailRequestId as string | null | undefined) ?? null,
    createdBy: data.createdBy as string,
    updatedBy: data.updatedBy as string,
    createdAt: toDateOrNull(data.createdAt) ?? new Date(0),
    updatedAt: toDateOrNull(data.updatedAt) ?? new Date(0),
  };
}

export function toTaskItemEvent(id: string, data: Record<string, unknown>): TaskItemEvent {
  const event: TaskItemEvent = {
    id,
    itemId: data.itemId as string,
    rootId: data.rootId as string,
    type: data.type as TaskItemEventType,
    before: unwrapDates(data.before ?? null),
    after: unwrapDates(data.after ?? null),
    actorId: (data.actorId as string | null | undefined) ?? null,
    source: (data.source as EventSource | undefined) ?? 'web',
    // opId の無い記録は、その 1 件だけの操作（seq 0）として扱う
    seq: (data.seq as number | undefined) ?? 0,
    createdAt: toDateOrNull(data.createdAt) ?? new Date(0),
  };
  if (typeof data.opId === 'string') event.opId = data.opId;
  return event;
}
