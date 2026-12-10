import type { TeamRole } from '@/types/entities';
import type { EventSource } from '@/types/briefs';
import type { TaskItem, TaskItemEventType } from '@/types/taskItems';

/**
 * 新タスクの操作層が依存する永続化ポート。
 * クライアント（Firestore SDK）・サーバー（Admin SDK）・テスト（メモリ）が同じ契約を実装する。
 * 操作は読み込んでから、1 操作分の変更を commit に 1 回で渡す（writeBatch）。
 */
export interface TaskItemsPort {
  /** 新しいドキュメント ID を発行する */
  newId(): string;
  getItem(teamId: string, id: string): Promise<TaskItem | null>;
  /** ID の順に返す。存在しない ID は落とす */
  getItems(teamId: string, ids: readonly string[]): Promise<TaskItem[]>;
  /** 直下の子（parentId が一致） */
  listChildren(teamId: string, parentId: string): Promise<TaskItem[]>;
  /** 配下全員（ancestorIds に含む） */
  listDescendants(teamId: string, id: string): Promise<TaskItem[]>;
  /** 配下の件数 */
  countDescendants(teamId: string, id: string): Promise<number>;
  commit(teamId: string, tx: TaskItemsTransaction): Promise<void>;
}

/**
 * 作成するタスク。作成者・最終更新者・日時は commit が付ける。
 * discord・videoRequestId・thumbnailRequestId は Functions だけが書くため、操作層は持たない
 */
export type TaskItemDraft = Omit<
  TaskItem,
  | 'createdBy'
  | 'updatedBy'
  | 'createdAt'
  | 'updatedAt'
  | 'discord'
  | 'videoRequestId'
  | 'thumbnailRequestId'
>;

export type TaskItemPatch = Partial<
  Pick<
    TaskItem,
    | 'title'
    | 'columnId'
    | 'categoryId'
    | 'description'
    | 'assigneeId'
    | 'startAt'
    | 'dueAt'
    | 'allDay'
    | 'parentId'
    | 'ancestorIds'
    | 'order'
  >
>;

export interface TaskItemEventDraft {
  itemId: string;
  rootId: string;
  type: TaskItemEventType;
  before: unknown;
  after: unknown;
  actorId: string | null;
  source: EventSource;
  /** 1 回の commit で書く記録に共通の ID */
  opId: string;
  /** 同じ opId の中での連番。操作の対象の記録が 0 */
  seq: number;
}

/** 1 操作分の変更。1 回の writeBatch で書く */
export interface TaskItemsTransaction {
  /** 書き込みの主体（createdBy / updatedBy） */
  actor: string;
  creates: TaskItemDraft[];
  patches: Array<{ id: string; patch: TaskItemPatch }>;
  deletes: string[];
  events: TaskItemEventDraft[];
}

/** 操作の実行文脈 */
export interface TaskItemContext {
  teamId: string;
  /** 操作者 UID。操作者がいない操作（動画の納品）は null */
  actorId: string | null;
  /** 'system' は操作者がいない操作で、すべての権限判定を通る */
  role: TeamRole | 'system' | null;
  source: EventSource;
}

export class TaskItemOperationError extends Error {
  constructor(
    public readonly code:
      | 'permission-denied'
      | 'not-found'
      | 'invalid-argument'
      | 'invalid-dates'
      | 'limit-exceeded',
    message: string
  ) {
    super(message);
    this.name = 'TaskItemOperationError';
  }
}
