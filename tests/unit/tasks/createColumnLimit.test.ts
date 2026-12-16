// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

/* TA-008-1: 状態の追加は、件数が上限（30）以上なら書き込まずに TaskStatusLimitError を投げる */

const fs = vi.hoisted(() => ({
  count: vi.fn(),
  addDoc: vi.fn(),
}));

vi.mock('@/lib/firebase/client', () => ({ db: {}, functions: {}, requireUid: () => 'u_me' }));
vi.mock('firebase/functions', () => ({ httpsCallable: () => vi.fn(), getFunctions: () => ({}) }));
vi.mock('firebase/firestore', () => ({
  serverTimestamp: () => 'SERVER_TS',
  doc: () => ({}),
  collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  getCountFromServer: (col: { path: string }) => fs.count(col.path),
  addDoc: (col: { path: string }, data: unknown) => fs.addDoc(col.path, data),
  updateDoc: vi.fn(),
  onSnapshot: vi.fn(),
  writeBatch: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  getDocs: vi.fn(),
  Timestamp: class {},
}));

import {
  createColumn,
  TASK_STATUS_LIMIT,
  TaskStatusLimitError,
} from '@/lib/repositories/taskStatuses';

const input = { name: '新規', color: '#000', order: 0, icon: null };
const withCount = (n: number) => fs.count.mockResolvedValue({ data: () => ({ count: n }) });

describe('createColumn の上限', () => {
  beforeEach(() => {
    fs.count.mockReset();
    fs.addDoc.mockReset();
    fs.addDoc.mockResolvedValue({ id: 'new_id' });
  });

  it('上限は 30', () => {
    expect(TASK_STATUS_LIMIT).toBe(30);
  });

  it('AC-1: 29 件なら追加して ID を返す', async () => {
    withCount(29);
    await expect(createColumn('t1', input)).resolves.toBe('new_id');
    expect(fs.count).toHaveBeenCalledWith('teams/t1/taskStatuses');
    expect(fs.addDoc).toHaveBeenCalledWith(
      'teams/t1/taskStatuses',
      expect.objectContaining({ name: '新規', role: null })
    );
  });

  it.each([30, 31, 45])(
    'AC-2/AC-3: %i 件なら TaskStatusLimitError を投げ、書き込まない',
    async (n) => {
      withCount(n);
      await expect(createColumn('t1', input)).rejects.toBeInstanceOf(TaskStatusLimitError);
      expect(fs.addDoc).not.toHaveBeenCalled();
    }
  );

  it('AC-4: 集計の失敗はそのまま投げ、書き込まない', async () => {
    const err = new Error('unavailable');
    fs.count.mockRejectedValue(err);
    await expect(createColumn('t1', input)).rejects.toBe(err);
    expect(fs.addDoc).not.toHaveBeenCalled();
  });
});
