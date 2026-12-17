import { useLayoutEffect, useRef, type RefObject, type UIEvent } from 'react';
import { differenceInCalendarDays } from 'date-fns';
import { dayIndex, type GanttRange } from '@/lib/taskItems/gantt';

interface Options {
  range: GanttRange;
  today: Date;
  /** 時間軸の向き。PC は横、モバイルは縦 */
  axis: 'x' | 'y';
  /** 1 日の長さ（px） */
  daySize: number;
  /** 開いた直後に、今日の何日前を端に置くか */
  leadDays: number;
  onExtend: (direction: 'past' | 'future') => void;
}

/**
 * 時間軸のスクロール。開いた直後は今日が見える位置へ送り、端まで来たら追加読み込みを頼む。
 * 過去側に広がったときは、増えた日数だけ位置を足して表示が飛ばないようにする。
 * ref はスクロールする要素。返り値はその要素の onScroll に渡す。
 * ponytail: 端の検知は scroll イベントだけ。全期間が画面に収まってスクロールできない幅
 * （PC で約 2400px 超）では広げられない。要望が出たら「前後を読み込む」ボタンを足す。
 */
export function useGanttScroll(
  ref: RefObject<HTMLDivElement | null>,
  { range, today, axis, daySize, leadDays, onExtend }: Options
) {
  const prevFrom = useRef<Date | null>(null);
  // 同じ範囲で 2 回広げない（広がる前に scroll が続けて届く）
  const requested = useRef<GanttRange | null>(null);
  const prop = axis === 'x' ? 'scrollLeft' : 'scrollTop';

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (prevFrom.current === null) {
      const index = dayIndex(today, range);
      if (index !== null) el[prop] = Math.max(0, (index - leadDays) * daySize);
    } else {
      el[prop] += differenceInCalendarDays(prevFrom.current, range.from) * daySize;
    }
    prevFrom.current = range.from;
  }, [ref, range, today, prop, daySize, leadDays]);

  return function onScroll(e: UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    if (requested.current === range) return;
    const pos = el[prop];
    const end = axis === 'x' ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
    // 端の判定は小数のスクロール位置を見込んで 1px 余裕を持たせる
    const direction = pos <= 0 ? 'past' : pos >= end - 1 ? 'future' : null;
    if (!direction) return;
    requested.current = range;
    onExtend(direction);
  };
}
