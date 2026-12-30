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

import { defined } from '../../helpers/defined';
import { subscribeVideoRequests } from '@/lib/repositories/videoRequests';

const created = new Date('2026-12-01T00:00:00+09:00');
const updated = new Date('2026-12-02T00:00:00+09:00');
const dated = { createdAt: new fs.Timestamp(created), updatedAt: new fs.Timestamp(updated) };
const snapshot = (...docs: Record<string, unknown>[]): Snap => ({
  docs: docs.map((data, i) => ({ id: `v${i + 1}`, data: () => data })),
});

describe('subscribeVideoRequests', () => {
  const callback = vi.fn();
  const onError = vi.fn<(error: Error) => void>();
  const report = vi.fn();
  beforeEach(() => {
    callback.mockReset();
    onError.mockReset();
    report.mockReset();
    vi.stubGlobal('reportError', report);
    subscribeVideoRequests('t1', callback, onError);
  });

  it.each([
    ['createdAt', { ...dated, createdAt: null }],
    ['updatedAt', { createdAt: dated.createdAt }],
  ])('AC-33: %s が欠けた依頼を含むと onError に渡し、callback を呼ばない', (field, data) => {
    expect(() => fs.onNext?.(snapshot(data))).not.toThrow();

    expect(onError).toHaveBeenCalledOnce();
    const error = defined(onError.mock.calls[0])[0];
    expect(error.message).toMatch(new RegExp(`v1 の ${field} .*[^。]$`));
    expect(report).toHaveBeenCalledExactlyOnceWith(error);
    expect(callback).not.toHaveBeenCalled();
  });

  it('AC-36: 失敗の後に全件を変換できれば、全件を渡す', () => {
    fs.onNext?.(snapshot({ createdAt: dated.createdAt }));
    fs.onNext?.(snapshot(dated, dated));

    expect(callback).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ id: 'v1' }),
      expect.objectContaining({ id: 'v2' }),
    ]);
    expect(onError).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledOnce();
  });

  it('AC-37: callback の例外は捕まえず、onError に渡さない', () => {
    const thrown = new Error('callback');
    callback.mockImplementation(() => {
      throw thrown;
    });

    expect(() => fs.onNext?.(snapshot(dated))).toThrow(thrown);
    expect(onError).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it('AC-38: onError が無くても、報告して例外を投げない', () => {
    subscribeVideoRequests('t1', callback);

    expect(() => fs.onNext?.(snapshot({ ...dated, createdAt: null }))).not.toThrow();
    expect(report).toHaveBeenCalledOnce();
  });

  it('AC-26: 日時がそろっていれば、その日時で渡す', () => {
    fs.onNext?.(snapshot(dated, dated));

    expect(callback).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ id: 'v1', createdAt: created, updatedAt: updated }),
      expect.objectContaining({ id: 'v2', createdAt: created, updatedAt: updated }),
    ]);
  });
});
