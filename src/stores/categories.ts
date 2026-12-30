import { create } from 'zustand';
import { subscribeCategories } from '@/lib/repositories/categories';
import type { Category } from '@/types/entities';

interface CategoryState {
  categories: Category[];
  loading: boolean;
  /** 購読が失敗した（categories は空。0 件とは区別して表示する） */
  error: boolean;
  subscribe: (teamId: string) => () => void;
}

export const CATEGORY_LOAD_ERROR = 'カテゴリを読み込めませんでした';

export const useCategoryStore = create<CategoryState>((set) => ({
  categories: [],
  loading: true,
  error: false,

  subscribe: (teamId) => {
    set({ loading: true, error: false });
    return subscribeCategories(
      teamId,
      (categories) => set({ categories, loading: false, error: false }),
      () => set({ categories: [], loading: false, error: true })
    );
  },
}));
