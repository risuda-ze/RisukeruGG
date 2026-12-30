import { defined } from '../../helpers/defined';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskItem } from '@/types/taskItems';

type Cb = (items: TaskItem[]) => void;
const cbs: { dated?: Cb; undated?: Cb } = {};
const fails: { dated?: () => void; undated?: () => void } = {};

vi.mock('@/lib/repositories/taskItems', () => ({
  subscribeTaskItemsInRange: (_t: string, _f: Date, _to: Date, cb: Cb, onError: () => void) => {
    cbs.dated = cb;
    fails.dated = onError;
    return () => {};
  },
  subscribeUndatedTaskItems: (_t: string, cb: Cb, onError: () => void) => {
    cbs.undated = cb;
    fails.undated = onError;
    return () => {};
  },
}));

const { LOAD_ERROR, useTaskItemsStore } = await import('@/stores/taskItems');

const item = (id: string, updatedAt: Date) => ({ id, updatedAt }) as TaskItem;
const ids = () => {
  const s = useTaskItemsStore.getState();
  return { dated: s.dated.map((i) => i.id), undated: s.undated.map((i) => i.id) };
};

describe('useTaskItemsStore の重複除去', () => {
  beforeEach(() => {
    useTaskItemsStore.setState({ dated: [], undated: [], loading: true, teamId: null });
    useTaskItemsStore.getState().subscribe('t1', new Date(0), new Date(1));
  });

  it('日時を外した直後、古い日時ありの写しより新しい日時なしを残す', () => {
    defined(cbs.dated)([item('a', new Date(1000))]);
    defined(cbs.undated)([item('a', new Date(2000))]);
    expect(ids()).toEqual({ dated: [], undated: ['a'] });
    // 日時ありの購読から消えた後も日時なしに残る
    defined(cbs.dated)([]);
    expect(ids()).toEqual({ dated: [], undated: ['a'] });
  });

  it('日時を入れた直後、古い日時なしの写しより新しい日時ありを残す', () => {
    defined(cbs.undated)([item('a', new Date(1000))]);
    defined(cbs.dated)([item('a', new Date(2000))]);
    expect(ids()).toEqual({ dated: ['a'], undated: [] });
    expect(useTaskItemsStore.getState().loading).toBe(false);
  });
});

describe('useTaskItemsStore の読み込みの失敗', () => {
  const state = () => useTaskItemsStore.getState();
  const succeed = (key: 'dated' | 'undated') => defined(cbs[key])([item(key, new Date(1000))]);

  beforeEach(() => {
    useTaskItemsStore.setState({ dated: [], undated: [], loading: true, teamId: null });
    state().subscribe('t1', new Date(0), new Date(1));
  });

  it.each([
    ['dated', 'undated'],
    ['undated', 'dated'],
  ] as const)('AC-39・40: %s の失敗は、%s の成功では消えない', (failing, other) => {
    defined(fails[failing])();
    succeed(other);
    expect(state().error).toBe(LOAD_ERROR);

    succeed(failing);
    expect(state()).toMatchObject({ error: null, loading: false });
    expect(ids()).toEqual({ dated: ['dated'], undated: ['undated'] });
  });

  it('AC-41: 失敗から直っても、もう片方が届くまでは読み込み中', () => {
    defined(fails.dated)();
    succeed('dated');
    expect(state()).toMatchObject({ error: null, loading: true });

    succeed('undated');
    expect(state().loading).toBe(false);
  });
});
