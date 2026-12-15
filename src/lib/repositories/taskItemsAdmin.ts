import {
  FieldValue,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type Query,
  type Transaction,
} from 'firebase-admin/firestore';
import type { TaskItemsPort, TaskItemsTransaction } from '@/lib/taskItems/operations/port';
import { toTaskItem } from '@/lib/taskItems/convert';
import { createdFields, updatedFields } from '@/lib/firebase/auditAdmin';
import type { TaskItem } from '@/types/taskItems';

/**
 * 操作層ポートの Admin SDK 実装（Next.js API Route の Discord 処理用）。
 * Firestore ルールをバイパスするため、サーバーサイドでのみ使用する。
 * 書き込みの意味はクライアント実装（FirestoreTaskItemsPort）と同じ。
 *
 * Firestore のトランザクションを渡すと、読み込みと書き込みをそのトランザクションに載せる。
 * Firestore のトランザクションは書き込みの後に読み込めないため、同じトランザクションで呼べる操作は 1 回で、
 * 呼び出し側の読み込みと操作層の呼び出しを済ませてから、呼び出し側の書き込みを行う。
 */
export class AdminTaskItemsPort implements TaskItemsPort {
  constructor(
    private readonly db: Firestore,
    private readonly tx?: Transaction
  ) {}

  private items(teamId: string) {
    return this.db.collection(`teams/${teamId}/taskItems`);
  }

  private getDoc(ref: DocumentReference): Promise<DocumentSnapshot> {
    return this.tx ? this.tx.get(ref) : ref.get();
  }

  private async fetchItems(q: Query): Promise<TaskItem[]> {
    const snap = await (this.tx ? this.tx.get(q) : q.get());
    return snap.docs.map((d) => toTaskItem(d.id, d.data()));
  }

  newId(): string {
    return this.db.collection('_ids').doc().id;
  }

  async getItem(teamId: string, id: string): Promise<TaskItem | null> {
    const snap = await this.getDoc(this.items(teamId).doc(id));
    const data = snap.data();
    return data ? toTaskItem(snap.id, data) : null;
  }

  async getItems(teamId: string, ids: readonly string[]): Promise<TaskItem[]> {
    const items = await Promise.all(ids.map((id) => this.getItem(teamId, id)));
    return items.filter((i): i is TaskItem => i !== null);
  }

  listChildren(teamId: string, parentId: string): Promise<TaskItem[]> {
    return this.fetchItems(this.items(teamId).where('parentId', '==', parentId));
  }

  listDescendants(teamId: string, id: string): Promise<TaskItem[]> {
    return this.fetchItems(this.items(teamId).where('ancestorIds', 'array-contains', id));
  }

  async countDescendants(teamId: string, id: string): Promise<number> {
    const q = this.items(teamId).where('ancestorIds', 'array-contains', id).count();
    const snap = await (this.tx ? this.tx.get(q) : q.get());
    return snap.data().count;
  }

  async commit(teamId: string, tx: TaskItemsTransaction): Promise<void> {
    // 渡されたトランザクションに積むときは、commit は呼び出し側のトランザクションが行う
    const t = this.tx;
    const batch = this.db.batch();
    const set = (ref: DocumentReference, data: DocumentData) =>
      void (t ? t.set(ref, data) : batch.set(ref, data));
    const items = this.items(teamId);
    for (const { id, ...rest } of tx.creates) {
      set(items.doc(id), { ...rest, ...createdFields(tx.actor) });
    }
    for (const { id, patch } of tx.patches) {
      const data = { ...patch, ...updatedFields(tx.actor) };
      if (t) t.update(items.doc(id), data);
      else batch.update(items.doc(id), data);
    }
    for (const id of tx.deletes) {
      if (t) t.delete(items.doc(id));
      else batch.delete(items.doc(id));
    }
    const now = FieldValue.serverTimestamp();
    const events = this.db.collection(`teams/${teamId}/taskItemEvents`);
    for (const e of tx.events) set(events.doc(), { ...e, createdAt: now });
    if (!t) await batch.commit();
  }
}
