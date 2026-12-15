import { create } from 'zustand';
import { subscribeColumns } from '@/lib/repositories/taskStatuses';
import type { TaskStatus } from '@/types/entities';

interface TaskStatusesState {
  /** order 順 */
  statuses: TaskStatus[];
  loading: boolean;
  subscribe: (teamId: string) => () => void;
}

/** 状態（TaskStatus）の購読 */
export const useTaskStatusesStore = create<TaskStatusesState>((set) => ({
  statuses: [],
  loading: true,

  subscribe: (teamId) => {
    set({ statuses: [], loading: true });
    return subscribeColumns(teamId, (statuses) => set({ statuses, loading: false }));
  },
}));
