import { create } from 'zustand';
import { subscribeColumns } from '@/lib/repositories/taskStatuses';
import type { TaskStatus } from '@/types/entities';

interface TaskStatusesState {
  /** order 順 */
  statuses: TaskStatus[];
  loading: boolean;
  subscribe: (teamId: string) => () => void;
}

/** 状態（TaskStatus）の購読。旧カンバンの useTasksStore は旧 tasks も購読するので、新タスクはこちらを使う */
export const useTaskStatusesStore = create<TaskStatusesState>((set) => ({
  statuses: [],
  loading: true,

  subscribe: (teamId) => {
    set({ statuses: [], loading: true });
    return subscribeColumns(teamId, (statuses) => set({ statuses, loading: false }));
  },
}));
