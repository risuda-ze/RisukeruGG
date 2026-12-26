import { format } from 'date-fns';
import { jstDayOf, toJstWallClock } from '@/lib/taskItems/dates';

/**
 * スケジュールを AI に渡す表記にする（Web の /chat と Discord の /risukerugg で共通）。
 * 表記は実行環境の時刻帯に依らず JST（AI-009-2）。
 */
export function toAiScheduleContext(s: {
  title: string;
  startAt: Date;
  endAt: Date;
  allDay?: boolean;
}) {
  const allDay = s.allDay ?? false;
  /* 終日予定は排他的終了（翌日00:00）のため、AIには「含まれる最終日」を渡す */
  const displayEnd = allDay ? jstDayOf(new Date(s.endAt.getTime() - 1)) : toJstWallClock(s.endAt);
  return {
    title: s.title,
    startAt: format(toJstWallClock(s.startAt), 'yyyy/MM/dd HH:mm'),
    endAt: format(displayEnd, 'yyyy/MM/dd HH:mm'),
    allDay,
  };
}
