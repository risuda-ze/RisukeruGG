// @vitest-environment node
import { defined } from '../../helpers/defined';
import { describe, expect, it, vi } from 'vitest';

/**
 * 進め方の購読は、この端末で作成・更新した直後（createdAt / updatedAt の serverTimestamp が未確定）の
 * スナップショットを推定値で読み、欠損を既定日時で埋めない。
 */

const fs = vi.hoisted(() => ({ listener: null as ((snap: unknown) => void) | null }));

vi.mock('@/lib/firebase/client', () => ({ db: {}, requireUid: () => 'u_me' }));
vi.mock('firebase/firestore', () => ({
  collection: () => ({}),
  query: () => ({}),
  orderBy: () => ({}),
  onSnapshot: (_ref: unknown, listener: (snap: unknown) => void) => {
    fs.listener = listener;
    return () => {};
  },
  Timestamp: class {},
}));

import { subscribePlaybooks } from '@/lib/repositories/playbooks';

const ESTIMATE = '2026-12-18T09:00:00.000Z';

/** 作成直後のドキュメントの代役。既定の読み方では serverTimestamp の項目が null、estimate では推定値になる */
function pendingDoc(id: string) {
  return {
    id,
    data: (options?: { serverTimestamps?: string }) => {
      const at =
        options?.serverTimestamps === 'estimate' ? { toDate: () => new Date(ESTIMATE) } : null;
      return { name: '動画制作', version: 1, steps: [], createdAt: at, updatedAt: at };
    },
  };
}

describe('subscribePlaybooks', () => {
  it('未確定の createdAt / updatedAt を推定値で読む', () => {
    const received: unknown[][] = [];
    subscribePlaybooks('t1', (items) => received.push(items));

    defined(fs.listener)({ docs: [pendingDoc('p1')] });
    expect(received[0]).toEqual([
      expect.objectContaining({
        id: 'p1',
        createdAt: new Date(ESTIMATE),
        updatedAt: new Date(ESTIMATE),
      }),
    ]);
  });

  it('日時の欠損を既定日時で埋めない', () => {
    subscribePlaybooks('t1', () => {});
    const broken = {
      id: 'p2',
      data: () => ({ name: '欠損', steps: [], createdAt: null, updatedAt: null }),
    };

    const listener = defined(fs.listener);
    expect(() => listener({ docs: [broken] })).toThrow();
  });
});
