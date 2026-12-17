import { create } from 'zustand';
import { subscribeColumns } from '@/lib/repositories/taskStatuses';
import type { TaskStatus } from '@/types/entities';

interface TaskStatusesState {
  /** order 順 */
  statuses: TaskStatus[];
  loading: boolean;
  /** 購読が失敗した（statuses は空のまま。0 件とは区別して表示する） */
  error: boolean;
  subscribe: (teamId: string) => () => void;
}

/** 状態（TaskStatus）の購読 */
export const useTaskStatusesStore = create<TaskStatusesState>((set) => ({
  statuses: [],
  loading: true,
  error: false,

  subscribe: (teamId) => {
    set({ statuses: [], loading: true, error: false });
    return subscribeColumns(
      teamId,
      (statuses) => set({ statuses, loading: false, error: false }),
      () => set({ statuses: [], loading: false, error: true })
    );
  },
}));
