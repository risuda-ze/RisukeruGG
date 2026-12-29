// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** クライアントの 1 回読みは、未確定の serverTimestamp を推定値で読む（null だと変換が例外になる） */

const fs = vi.hoisted(() => {
  const ts = { toDate: () => new Date('2026-12-01T00:00:00+09:00') };
  const data = vi.fn((options?: { serverTimestamps?: string }) => {
    const value = options?.serverTimestamps === 'estimate' ? ts : null;
    return { createdAt: value, updatedAt: value };
  });
  return { data };
});

vi.mock('@/lib/firebase/client', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  collection: () => ({}),
  doc: () => ({}),
  query: () => ({}),
  where: () => ({}),
  getDoc: async () => ({ id: 'i1', exists: () => true, data: fs.data }),
  getDocs: async () => ({ docs: [{ id: 'i1', data: fs.data }] }),
}));

import {
  fetchAllTaskItems,
  fetchTaskItemsInStatuses,
  firestoreTaskItemsPort as port,
} from '@/lib/repositories/taskItems';

describe('購読でない読み取り', () => {
  beforeEach(() => fs.data.mockClear());

  it.each([
    ['getItem', () => port.getItem('t1', 'i1')],
    ['getItems', () => port.getItems('t1', ['i1'])],
    ['listChildren', () => port.listChildren('t1', 'p')],
    ['listDescendants', () => port.listDescendants('t1', 'p')],
    ['fetchTaskItemsInStatuses', () => fetchTaskItemsInStatuses('t1', ['todo'])],
    ['fetchAllTaskItems', () => fetchAllTaskItems('t1')],
  ])('AC-27: %s は推定値を指定して読む', async (_name, read) => {
    await read();

    expect(fs.data).toHaveBeenCalledExactlyOnceWith({ serverTimestamps: 'estimate' });
  });
});
