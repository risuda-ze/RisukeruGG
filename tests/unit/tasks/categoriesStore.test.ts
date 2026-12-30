// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defined } from '../../helpers/defined';

/* カテゴリ（categories）のストア: 購読の失敗で読み込み中のまま止まらず、error を立てる */

const repo = vi.hoisted(() => ({
  onNext: null as ((categories: unknown[]) => void) | null,
  onError: null as ((err: unknown) => void) | null,
}));
vi.mock('@/lib/repositories/categories', () => ({
  subscribeCategories: (
    _teamId: string,
    next: (categories: unknown[]) => void,
    onError: (err: unknown) => void
  ) => {
    repo.onNext = next;
    repo.onError = onError;
    return () => {};
  },
}));

import { useCategoryStore } from '@/stores/categories';

const state = () => {
  const { categories, loading, error } = useCategoryStore.getState();
  return { categories, loading, error };
};

describe('useCategoryStore', () => {
  beforeEach(() => useCategoryStore.getState().subscribe('t1'));

  it('購読が失敗したら loading: false・error: true（空一覧は 0 件ではなく失敗として扱う）', () => {
    defined(repo.onNext)([{ id: 'c1' }]);
    defined(repo.onError)({ code: 'permission-denied' });
    expect(state()).toEqual({ categories: [], loading: false, error: true });
  });

  it('再購読で error: false・loading: true に戻り、届けば一覧を出す', () => {
    defined(repo.onError)({ code: 'permission-denied' });
    useCategoryStore.getState().subscribe('t1');
    expect(state()).toEqual({ categories: [], loading: true, error: false });

    defined(repo.onNext)([{ id: 'c1' }]);
    expect(state()).toEqual({ categories: [{ id: 'c1' }], loading: false, error: false });
  });
});
