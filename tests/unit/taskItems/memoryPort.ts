import { defined } from '../../helpers/defined';
import type { TaskItem, TaskItemEvent } from '@/types/taskItems';
import type { TaskItemsPort, TaskItemsTransaction } from '@/lib/taskItems/operations/port';

/**
 * 操作層テスト用のメモリ実装。Firestore の writeBatch と同じく、1 操作分の変更をまとめて適用する。
 */
export class MemoryTaskItemsPort implements TaskItemsPort {
  items = new Map<string, TaskItem>();
  events: TaskItemEvent[] = [];
  commits: TaskItemsTransaction[] = [];
  private seq = 0;
  private readonly now = new Date('2026-12-01T09:00:00');

  newId(): string {
    this.seq += 1;
    return `id_${this.seq}`;
  }

  /** テスト用にタスクを置く。省略した項目は日時なし・最上位 */
  put(partial: Partial<TaskItem> & { id: string }): TaskItem {
    const item: TaskItem = {
      title: partial.id,
      columnId: 'col_todo',
      categoryId: null,
      description: null,
      assigneeId: null,
      startAt: null,
      dueAt: null,
      allDay: false,
      parentId: null,
      ancestorIds: [],
      order: 0,
      playbookId: null,
      playbookVersion: null,
      linkedScheduleId: null,
      discord: null,
      videoRequestId: null,
      thumbnailRequestId: null,
      createdBy: 'u_other',
      updatedBy: 'u_other',
      createdAt: this.now,
      updatedAt: this.now,
      ...partial,
    };
    this.items.set(item.id, item);
    return item;
  }

  async getItem(_teamId: string, id: string) {
    return this.items.get(id) ?? null;
  }

  async getItems(_teamId: string, ids: readonly string[]) {
    return ids.map((id) => this.items.get(id)).filter((i): i is TaskItem => !!i);
  }

  async listChildren(_teamId: string, parentId: string) {
    return [...this.items.values()].filter((i) => i.parentId === parentId);
  }

  async listDescendants(_teamId: string, id: string) {
    return [...this.items.values()].filter((i) => i.ancestorIds.includes(id));
  }

  async countDescendants(teamId: string, id: string) {
    return (await this.listDescendants(teamId, id)).length;
  }

  async commit(_teamId: string, tx: TaskItemsTransaction): Promise<void> {
    this.commits.push(tx);
    for (const c of tx.creates) {
      this.items.set(c.id, {
        ...c,
        discord: null,
        videoRequestId: null,
        thumbnailRequestId: null,
        createdBy: tx.actor,
        updatedBy: tx.actor,
        createdAt: this.now,
        updatedAt: this.now,
      });
    }
    for (const { id, patch } of tx.patches) {
      const cur = defined(this.items.get(id));
      this.items.set(id, { ...cur, ...patch, updatedBy: tx.actor, updatedAt: this.now });
    }
    for (const id of tx.deletes) this.items.delete(id);
    for (const e of tx.events) this.events.push({ ...e, id: this.newId(), createdAt: this.now });
  }
}
