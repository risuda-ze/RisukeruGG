// @vitest-environment node
import { defined } from '../../helpers/defined';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/* 状態（taskStatuses）のストア: 購読の失敗で読み込み中のまま止まらず、error を立てる */

const repo = vi.hoisted(() => ({
  onNext: null as ((cols: unknown[]) => void) | null,
  onError: null as ((err: unknown) => void) | null,
}));
vi.mock('@/lib/repositories/taskStatuses', () => ({
  subscribeColumns: (
    _teamId: string,
    next: (cols: unknown[]) => void,
    onError: (err: unknown) => void
  ) => {
    repo.onNext = next;
    repo.onError = onError;
    return () => {};
  },
}));

import { useTaskStatusesStore } from '@/stores/taskStatuses';

const state = () => {
  const { statuses, loading, error } = useTaskStatusesStore.getState();
  return { statuses, loading, error };
};

describe('useTaskStatusesStore', () => {
  beforeEach(() => useTaskStatusesStore.getState().subscribe('t1'));

  it('購読が失敗したら loading: false・error: true（空一覧は 0 件ではなく失敗として扱う）', () => {
    defined(repo.onError)({ code: 'permission-denied' });
    expect(state()).toEqual({ statuses: [], loading: false, error: true });
  });

  it('再購読で error: false・loading: true に戻り、届けば一覧を出す', () => {
    defined(repo.onError)({ code: 'permission-denied' });
    useTaskStatusesStore.getState().subscribe('t1');
    expect(state()).toEqual({ statuses: [], loading: true, error: false });

    defined(repo.onNext)([{ id: 'todo' }]);
    expect(state()).toEqual({ statuses: [{ id: 'todo' }], loading: false, error: false });
  });
});
