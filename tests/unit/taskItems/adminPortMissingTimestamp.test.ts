// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { AdminTaskItemsPort } from '@/lib/repositories/taskItemsAdmin';

const snap = { id: 'i1', data: () => ({ updatedAt: { toDate: () => new Date() } }) };
const db = {
  collection: () => ({ doc: () => ({ get: async () => snap }) }),
} as unknown as Firestore;

describe('AdminTaskItemsPort.getItem', () => {
  it('AC-28: createdAt の無いタスクは、変換と同じ例外で reject する', async () => {
    await expect(new AdminTaskItemsPort(db).getItem('t1', 'i1')).rejects.toThrow(
      'タスク i1 の createdAt が日時ではありません'
    );
  });
});
