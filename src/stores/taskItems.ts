import { create } from 'zustand';
import { subscribeTaskItemsInRange, subscribeUndatedTaskItems } from '@/lib/repositories/taskItems';
import type { TaskItem } from '@/types/taskItems';

interface TaskItemsState {
  /** 範囲と交わる日時ありのタスク */
  dated: TaskItem[];
  /** 日時がないタスク全件 */
  undated: TaskItem[];
  /** 2 本の購読の両方が届くまで true */
  loading: boolean;
  error: string | null;
  /** [from, to] と交わるタスクと、日時がないタスクを購読する */
  subscribe: (teamId: string, from: Date, to: Date) => () => void;
}

const LOAD_ERROR = 'タスクを読み込めませんでした';

/** ガントの新タスク（taskItems）の購読 */
export const useTaskItemsStore = create<TaskItemsState>((set) => ({
  dated: [],
  undated: [],
  loading: true,
  error: null,

  subscribe: (teamId, from, to) => {
    set({ dated: [], undated: [], loading: true, error: null });
    const arrived = { dated: false, undated: false };
    const onError = () => set({ error: LOAD_ERROR, loading: false });
    const unsubDated = subscribeTaskItemsInRange(
      teamId,
      from,
      to,
      (dated) => {
        arrived.dated = true;
        set({ dated, loading: !arrived.undated });
      },
      onError
    );
    const unsubUndated = subscribeUndatedTaskItems(
      teamId,
      (undated) => {
        arrived.undated = true;
        set({ undated, loading: !arrived.dated });
      },
      onError
    );
    return () => {
      unsubDated();
      unsubUndated();
    };
  },
}));
