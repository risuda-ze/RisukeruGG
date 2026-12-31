import { describe, expect, it, vi } from 'vitest';

/* 所属者の購読の失敗は onError に渡す。渡さないと、拒否されたとき AI 相談が送信できないまま止まる */

const h = vi.hoisted(() => ({ error: undefined as undefined | ((err: Error) => void) }));

vi.mock('@/lib/firebase/client', () => ({ db: {} }));
vi.mock('firebase/functions', () => ({ getFunctions: () => ({}), httpsCallable: () => vi.fn() }));
vi.mock('firebase/firestore', () => ({
  collection: () => ({}),
  onSnapshot: (_ref: unknown, _next: unknown, error?: (err: Error) => void) => {
    h.error = error;
    return () => {};
  },
}));

import { subscribeMembers } from '@/lib/repositories/teams';

describe('subscribeMembers', () => {
  it('購読の失敗を onError に渡す', () => {
    const onError = vi.fn();
    subscribeMembers('t1', vi.fn(), onError);

    const denied = new Error('permission-denied');
    h.error?.(denied);

    expect(onError).toHaveBeenCalledExactlyOnceWith(denied);
  });
});
