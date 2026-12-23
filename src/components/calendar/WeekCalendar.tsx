'use client';

import { format, startOfWeek, addDays, startOfDay, isToday, isSameDay } from 'date-fns';
import { ja } from 'date-fns/locale';
import type { ScheduleEntry, Category } from '@/types/entities';
import {
  eventOccupiesDay,
  getEventLastDay,
  isMultiDayEvent,
  getEventDayCount,
  getEventDayIndex,
} from '@/lib/utils/eventDays';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { Icon } from '@/components/ui/Icon';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Pressable } from '@/components/ui/Pressable';
import { Badge } from '@/components/ui/Badge';

interface WeekCalendarProps {
  currentDate: Date;
  schedules: ScheduleEntry[];
  categories: Category[];
  onEventClick: (schedule: ScheduleEntry) => void;
  onDateClick?: (date: Date) => void;
}

/** 日曜始まりの曜日ヘッダーラベル */
const DOW_LABELS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

const DEFAULT_EVENT_COLOR = '#7d68c5'; // DESIGN.md primary（dark）

function getEventStyle(
  categoryId: string | null,
  categories: Category[]
): { background: string; borderLeftColor: string } {
  const cat = categories.find((c) => c.id === categoryId);
  const color = cat?.color ?? DEFAULT_EVENT_COLOR;
  return { background: `${color}55`, borderLeftColor: color };
}

/** 曜日インデックスから色クラスを返す（0=日, 6=土） */
function getDowColorClass(i: number): string {
  if (i === 0) return 'text-live';
  if (i === 6) return 'text-info';
  return 'text-text-muted';
}

/** 週内でイベントが占める列範囲を取得する（0-indexed, null = 週外） */
function getEventWeekCols(
  event: ScheduleEntry,
  days: Date[]
): { start: number; end: number } | null {
  let startCol = -1;
  let endCol = -1;
  for (let i = 0; i < days.length; i++) {
    if (eventOccupiesDay(event, days[i])) {
      if (startCol === -1) startCol = i;
      endCol = i;
    }
  }
  if (startCol === -1) return null;
  return { start: startCol, end: endCol };
}

export function WeekCalendar({
  currentDate,
  schedules,
  categories,
  onEventClick,
  onDateClick,
}: WeekCalendarProps) {
  /* スマホ縦持ち（md 未満）はアジェンダ表示のみをマウント（PC グリッドとの二重マウントを回避） */
  const isMobile = useMediaQuery(767);
  /* 日曜始まり（weekStartsOn: 0）*/
  const weekStart = startOfWeek(currentDate, { weekStartsOn: 0 });
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

  /* allDay フラグ付き・複数日・単日イベントに分類（終了境界は排他的に解釈） */
  const allDaySchedules = schedules.filter((s) => s.allDay);
  const multiDaySchedules = schedules.filter((s) => !s.allDay && isMultiDayEvent(s));
  const singleDaySchedules = schedules.filter((s) => !s.allDay && !isMultiDayEvent(s));
  /* all-day ストリップ: allDay + 複数日 */
  const allDayInWeek = [...allDaySchedules, ...multiDaySchedules].filter(
    (s) => getEventWeekCols(s, days) !== null
  );
  /* モバイル連日ストリップ: 複数日イベントのみ（単日終日は日別リスト側だけに出す） */
  const multiDayStripInWeek = allDayInWeek.filter((s) => isMultiDayEvent(s));

  return (
    <Card noPadding className="flex min-h-0 flex-1 flex-col">
      {/* ── 曜日ヘッダー（デスクトップ） ────────────────────── */}
      {!isMobile && (
        <div className="grid flex-none grid-cols-7 border-b border-border">
          {days.map((day, i) => {
            const isCurrentDay = isToday(day);
            return (
              <Pressable
                key={day.toISOString()}
                className="flex flex-col items-center gap-0.75 border-r border-border px-1 py-2.75 transition-colors duration-(--duration-fast) ease-out last:border-r-0 hover:bg-surface-2"
                onClick={() => onDateClick?.(day)}
                title="この日に予定を追加"
              >
                <span
                  className={`text-[0.72rem] font-semibold ${i === 0 ? 'text-danger' : i === 6 ? 'text-info' : 'text-text-muted'}`}
                >
                  {DOW_LABELS[i]}
                </span>
                <span
                  className={`font-num flex size-8.5 items-center justify-center rounded-md text-[1.15rem] font-bold ${isCurrentDay ? 'bg-primary text-text-on-primary' : 'text-text'}`}
                >
                  {format(day, 'd')}
                </span>
              </Pressable>
            );
          })}
        </div>
      )}

      {/* ── all-day ストリップ（デスクトップ） ── */}
      {!isMobile && allDayInWeek.length > 0 && (
        <div
          className="grid grid-cols-7 border-b border-border shrink-0 bg-card/20 py-1 gap-y-0.5"
          style={{ gridAutoRows: '22px' }}
        >
          {allDayInWeek.map((event) => {
            // allDayInWeek は getEventWeekCols が null でないものだけ
            const cols = getEventWeekCols(event, days);
            if (!cols) return null;
            const evStyle = getEventStyle(event.categoryId, categories);
            const cat = categories.find((c) => c.id === event.categoryId);
            /* 週の外に伸びている場合は角丸/ボーダーを調整 */
            const startsBefore = startOfDay(event.startAt) < startOfDay(days[0]);
            const endsAfter = getEventLastDay(event) > startOfDay(days[6]);

            return (
              <Pressable
                key={event.id}
                className={[
                  'flex items-center gap-1.5 text-[13px] font-medium text-white px-2 py-1',
                  'transition-[filter] hover:brightness-[1.16] overflow-hidden border-l-[3px]',
                  'animate-puni',
                  !startsBefore ? 'ml-1 rounded-l-[6px]' : 'ml-0 border-l-transparent',
                  !endsAfter ? 'mr-1 rounded-r-[6px]' : 'mr-0',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{
                  gridColumn: `${cols.start + 1} / ${cols.end + 2}`,
                  background: evStyle.background,
                  borderLeftColor: !startsBefore ? evStyle.borderLeftColor : 'transparent',
                  willChange: 'filter',
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onEventClick(event);
                }}
                title={event.title}
              >
                {cat?.icon && (
                  <span className="material-icons text-[10px] opacity-80 shrink-0">{cat.icon}</span>
                )}
                <span className="truncate">{event.title}</span>
              </Pressable>
            );
          })}
        </div>
      )}

      {/* ── モバイル: アジェンダリスト表示 ──────────────────── */}
      {isMobile && (
        <div className="flex-1 overflow-y-auto divide-y divide-border/60">
          {/* 連日予定ストリップ（週内で一度だけ表示）。
            単日の終日イベントは日別リスト側にのみ出し、二重表示を避ける */}
          {multiDayStripInWeek.length > 0 && (
            <div className="px-3 py-2.5 flex flex-col gap-1.5 bg-card/25">
              <span className="text-[10px] font-medium tracking-widest text-text-muted/70 px-1">
                連日の予定
              </span>
              {multiDayStripInWeek.map((event) => {
                const style = getEventStyle(event.categoryId, categories);
                const last = getEventLastDay(event);
                const rangeLabel = isSameDay(event.startAt, last)
                  ? format(event.startAt, 'M/d(E)', { locale: ja })
                  : `${format(event.startAt, 'M/d(E)', { locale: ja })}〜${format(last, 'M/d(E)', { locale: ja })}`;
                return (
                  <Pressable
                    key={event.id}
                    className="w-full text-left flex items-center gap-2.5 pl-3 pr-3 py-2 rounded-[8px] border-l-[3px] transition-opacity active:opacity-70 min-h-[44px]"
                    style={style}
                    onClick={() => onEventClick(event)}
                  >
                    <span className="text-[13px] font-medium text-white truncate flex-1">
                      {event.title}
                    </span>
                    <span className="text-[11px] font-num text-white/55 shrink-0">
                      {rangeLabel}
                    </span>
                  </Pressable>
                );
              })}
            </div>
          )}

          {days.map((day, i) => {
            /* 複数日対応: 当日の範囲内にある全イベントを取得 */
            const daySchedules = schedules
              .filter((s) => eventOccupiesDay(s, day))
              .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
            const isCurrentDay = isToday(day);

            return (
              <div key={day.toISOString()}>
                <div
                  className={`flex items-center gap-2 px-4 py-2 ${
                    isCurrentDay ? 'bg-primary/8' : 'bg-card/40'
                  }`}
                >
                  <span
                    className={`text-[10px] font-medium tracking-widest ${getDowColorClass(i)}/60`}
                  >
                    {DOW_LABELS[i]}
                  </span>
                  <span
                    className={`text-[14px] font-medium font-num ${
                      isCurrentDay ? 'text-brand-2' : getDowColorClass(i)
                    }`}
                  >
                    {format(day, 'M/d', { locale: ja })}
                  </span>
                  {isCurrentDay && <Badge variant="primary">今日</Badge>}
                  {/* 予定がある日: 日付ヘッダー右端の追加ボタン（編集権限がある場合のみ） */}
                  {onDateClick && daySchedules.length > 0 && (
                    <Button
                      variant="subtle"
                      size="icon-sm"
                      onClick={() => onDateClick(day)}
                      className="ml-auto -my-1"
                      aria-label={`${format(day, 'M月d日', { locale: ja })}に予定を追加`}
                    >
                      <Icon name="add" size={18} />
                    </Button>
                  )}
                </div>

                {daySchedules.length === 0 ? (
                  onDateClick ? (
                    /* 予定が無い日: 追加を促す空状態行（タップで作成モーダル） */
                    <Pressable
                      onClick={() => onDateClick(day)}
                      className="w-full text-left flex items-center gap-2 px-5 py-2.5 min-h-[44px] text-[12px] text-text-muted/45 active:text-accent transition-colors"
                    >
                      <Icon name="add" size={15} />
                      <span>予定を追加</span>
                    </Pressable>
                  ) : (
                    <div className="px-5 py-3 text-[12px] text-text-muted/40">—</div>
                  )
                ) : (
                  <div className="px-3 py-2 flex flex-col gap-1.5">
                    {daySchedules.map((s) => {
                      const style = getEventStyle(s.categoryId, categories);
                      const cat = categories.find((c) => c.id === s.categoryId);
                      const isMulti = isMultiDayEvent(s);
                      const isContinuation = isMulti && !isSameDay(s.startAt, day);

                      /* 継続日: 薄い 1 行チップ（n/総日目） */
                      if (isContinuation) {
                        return (
                          <Pressable
                            key={s.id}
                            className="w-full text-left flex items-center gap-2.5 px-3 h-8 rounded-[8px] border-l-[3px] opacity-60 transition-opacity active:opacity-40"
                            style={{
                              borderLeftColor: style.borderLeftColor,
                              background: 'transparent',
                            }}
                            onClick={() => onEventClick(s)}
                          >
                            <span className="text-[12px] font-medium text-text-muted truncate flex-1">
                              {s.title}
                            </span>
                            <span className="text-[10px] font-num text-text-muted/70 shrink-0">
                              {getEventDayIndex(s, day)}/{getEventDayCount(s)}日目
                            </span>
                          </Pressable>
                        );
                      }

                      /* 開始日 or 単日: 通常カード（複数日の開始日は開始マーク付き） */
                      return (
                        <Pressable
                          key={s.id}
                          className="w-full text-left flex items-center gap-3 px-3 py-2.5 rounded-[8px] border-l-[3px] transition-opacity active:opacity-70 min-h-[44px]"
                          style={style}
                          onClick={() => onEventClick(s)}
                        >
                          {cat?.icon && (
                            <span className="material-icons text-[14px] opacity-80 shrink-0">
                              {cat.icon}
                            </span>
                          )}
                          <span className="text-[12px] font-num text-white/60 shrink-0 w-10">
                            {s.allDay ? '終日' : format(s.startAt, 'HH:mm')}
                          </span>
                          <span className="text-[14px] font-medium text-white truncate flex-1 flex items-center gap-1.5">
                            {isMulti && (
                              <Icon
                                name="chevron_right"
                                size={14}
                                className="text-white/50 shrink-0"
                              />
                            )}
                            <span className="truncate">{s.title}</span>
                          </span>
                        </Pressable>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ── デスクトップ: 単日イベントのグリッド ────────────── */}
      {!isMobile && (
        <div className="grid min-h-0 flex-1 grid-cols-7 overflow-y-auto">
          {days.map((day) => {
            const daySingleSchedules = singleDaySchedules
              .filter((s) => eventOccupiesDay(s, day))
              .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
            const isCurrentDay = isToday(day);

            return (
              <div
                key={day.toISOString()}
                className={`flex cursor-pointer flex-col gap-1.5 border-r border-border px-1.75 py-2 transition-colors duration-(--duration-fast) ease-out last:border-r-0 ${isCurrentDay ? 'bg-primary/6' : 'hover:bg-surface-2'}`}
                onClick={() => onDateClick?.(day)}
              >
                {daySingleSchedules.length === 0 ? (
                  <span className="pt-1.5 text-center text-[0.74rem] text-text-disabled">
                    ＋ 追加
                  </span>
                ) : (
                  daySingleSchedules.map((s) => {
                    const evStyle = getEventStyle(s.categoryId, categories);
                    const cat = categories.find((c) => c.id === s.categoryId);
                    return (
                      <Pressable
                        key={s.id}
                        className="flex w-full flex-col gap-0.5 rounded-sm border-l-[3px] border-l-(--evt) bg-(--evt-bg) px-2.5 py-2 text-left transition-[filter,translate] duration-(--duration-fast) ease-out animate-[pop-scale_var(--duration-base)_var(--ease-spring)_both] hover:-translate-y-px hover:brightness-[1.16]"
                        style={
                          {
                            '--evt': evStyle.borderLeftColor,
                            '--evt-bg': evStyle.background,
                          } as React.CSSProperties
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          onEventClick(s);
                        }}
                        title={s.title}
                      >
                        <div className="flex items-center gap-1.25">
                          {cat?.icon && (
                            <span
                              className="material-icons text-[12px] opacity-80 shrink-0"
                              style={{ color: evStyle.borderLeftColor }}
                            >
                              {cat.icon}
                            </span>
                          )}
                          <span className="font-num text-[0.74rem] font-semibold text-text-2">
                            {format(s.startAt, 'HH:mm')}
                          </span>
                        </div>
                        <span className="text-[0.82rem] leading-[1.3] font-semibold text-text">
                          {s.title}
                        </span>
                      </Pressable>
                    );
                  })
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
