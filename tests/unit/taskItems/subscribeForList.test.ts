// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** 一覧の購読。完了でない状態が 0 個のときは Firestore を購読せず、何も出さない。 */

const fs = vi.hoisted(() => ({ subscribed: [] as unknown[] }));

vi.mock('@/lib/firebase/client', () => ({ db: {}, functions: {}, requireUid: () => 'u_me' }));
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  doc: () => ({}),
  query: (col: { path: string }, ...filters: unknown[]) => ({ ...col, filters }),
  where: (field: string, op: string, value: unknown) => ({ field, op, value }),
  onSnapshot: (q: unknown) => {
    fs.subscribed.push(q);
    return () => {};
  },
  serverTimestamp: () => 'SERVER_TS',
  Timestamp: class {},
}));

import { subscribeTaskItemsForList } from '@/lib/repositories/taskItems';

describe('subscribeTaskItemsForList', () => {
  beforeEach(() => {
    fs.subscribed = [];
  });

  it('完了でない状態が 0 個なら、購読せずに空の一覧を返す', () => {
    const callback = vi.fn();
    const unsubscribe = subscribeTaskItemsForList('t1', [], false, callback);

    expect(callback).toHaveBeenCalledExactlyOnceWith([]);
    expect(fs.subscribed).toEqual([]);
    expect(() => unsubscribe()).not.toThrow();
  });

  it('完了でない状態があれば、その状態の ID で columnId in を購読する', () => {
    subscribeTaskItemsForList('t1', ['s1', 's2'], false, vi.fn());

    expect(fs.subscribed).toEqual([
      {
        path: 'teams/t1/taskItems',
        filters: [{ field: 'columnId', op: 'in', value: ['s1', 's2'] }],
      },
    ]);
  });

  it('「完了を含める」なら、状態が 0 個でも全件を購読する', () => {
    subscribeTaskItemsForList('t1', [], true, vi.fn());

    expect(fs.subscribed).toEqual([{ path: 'teams/t1/taskItems' }]);
  });
});
