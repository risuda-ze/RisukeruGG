import { defined } from '../../helpers/defined';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskItem } from '@/types/taskItems';

type Cb = (items: TaskItem[]) => void;
const cbs: { dated?: Cb; undated?: Cb } = {};

vi.mock('@/lib/repositories/taskItems', () => ({
  subscribeTaskItemsInRange: (_t: string, _f: Date, _to: Date, cb: Cb) => {
    cbs.dated = cb;
    return () => {};
  },
  subscribeUndatedTaskItems: (_t: string, cb: Cb) => {
    cbs.undated = cb;
    return () => {};
  },
}));

const { useTaskItemsStore } = await import('@/stores/taskItems');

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
