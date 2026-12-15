// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** カテゴリ削除・状態削除が taskItems にも効くことと、500 書き込み超の分割 commit を確かめる。 */

type Write = { op: 'update' | 'delete'; path: string; data?: Record<string, unknown> };

const fs = vi.hoisted(() => ({
  commits: [] as { op: 'update' | 'delete'; path: string; data?: Record<string, unknown> }[][],
  found: [] as string[],
  queried: [] as string[],
}));

vi.mock('@/lib/firebase/client', () => ({ db: {}, functions: {}, requireUid: () => 'u_me' }));
vi.mock('firebase/firestore', () => {
  const ref = (...segments: string[]) => ({ path: segments.join('/') });
  return {
    serverTimestamp: () => 'SERVER_TS',
    doc: (_db: unknown, ...segments: string[]) => ref(...segments),
    collection: (_db: unknown, ...segments: string[]) => ref(...segments),
    query: (col: { path: string }) => col,
    where: () => ({}),
    getDocs: async (col: { path: string }) => {
      fs.queried.push(col.path);
      const docs = fs.found
        .filter((p) => p.startsWith(`${col.path}/`))
        .map((path) => ({ ref: { path } }));
      return { docs, size: docs.length };
    },
    writeBatch: () => {
      const writes: Write[] = [];
      return {
        update: (r: { path: string }, data: Record<string, unknown>) =>
          writes.push({ op: 'update', path: r.path, data }),
        delete: (r: { path: string }) => writes.push({ op: 'delete', path: r.path }),
        commit: async () => {
          fs.commits.push(writes);
        },
      };
    },
    addDoc: vi.fn(),
    updateDoc: vi.fn(),
    onSnapshot: vi.fn(),
    Timestamp: class {},
  };
});

import { deleteColumn } from '@/lib/repositories/taskStatuses';
import { deleteCategory } from '@/lib/repositories/categories';
import type { TaskStatus } from '@/types/entities';

const UPDATED = { updatedBy: 'u_me', updatedAt: 'SERVER_TS' };
const columns = [{ id: 'c1' }, { id: 'c2' }] as TaskStatus[];

const seedItems = (n: number) => {
  fs.found = Array.from({ length: n }, (_, i) => `teams/t1/taskItems/i${i}`);
};
const isItem = (w: Write) => w.path.startsWith('teams/t1/taskItems/');

beforeEach(() => {
  fs.commits = [];
  fs.found = [];
  fs.queried = [];
});

describe('削除時の taskItems 更新', () => {
  it('deleteCategory: categoryId を null にして本体を削除する（1 回の commit）', async () => {
    seedItems(2);
    await deleteCategory('t1', 'cat1');
    expect(fs.commits).toHaveLength(1);
    expect(fs.commits[0]).toEqual([
      { op: 'update', path: 'teams/t1/taskItems/i0', data: { categoryId: null, ...UPDATED } },
      { op: 'update', path: 'teams/t1/taskItems/i1', data: { categoryId: null, ...UPDATED } },
      { op: 'delete', path: 'teams/t1/categories/cat1' },
    ]);
  });

  it('AC-41: deleteCategory はスケジュールとタスクの categoryId を null にし、旧 tasks を読まない', async () => {
    fs.found = ['teams/t1/schedules/s1', 'teams/t1/taskItems/i0'];
    await deleteCategory('t1', 'cat1');
    expect(fs.queried.sort()).toEqual(['teams/t1/schedules', 'teams/t1/taskItems']);
    expect(fs.commits).toEqual([
      [
        { op: 'update', path: 'teams/t1/taskItems/i0', data: { categoryId: null, ...UPDATED } },
        { op: 'update', path: 'teams/t1/schedules/s1', data: { categoryId: null, ...UPDATED } },
        { op: 'delete', path: 'teams/t1/categories/cat1' },
      ],
    ]);
  });

  it('deleteColumn は taskItems だけを読み、旧 tasks を読まない', async () => {
    await deleteColumn('t1', 'c1', columns);
    expect(fs.queried).toEqual(['teams/t1/taskItems']);
  });

  it('deleteColumn: columnId を移行先にして本体を削除する（1 回の commit）', async () => {
    seedItems(1);
    await deleteColumn('t1', 'c1', columns);
    expect(fs.commits).toHaveLength(1);
    expect(fs.commits[0]).toEqual([
      { op: 'update', path: 'teams/t1/taskItems/i0', data: { columnId: 'c2', ...UPDATED } },
      { op: 'delete', path: 'teams/t1/taskStatuses/c1' },
    ]);
  });

  it('499 件 + 本体 1 = 500 は 1 回の commit', async () => {
    seedItems(499);
    await deleteCategory('t1', 'cat1');
    expect(fs.commits.map((c) => c.length)).toEqual([500]);
  });

  it('500 件は taskItems だけの commit が先で、最後に本体の削除', async () => {
    seedItems(500);
    await deleteCategory('t1', 'cat1');
    expect(fs.commits.map((c) => c.length)).toEqual([500, 1]);
    expect(fs.commits[0].every(isItem)).toBe(true);
    expect(fs.commits[1]).toEqual([{ op: 'delete', path: 'teams/t1/categories/cat1' }]);
  });

  it('1001 件は taskItems が 500・500・1 の 3 回 + 最後に本体の削除', async () => {
    seedItems(1001);
    await deleteColumn('t1', 'c1', columns);
    expect(fs.commits.map((c) => c.length)).toEqual([500, 500, 1, 1]);
    expect(fs.commits.slice(0, 3).every((c) => c.every(isItem))).toBe(true);
    expect(fs.commits[3]).toEqual([{ op: 'delete', path: 'teams/t1/taskStatuses/c1' }]);
  });
});
