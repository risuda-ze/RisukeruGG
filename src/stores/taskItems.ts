import { create } from 'zustand';
import { subscribeTaskItemsInRange, subscribeUndatedTaskItems } from '@/lib/repositories/taskItems';
import { dedupeDatedUndated } from '@/lib/taskItems/gantt';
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
   * 同じチームで範囲だけ変えた張り替えでは、新しい結果が届くまで前の内容を残す。
   * 同じタスクが dated と undated の両方に届いたときは `updatedAt` が新しい方だけを残す
   */
  subscribe: (teamId: string, from: Date, to: Date) => () => void;
}

export const LOAD_ERROR = 'タスクを読み込めませんでした';

/** ガントのタスク（taskItems）の購読 */
export const useTaskItemsStore = create<TaskItemsState>((set, get) => ({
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
    // 重複を除く前の各購読の最新の結果。片方だけ届いたときも、もう片方の直前の結果と突き合わせる
    const raw = { dated: get().dated, undated: get().undated };
    const arrived = { dated: false, undated: false };
    // 失敗は購読ごとに覚える。片方の成功で、もう片方の失敗を消さない
    const failed = { dated: false, undated: false };
    const error = () => (failed.dated || failed.undated ? LOAD_ERROR : null);
    // 失敗では loading を下げない。下げると、片方が直ったとき、もう片方が届く前に欠けた一覧が出る
    const fail = (key: keyof typeof failed) => () => {
      failed[key] = true;
      set({ error: error() });
    };
    const unsubDated = subscribeTaskItemsInRange(
      teamId,
      from,
      to,
      (dated) => {
        arrived.dated = true;
        failed.dated = false;
        raw.dated = dated;
        // 一度読み込んだ後の張り替えでは loading に戻さない
        set((s) => ({
          ...dedupeDatedUndated(raw.dated, raw.undated),
          loading: s.loading && !arrived.undated,
          error: error(),
        }));
      },
      fail('dated')
    );
    const unsubUndated = subscribeUndatedTaskItems(
      teamId,
      (undated) => {
        arrived.undated = true;
        failed.undated = false;
        raw.undated = undated;
        set((s) => ({
          ...dedupeDatedUndated(raw.dated, raw.undated),
          loading: s.loading && !arrived.dated,
          error: error(),
        }));
      },
      fail('undated')
    );
    return () => {
      unsubDated();
      unsubUndated();
    };
  },
}));
