'use client';

import { useMemo, useRef, useState } from 'react';
import { format, isWeekend } from 'date-fns';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Icon } from '@/components/ui/Icon';
import {
  barLabel,
  barPosition,
  buildGanttRows,
  dayIndex,
  ganttDays,
  isSearching,
  type GanttRange,
  type GanttSearch,
} from '@/lib/taskItems/gantt';
import { cn } from '@/lib/utils/cn';
import type { TaskStatus } from '@/types/entities';
import type { TaskItem } from '@/types/taskItems';
import { useGanttScroll } from './useGanttScroll';

/** 1 日の高さ、列の幅（固定）、日付の列の幅（px） */
const DAY_HEIGHT = 28;
const COLUMN_WIDTH = 104;
const DATE_WIDTH = 52;
/** 見出し: 詳細を開くボタン（48）+ 開閉ボタン（44） */
const HEADER_HEIGHT = 92;

interface Props {
  items: TaskItem[];
  range: GanttRange;
  today: Date;
  statuses: TaskStatus[];
  search?: GanttSearch;
  onOpen: (itemId: string) => void;
  /** 時間軸の端（上下）まで来たとき */
  onExtend: (direction: 'past' | 'future') => void;
}

/**
 * ガントチャート（モバイル）。縦が日付、横がタスクで、タスク 1 件が 1 列になる。
 * 親の列の右に子の列を並べ、親の見出しで子の列を開閉する。並びは初期の並びのまま。
 */
export function GanttMobile({ items, range, today, statuses, search, onOpen, onExtend }: Props) {
  // 開閉は保存しない（開き直すと全展開に戻る）
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  const onScroll = useGanttScroll(scrollRef, {
    range,
    today,
    axis: 'y',
    daySize: DAY_HEIGHT,
    leadDays: 3,
    onExtend,
  });

  const days = useMemo(() => ganttDays(range), [range]);
  const columns = useMemo(
    () => buildGanttRows(items, { collapsedIds, search }),
    [items, collapsedIds, search]
  );
  const todayIndex = dayIndex(today, range);

  function toggle(id: string) {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  return (
    <Card noPadding className="flex max-h-full flex-col">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        role="group"
        aria-label="ガントチャート"
        data-testid="gantt-mobile"
        className="relative min-h-0 overflow-auto [overflow-anchor:none]"
      >
        <div
          className="relative min-w-full"
          style={{ width: DATE_WIDTH + columns.length * COLUMN_WIDTH }}
        >
          {/* 見出し */}
          <div
            className="sticky top-0 z-[3] flex border-b border-border bg-surface"
            style={{ height: HEADER_HEIGHT }}
          >
            <div
              className="sticky left-0 z-[1] flex shrink-0 items-end border-r border-border bg-surface px-1.5 pb-1 text-[10px] font-semibold text-text-muted"
              style={{ width: DATE_WIDTH }}
            >
              日付
            </div>
            {columns.map(({ item, depth, hasChildren }) => {
              const status = statuses.find((s) => s.id === item.columnId);
              const collapsed = collapsedIds.has(item.id);
              return (
                <div
                  key={item.id}
                  data-testid="gantt-mobile-column"
                  data-item-id={item.id}
                  data-depth={depth}
                  className={cn(
                    'flex shrink-0 flex-col border-r border-border',
                    // 子の列は面の色で親と区別する
                    depth > 0 && 'bg-surface-2'
                  )}
                  style={{ width: COLUMN_WIDTH }}
                >
                  <Button
                    variant="ghost"
                    onClick={() => onOpen(item.id)}
                    className="h-12 w-full flex-col items-stretch gap-0.5 rounded-none border-transparent px-1.5 text-left text-[11px]"
                  >
                    <span className="truncate leading-tight font-medium" title={item.title}>
                      {item.title}
                    </span>
                    <span className="flex min-w-0 items-center gap-0.5 text-[10px] leading-tight font-normal text-text-muted">
                      {status?.icon && (
                        <span
                          className="material-icons shrink-0 text-[12px]"
                          style={{ color: status.color }}
                          aria-hidden="true"
                        >
                          {status.icon}
                        </span>
                      )}
                      <span className="truncate">{status?.name ?? '—'}</span>
                    </span>
                  </Button>
                  {hasChildren && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-expanded={!collapsed}
                      aria-label={
                        collapsed
                          ? `${item.title}の子タスクを開く`
                          : `${item.title}の子タスクを閉じる`
                      }
                      onClick={() => toggle(item.id)}
                      className="w-full rounded-none border-transparent text-text-muted"
                    >
                      <Icon name={collapsed ? 'chevron_right' : 'chevron_left'} size={14} />
                    </Button>
                  )}
                </div>
              );
            })}
            {columns.length === 0 && (
              <p className="flex items-center px-3 text-[12px] text-text-muted">
                {isSearching(search)
                  ? '条件に一致するタスクはありません'
                  : 'この期間のタスクはありません'}
              </p>
            )}
          </div>

          <div className="relative flex" style={{ height: days.length * DAY_HEIGHT }}>
            {/* 今日線（横線） */}
            {todayIndex !== null && (
              <div
                data-testid="gantt-mobile-today-line"
                aria-hidden="true"
                className="pointer-events-none absolute right-0 left-0 z-[1] h-0.5 bg-danger"
                style={{ top: todayIndex * DAY_HEIGHT + DAY_HEIGHT / 2 - 1 }}
              />
            )}
            <div
              className="sticky left-0 z-[2] shrink-0 border-r border-border bg-card"
              style={{ width: DATE_WIDTH }}
            >
              {days.map((day, i) => (
                <div
                  key={day.getTime()}
                  className={cn(
                    'font-num flex items-center justify-end border-b border-border px-1.5 text-[10px] text-text-muted',
                    isWeekend(day) && 'bg-surface-2',
                    i === todayIndex && 'font-bold text-text'
                  )}
                  style={{ height: DAY_HEIGHT }}
                >
                  {format(day, 'M/d')}
                </div>
              ))}
            </div>
            {columns.map(({ item }) => {
              const status = statuses.find((s) => s.id === item.columnId);
              const bar = barPosition(item, range);
              return (
                <div
                  key={item.id}
                  className="relative shrink-0 border-r border-border"
                  style={{
                    width: COLUMN_WIDTH,
                    backgroundImage:
                      'linear-gradient(to bottom, transparent calc(100% - 1px), var(--border) calc(100% - 1px))',
                    backgroundSize: `100% ${DAY_HEIGHT}px`,
                  }}
                >
                  {bar && (
                    <div
                      role="img"
                      aria-label={barLabel(item, status?.name ?? '—')}
                      data-testid="gantt-mobile-bar"
                      className="absolute left-1/2 w-4 -translate-x-1/2 rounded-sm"
                      style={{
                        top: bar.startIndex * DAY_HEIGHT,
                        height: bar.span * DAY_HEIGHT,
                        background: status?.color ?? 'var(--border-strong)',
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Card>
  );
}
