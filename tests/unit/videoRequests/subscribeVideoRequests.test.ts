// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** 動画依頼の購読の、日時の読み方 */

type Snap = { docs: { id: string; data: () => Record<string, unknown> }[] };

const fs = vi.hoisted(() => {
  class Timestamp {
    constructor(private readonly date: Date) {}
    toDate() {
      return this.date;
    }
  }
  return { Timestamp, onNext: null as null | ((snap: Snap) => void) };
});

vi.mock('@/lib/firebase/client', () => ({ db: {} }));
vi.mock('firebase/functions', () => ({ getFunctions: () => ({}), httpsCallable: () => vi.fn() }));
vi.mock('firebase/firestore', () => ({
  collection: () => ({}),
  query: () => ({}),
  orderBy: () => ({}),
  onSnapshot: (_q: unknown, onNext: (snap: Snap) => void) => {
    fs.onNext = onNext;
    return () => {};
  },
  Timestamp: fs.Timestamp,
}));

import { subscribeVideoRequests } from '@/lib/repositories/videoRequests';

const created = new Date('2026-12-01T00:00:00+09:00');
const updated = new Date('2026-12-02T00:00:00+09:00');
const dated = { createdAt: new fs.Timestamp(created), updatedAt: new fs.Timestamp(updated) };
const snapshot = (...docs: Record<string, unknown>[]): Snap => ({
  docs: docs.map((data, i) => ({ id: `v${i + 1}`, data: () => data })),
});

describe('subscribeVideoRequests', () => {
  const callback = vi.fn();
  beforeEach(() => {
    callback.mockReset();
    subscribeVideoRequests('t1', callback);
  });

  it.each([
    ['createdAt', { ...dated, createdAt: null }],
    ['updatedAt', { createdAt: dated.createdAt }],
  ])('AC-25: %s が欠けた依頼を含むと例外を投げ、callback を呼ばない', (field, data) => {
    expect(() => fs.onNext?.(snapshot(data))).toThrow(new RegExp(`v1 の ${field} .*[^。]$`));
    expect(callback).not.toHaveBeenCalled();
  });

  it('AC-26: 日時がそろっていれば、その日時で渡す', () => {
    fs.onNext?.(snapshot(dated, dated));

    expect(callback).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ id: 'v1', createdAt: created, updatedAt: updated }),
      expect.objectContaining({ id: 'v2', createdAt: created, updatedAt: updated }),
    ]);
  });
});
