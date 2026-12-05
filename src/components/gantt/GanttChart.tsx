'use client';

import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { format, isWeekend } from 'date-fns';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Icon } from '@/components/ui/Icon';
import {
  barLabel,
  barPosition,
  buildGanttRows,
  dayIndex,
  formatItemDates,
  ganttDays,
  isSearching,
  type GanttRange,
  type GanttRow,
  type GanttSearch,
  type GanttSort,
  type GanttSortKey,
} from '@/lib/taskItems/gantt';
import { cn } from '@/lib/utils/cn';
import type { Category, TaskStatus, TeamMember } from '@/types/entities';
import type { TaskItem } from '@/types/taskItems';
import { useGanttScroll } from './useGanttScroll';

/** 1 日の幅と行の高さ（px） */
const DAY_WIDTH = 28;
const ROW_HEIGHT = 36;
/** 左の列: タイトル・状態・開始日・締切・担当者・カテゴリ */
const LEFT_COLUMNS = [220, 108, 112, 112, 44, 72];
const LEFT_WIDTH = LEFT_COLUMNS.reduce((a, b) => a + b, 0);
const LEFT_TEMPLATE = LEFT_COLUMNS.map((w) => `${w}px`).join(' ');
/** sortKey を持つ列は、見出しで並び替えられる */
const HEADERS: Array<{ label: string; sortKey?: GanttSortKey }> = [
  { label: 'タイトル', sortKey: 'title' },
  { label: '状態', sortKey: 'status' },
  { label: '開始日', sortKey: 'startAt' },
  { label: '締切', sortKey: 'dueAt' },
  { label: '担当' },
  { label: 'カテゴリ' },
];

interface Props {
  items: TaskItem[];
  range: GanttRange;
  today: Date;
  statuses: TaskStatus[];
  categories: Category[];
  members: TeamMember[];
  search?: GanttSearch;
  onOpen: (itemId: string) => void;
  /** 時間軸の端まで来たとき */
  onExtend: (direction: 'past' | 'future') => void;
}

/**
 * ガントチャート（PC）。左にタスクの列、右に日単位の時間軸を CSS grid で並べる。
 * 行は roving tabindex で、↑↓ で移動、→← で親の開閉、Enter / Space で詳細を開く。
 * 列見出しで最上位を並び替える（子は order のまま）。
 */
export function GanttChart({
  items,
  range,
  today,
  statuses,
  categories,
  members,
  search,
  onOpen,
  onExtend,
}: Props) {
  // 開閉は保存しない（開き直すと全展開に戻る）
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(new Set());
  const [activeIndex, setActiveIndex] = useState(0);
  // 初期は開始日の早い順
  const [sort, setSort] = useState<GanttSort>({ key: 'startAt', desc: false });
  const scrollRef = useRef<HTMLDivElement>(null);
  const onScroll = useGanttScroll(scrollRef, {
    range,
    today,
    axis: 'x',
    daySize: DAY_WIDTH,
    leadDays: 7,
    onExtend,
  });

  const days = useMemo(() => ganttDays(range), [range]);
  const rows = useMemo(
    () =>
      buildGanttRows(items, {
        collapsedIds,
        sort,
        statusOrder: new Map(statuses.map((s) => [s.id, s.order])),
        search,
      }),
    [items, collapsedIds, sort, statuses, search]
  );
  const todayIndex = dayIndex(today, range);
  const timelineTemplate = `repeat(${days.length}, ${DAY_WIDTH}px)`;
  const focusable = Math.min(activeIndex, rows.length - 1);

  function toggle(id: string) {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function onRowKeyDown(e: KeyboardEvent<HTMLDivElement>, row: GanttRow) {
    // 行の中のボタンのキー操作は奪わない
    if (e.target !== e.currentTarget) return;
    const collapsed = collapsedIds.has(row.item.id);
    const focusSibling = (el: Element | null) => {
      if (el instanceof HTMLElement) el.focus();
    };
    switch (e.key) {
      case 'ArrowDown':
        focusSibling(e.currentTarget.nextElementSibling);
        break;
      case 'ArrowUp':
        focusSibling(e.currentTarget.previousElementSibling);
        break;
      case 'ArrowRight':
        if (row.hasChildren && collapsed) toggle(row.item.id);
        break;
      case 'ArrowLeft':
        if (row.hasChildren && !collapsed) toggle(row.item.id);
        break;
      case 'Enter':
      case ' ':
        onOpen(row.item.id);
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  return (
    <Card noPadding className="flex max-h-full flex-col">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        role="treegrid"
        aria-label="ガントチャート"
        data-testid="gantt-chart"
        className="relative min-h-0 overflow-auto [overflow-anchor:none]"
      >
        <div className="relative" style={{ width: LEFT_WIDTH + days.length * DAY_WIDTH }}>
          {/* 見出し */}
          <div role="row" className="sticky top-0 z-[3] flex border-b border-border bg-surface">
            <div
              className="sticky left-0 z-[1] grid shrink-0 border-r border-border bg-surface"
              style={{ gridTemplateColumns: LEFT_TEMPLATE, height: ROW_HEIGHT }}
            >
              {HEADERS.map(({ label, sortKey }) => {
                const active = sortKey === sort.key;
                return (
                  <div
                    key={label}
                    role="columnheader"
                    aria-sort={
                      !sortKey
                        ? undefined
                        : !active
                          ? 'none'
                          : sort.desc
                            ? 'descending'
                            : 'ascending'
                    }
                    className="flex items-center text-[11px] font-semibold text-text-muted"
                  >
                    {sortKey ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        // 押すと昇順、同じ列をもう一度押すと降順
                        onClick={() => setSort({ key: sortKey, desc: active && !sort.desc })}
                        className="h-full w-full justify-start gap-1 rounded-none border-transparent px-2 text-[11px] text-text-muted"
                      >
                        {label}
                        {active && (
                          <Icon
                            name={sort.desc ? 'keyboard_arrow_down' : 'keyboard_arrow_up'}
                            size={13}
                          />
                        )}
                      </Button>
                    ) : (
                      <span className="px-2">{label}</span>
                    )}
                  </div>
                );
              })}
            </div>
            <div
              role="columnheader"
              aria-label="日付"
              className="grid"
              style={{ gridTemplateColumns: timelineTemplate }}
            >
              {days.map((day, i) => (
                <div
                  key={day.getTime()}
                  className={cn(
                    'flex flex-col items-center justify-center text-[10px] leading-tight text-text-muted',
                    isWeekend(day) && 'bg-surface-2',
                    i === todayIndex && 'font-bold text-text'
                  )}
                >
                  <span>{i === 0 || day.getDate() === 1 ? format(day, 'M月') : ''}</span>
                  <span className="font-num">{day.getDate()}</span>
                </div>
              ))}
            </div>
          </div>

          {/* 今日線 */}
          {todayIndex !== null && (
            <div
              data-testid="gantt-today-line"
              aria-hidden="true"
              className="pointer-events-none absolute top-0 bottom-0 z-[1] w-0.5 bg-danger"
              style={{ left: LEFT_WIDTH + todayIndex * DAY_WIDTH + DAY_WIDTH / 2 - 1 }}
            />
          )}

          <div role="rowgroup">
            {rows.map((row, i) => (
              <Row
                key={row.item.id}
                row={row}
                range={range}
                timelineTemplate={timelineTemplate}
                status={statuses.find((s) => s.id === row.item.columnId)}
                category={categories.find((c) => c.id === row.item.categoryId)}
                assignee={members.find((m) => m.userId === row.item.assigneeId)}
                collapsed={collapsedIds.has(row.item.id)}
                tabIndex={i === focusable ? 0 : -1}
                onFocus={() => setActiveIndex(i)}
                onKeyDown={(e) => onRowKeyDown(e, row)}
                onToggle={() => toggle(row.item.id)}
                onOpen={() => onOpen(row.item.id)}
              />
            ))}
          </div>
          {rows.length === 0 && (
            <p
              className="sticky left-0 px-4 py-10 text-sm text-text-muted"
              style={{ width: LEFT_WIDTH }}
            >
              {isSearching(search)
                ? '条件に一致するタスクはありません'
                : 'この期間のタスクはありません'}
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}

interface RowProps {
  row: GanttRow;
  range: GanttRange;
  timelineTemplate: string;
  status: TaskStatus | undefined;
  category: Category | undefined;
  assignee: TeamMember | undefined;
  collapsed: boolean;
  tabIndex: number;
  onFocus: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  onToggle: () => void;
  onOpen: () => void;
}

function Row({
  row,
  range,
  timelineTemplate,
  status,
  category,
  assignee,
  collapsed,
  tabIndex,
  onFocus,
  onKeyDown,
  onToggle,
  onOpen,
}: RowProps) {
  const { item, depth, hasChildren } = row;
  const dates = formatItemDates(item);
  const bar = barPosition(item, range);
  const statusName = status?.name ?? '—';

  return (
    <div
      role="row"
      aria-level={depth + 1}
      aria-expanded={hasChildren ? !collapsed : undefined}
      data-testid="gantt-row"
      data-item-id={item.id}
      tabIndex={tabIndex}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      onClick={onOpen}
      className="group flex cursor-pointer border-b border-border outline-none focus-visible:bg-surface-2 hover:bg-surface"
      style={{ height: ROW_HEIGHT }}
    >
      <div
        className="sticky left-0 z-[2] grid shrink-0 border-r border-border bg-card text-[12px] text-text group-hover:bg-surface group-focus-visible:bg-surface-2"
        style={{ gridTemplateColumns: LEFT_TEMPLATE }}
      >
        <div
          role="gridcell"
          className="flex min-w-0 items-center gap-1 pr-2"
          style={{ paddingLeft: depth * 16 }}
        >
          {hasChildren ? (
            <Button
              variant="ghost"
              size="icon-sm"
              tabIndex={-1}
              aria-label={collapsed ? '子タスクを開く' : '子タスクを閉じる'}
              onClick={(e) => {
                e.stopPropagation();
                onToggle();
              }}
              className="border-transparent text-text-muted"
            >
              <Icon name={collapsed ? 'chevron_right' : 'chevron_down'} size={13} />
            </Button>
          ) : (
            <span className="size-9 shrink-0" />
          )}
          <span className="truncate font-medium" title={item.title}>
            {item.title}
          </span>
        </div>
        <div role="gridcell" className="flex min-w-0 items-center gap-1 px-2">
          {status?.icon && (
            <span
              className="material-icons shrink-0 text-[14px]"
              style={{ color: status.color }}
              aria-hidden="true"
            >
              {status.icon}
            </span>
          )}
          <span className="truncate">{statusName}</span>
        </div>
        <div role="gridcell" className="font-num flex items-center px-2 text-[11px] text-text-2">
          {dates?.start ?? ''}
        </div>
        <div role="gridcell" className="font-num flex items-center px-2 text-[11px] text-text-2">
          {dates?.due ?? ''}
        </div>
        <div
          role="gridcell"
          className="flex items-center justify-center"
          title={assignee?.displayName}
        >
          {assignee && (
            <>
              <Avatar initials={assignee.displayName} src={assignee.avatarUrl} size="sm" />
              <span className="sr-only">{assignee.displayName}</span>
            </>
          )}
        </div>
        <div role="gridcell" className="flex min-w-0 items-center px-2" title={category?.name}>
          {category?.icon ? (
            <>
              <span className="material-icons text-[15px] text-text-2" aria-hidden="true">
                {category.icon}
              </span>
              <span className="sr-only">{category.name}</span>
            </>
          ) : (
            // アイコンのないカテゴリは名前を出す
            <span className="truncate text-[10px] text-text-2">{category?.name ?? ''}</span>
          )}
        </div>
      </div>
      <div
        role="gridcell"
        className="grid items-center"
        style={{
          gridTemplateColumns: timelineTemplate,
          backgroundImage: 'linear-gradient(to right, var(--border) 1px, transparent 1px)',
          backgroundSize: `${DAY_WIDTH}px 100%`,
        }}
      >
        {bar && (
          <div
            role="img"
            aria-label={barLabel(item, statusName)}
            data-testid="gantt-bar"
            className="h-4 rounded-sm"
            style={{
              gridColumn: `${bar.startIndex + 1} / span ${bar.span}`,
              background: status?.color ?? 'var(--border-strong)',
            }}
          />
        )}
      </div>
    </div>
  );
}
