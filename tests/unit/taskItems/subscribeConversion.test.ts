// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Repository from '@/lib/repositories/taskItems';
import { defined } from '../../helpers/defined';

/** タスクと変更の記録の購読の、変換の失敗 */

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
vi.mock('firebase/firestore', () => ({
  collection: () => ({}),
  query: () => ({}),
  where: () => ({}),
  orderBy: () => ({}),
  onSnapshot: (_q: unknown, onNext: (snap: Snap) => void) => {
    fs.onNext = onNext;
    return () => {};
  },
  Timestamp: fs.Timestamp,
}));

const repo: typeof Repository = await import('@/lib/repositories/taskItems');

const at = new fs.Timestamp(new Date('2026-12-01T00:00:00+09:00'));
const snapshot = (id: string, data: Record<string, unknown>): Snap => ({
  docs: [{ id, data: () => data }],
});
const item = { createdAt: at, updatedAt: at, order: 0 };

type Subscribe = (callback: () => void, onError: (error: Error) => void) => void;

const from = new Date(0);
const itemSubscriptions: [string, Subscribe][] = [
  ['subscribeTaskItemsInRange', (cb, e) => repo.subscribeTaskItemsInRange('t', from, from, cb, e)],
  ['subscribeUndatedTaskItems', (cb, e) => repo.subscribeUndatedTaskItems('t', cb, e)],
  ['subscribeTaskItemChildren', (cb, e) => repo.subscribeTaskItemChildren('t', 'p', cb, e)],
  ['subscribeTaskItemsForList', (cb, e) => repo.subscribeTaskItemsForList('t', ['s'], true, cb, e)],
  ['subscribeTaskItemsByAssignee', (cb, e) => repo.subscribeTaskItemsByAssignee('t', 'u', cb, e)],
];
const events: Subscribe = (cb, e) => repo.subscribeTaskItemEvents('t', 'i1', cb, e);

const callback = vi.fn();
const onError = vi.fn<(error: Error) => void>();
const report = vi.fn();

beforeEach(() => {
  callback.mockReset();
  onError.mockReset();
  report.mockReset();
  vi.stubGlobal('reportError', report);
});

function expectFailure(id: string, field: string) {
  expect(onError).toHaveBeenCalledOnce();
  const error = defined(onError.mock.calls[0])[0];
  expect(error.message).toContain(id);
  expect(error.message).toContain(field);
  expect(error.message).not.toMatch(/。$/);
  expect(report).toHaveBeenCalledExactlyOnceWith(error);
  expect(callback).not.toHaveBeenCalled();
}

it.each(itemSubscriptions)('AC-34: %s は変換の失敗を onError に渡す', (_name, subscribe) => {
  subscribe(callback, onError);
  expect(() => defined(fs.onNext)(snapshot('i1', { createdAt: at }))).not.toThrow();
  expectFailure('i1', 'updatedAt');
});

it('AC-35: subscribeTaskItemEvents は変換の失敗を onError に渡す', () => {
  events(callback, onError);
  expect(() => defined(fs.onNext)(snapshot('e1', { createdAt: null }))).not.toThrow();
  expectFailure('e1', 'createdAt');
});

describe.each<[string, Subscribe, Record<string, unknown>]>([
  ['subscribeUndatedTaskItems', defined(itemSubscriptions[1])[1], item],
  ['subscribeTaskItemEvents', events, { createdAt: at }],
])('%s', (_name, subscribe, valid) => {
  beforeEach(() => subscribe(callback, onError));

  it('AC-36: 失敗の後に全件を変換できれば、全件を渡す', () => {
    defined(fs.onNext)(snapshot('x', { createdAt: null }));
    defined(fs.onNext)(snapshot('x', valid));

    expect(callback).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id: 'x' })]);
    expect(onError).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledOnce();
  });

  it('AC-37: callback の例外は捕まえず、onError に渡さない', () => {
    const thrown = new Error('callback');
    callback.mockImplementation(() => {
      throw thrown;
    });

    expect(() => defined(fs.onNext)(snapshot('x', valid))).toThrow(thrown);
    expect(onError).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });
});
