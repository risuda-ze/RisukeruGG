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
  /** 購読中（直前に購読した）チーム */
  teamId: string | null;
  /**
   * [from, to] と交わるタスクと、日時がないタスクを購読する。
   * 同じチームで範囲だけ変えた張り替えでは、新しい結果が届くまで前の内容を残す
   */
  subscribe: (teamId: string, from: Date, to: Date) => () => void;
}

export const LOAD_ERROR = 'タスクを読み込めませんでした';

/** ガントのタスク（taskItems）の購読 */
export const useTaskItemsStore = create<TaskItemsState>((set) => ({
  dated: [],
  undated: [],
  loading: true,
  error: null,
  teamId: null,

  subscribe: (teamId, from, to) => {
    set((s) =>
      s.teamId === teamId
        ? { error: null }
        : { teamId, dated: [], undated: [], loading: true, error: null }
    );
    const arrived = { dated: false, undated: false };
    const onError = () => set({ error: LOAD_ERROR, loading: false });
    const unsubDated = subscribeTaskItemsInRange(
      teamId,
      from,
      to,
      (dated) => {
        arrived.dated = true;
        // 一度読み込んだ後の張り替えでは loading に戻さない
        set((s) => ({ dated, loading: s.loading && !arrived.undated }));
      },
      onError
    );
    const unsubUndated = subscribeUndatedTaskItems(
      teamId,
      (undated) => {
        arrived.undated = true;
        set((s) => ({ undated, loading: s.loading && !arrived.dated }));
      },
      onError
    );
    return () => {
      unsubDated();
      unsubUndated();
    };
  },
}));
