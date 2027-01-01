// @vitest-environment node
import { defined } from '../../helpers/defined';
import { describe, expect, it, vi } from 'vitest';

/**
 * スケジュールの購読は、この端末で更新した直後（updatedAt の serverTimestamp が未確定）のスナップショットを
 * 直前の確定値で読む（updateSchedule の楽観的ロックでサーバーの値と比べるため）。欠損は既定日時で埋めない。
 */

const fs = vi.hoisted(() => ({ listener: null as ((snap: unknown) => void) | null }));

vi.mock('@/lib/firebase/client', () => ({ db: {}, functions: {}, requireUid: () => 'u_me' }));
vi.mock('firebase/functions', () => ({ httpsCallable: () => () => {} }));
vi.mock('firebase/firestore', () => ({
  collection: () => ({}),
  doc: () => ({}),
  onSnapshot: (_ref: unknown, _options: unknown, listener: (snap: unknown) => void) => {
    fs.listener = listener;
    return () => {};
  },
  Timestamp: class {},
}));

import { subscribeSchedules } from '@/lib/repositories/schedules';

const ts = (iso: string) => ({ toDate: () => new Date(iso) });
const CREATED = '2026-12-01T00:00:00.000Z';
const PREVIOUS = '2026-12-10T00:00:00.000Z';
const ESTIMATE = '2026-12-18T09:00:00.000Z';

/** 更新直後のドキュメントの代役。既定は null、previous は直前の確定値、estimate は推定値になる */
function pendingDoc(id: string) {
  return {
    id,
    data: (options?: { serverTimestamps?: string }) => {
      const mode = options?.serverTimestamps;
      const updatedAt =
        mode === 'previous' ? ts(PREVIOUS) : mode === 'estimate' ? ts(ESTIMATE) : null;
      return {
        title: '配信',
        startAt: ts('2026-12-20T10:00:00.000Z'),
        endAt: ts('2026-12-20T11:00:00.000Z'),
        createdBy: 'u_me',
        createdAt: ts(CREATED),
        updatedAt,
      };
    },
  };
}

describe('subscribeSchedules', () => {
  it('未確定の updatedAt を直前の確定値で読む', () => {
    const received: unknown[][] = [];
    subscribeSchedules('t1', (items) => received.push(items));

    defined(fs.listener)({ docs: [pendingDoc('s1')], metadata: { fromCache: false } });
    expect(received[0]).toEqual([
      expect.objectContaining({
        id: 's1',
        createdAt: new Date(CREATED),
        updatedAt: new Date(PREVIOUS),
      }),
    ]);
  });

  it('日時の欠損を既定日時で埋めない', () => {
    subscribeSchedules('t1', () => {});
    const base = pendingDoc('s2').data();
    const broken = { id: 's2', data: () => ({ ...base, createdAt: null, updatedAt: null }) };

    const listener = defined(fs.listener);
    expect(() => listener({ docs: [broken], metadata: { fromCache: false } })).toThrow();
  });
});
