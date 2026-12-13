/** 変更の記録の発生元 */
export type EventSource = 'web' | 'discord' | 'system' | 'ai';

/**
 * 新タスク構造（親子にできるタスク）。
 * Firestore: teams/{teamId}/taskItems/{itemId}
 */
export interface TaskItem {
  id: string;
  /** 1〜100 文字 */
  title: string;
  /** 状態。TaskStatus.id */
  columnId: string;
  categoryId: string | null;
  description: string | null;
  assigneeId: string | null;
  /** 開始日時。dueAt と両方 null か、両方値を持つ */
  startAt: Date | null;
  /** 締切日時。終日なら締切日の翌日 00:00:00（その時刻を含まない） */
  dueAt: Date | null;
  /** 終日か。日時がないときは false */
  allDay: boolean;
  /** 直近の親。最上位は null */
  parentId: string | null;
  /** 最上位から直近の親までの ID。自分を含めない */
  ancestorIds: string[];
  /** 兄弟の中での並び順。最上位は使わない（0） */
  order: number;
  /** 進め方から生成した親だけが持つ */
  playbookId: string | null;
  playbookVersion: number | null;
  /** 関連するスケジュール。β の画面では扱わない */
  linkedScheduleId: string | null;
  /** Discord スレッド。進め方から生成した最上位タスクと、移行で旧ブリーフのスレッドを引き継いだ最上位タスクが持つ。書くのは Functions と移行だけ */
  discord: { threadId: string; summaryMessageId: string | null; channelId: string } | null;
  /** 動画依頼の動画のタスクだけが持つ、依頼の ID。書くのは Functions だけ */
  videoRequestId: string | null;
  /** 動画依頼のサムネのタスクだけが持つ、依頼の ID。書くのは Functions だけ */
  thumbnailRequestId: string | null;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export type TaskItemEventType =
  | 'item.created'
  | 'item.title_changed'
  | 'item.status_changed'
  | 'item.assignee_changed'
  | 'item.dates_changed'
  | 'item.category_changed'
  | 'item.parent_changed'
  | 'item.removed';

/**
 * 変更の記録（追記のみ）。タスクを削除しても残るよう、チーム直下に置く。
 * Firestore: teams/{teamId}/taskItemEvents/{eventId}
 */
export interface TaskItemEvent {
  id: string;
  itemId: string;
  /** 対象の最上位タスク */
  rootId: string;
  type: TaskItemEventType;
  /** 変更前後。配下に及ぶ操作では after に配下の件数を入れる */
  before: unknown;
  after: unknown;
  actorId: string | null;
  source: EventSource;
  /** 1 回の commit で書いた記録に共通の ID。無い記録は、その 1 件だけの操作 */
  opId?: string;
  /** 同じ opId の中での連番。操作の対象の記録が 0、自動で広がった親の記録が 1 以降 */
  seq: number;
  createdAt: Date;
}
