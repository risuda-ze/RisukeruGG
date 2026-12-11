'use client';

import type { KeyboardEvent } from 'react';
import UrgencyChip from '@/components/kanban/UrgencyChip';
import { Button } from '@/components/ui/Button';
import { doneStatusIds, dueDayOf, formatDue, listRowLabel } from '@/lib/taskItems/list';
import { getUrgencyLevel } from '@/lib/urgency';
import type { Category, TaskStatus, TeamMember } from '@/types/entities';
import type { TaskItem } from '@/types/taskItems';
import { AssigneeLabel, CategoryChip, StatusLabel } from './TaskItemLabels';

const HEADERS = ['状態', 'カテゴリ', 'タイトル', '締切', '担当者', '緊急度'];

interface Props {
  /** 並べ終えたタスク */
  items: readonly TaskItem[];
  statuses: readonly TaskStatus[];
  categories: readonly Category[];
  members: readonly TeamMember[];
  /** 最上位タスクの ID → タイトル */
  rootTitles: ReadonlyMap<string, string>;
  onOpen: (itemId: string) => void;
}

/**
 * タスクの一覧。親子を区別せず 1 タスク 1 行で出す。md 以上は表、md 未満はリスト。
 * 行はフォーカスでき、Enter で詳細を開く。上下の矢印キーで行を移動する。
 */
export function TaskItemList({ items, statuses, categories, members, rootTitles, onOpen }: Props) {
  const doneIds = doneStatusIds(statuses);
  const rows = items.map((item) => {
    const status = statuses.find((s) => s.id === item.columnId);
    const dueDay = dueDayOf(item);
    const rootId = item.ancestorIds[0];
    return {
      item,
      status,
      category: categories.find((c) => c.id === item.categoryId),
      rootTitle: rootId ? rootTitles.get(rootId) : undefined,
      due: formatDue(item),
      label: listRowLabel(item, status?.name ?? '—'),
      urgency: (
        <UrgencyChip level={getUrgencyLevel(dueDay, doneIds.has(item.columnId))} dueDate={dueDay} />
      ),
    };
  });

  function onRowKeyDown(e: KeyboardEvent<HTMLTableRowElement>, itemId: string) {
    const focus = (el: Element | null) => {
      if (el instanceof HTMLElement) el.focus();
    };
    switch (e.key) {
      case 'ArrowDown':
        focus(e.currentTarget.nextElementSibling);
        break;
      case 'ArrowUp':
        focus(e.currentTarget.previousElementSibling);
        break;
      case 'Enter':
      case ' ':
        onOpen(itemId);
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  return (
    <>
      <table
        data-testid="task-item-list"
        className="hidden w-full border-collapse text-left text-[13px] text-text md:table"
      >
        <thead>
          <tr className="border-b border-border bg-surface">
            {HEADERS.map((label) => (
              <th
                key={label}
                scope="col"
                className="px-3 py-2 text-[11px] font-semibold whitespace-nowrap text-text-muted first:pl-7"
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ item, status, category, rootTitle, due, label, urgency }) => (
            <tr
              key={item.id}
              data-testid="task-item-row"
              data-item-id={item.id}
              tabIndex={0}
              aria-label={label}
              onClick={() => onOpen(item.id)}
              onKeyDown={(e) => onRowKeyDown(e, item.id)}
              className="cursor-pointer border-b border-border outline-none even:bg-surface hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand"
            >
              <td className="px-3 py-2.5 pl-7 whitespace-nowrap">
                <StatusLabel status={status} />
              </td>
              <td className="px-3 py-2.5">
                <CategoryChip category={category} />
              </td>
              <td className="w-full max-w-0 px-3 py-2.5">
                {rootTitle && (
                  <div className="text-caption truncate text-text-2" data-testid="task-item-root">
                    {rootTitle}
                  </div>
                )}
                <div className="truncate font-semibold">{item.title}</div>
              </td>
              <td className="font-num px-3 py-2.5 whitespace-nowrap">{due}</td>
              <td className="px-3 py-2.5 whitespace-nowrap">
                <AssigneeLabel assigneeId={item.assigneeId} members={members} />
              </td>
              <td className="px-3 py-2.5 whitespace-nowrap">{urgency}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul data-testid="task-item-list-mobile" className="md:hidden">
        {rows.map(({ item, status, rootTitle, due, label, urgency }) => (
          <li key={item.id} className="border-b border-border even:bg-surface">
            <Button
              variant="ghost"
              aria-label={label}
              onClick={() => onOpen(item.id)}
              className="h-auto w-full flex-col items-stretch gap-1 rounded-none border-transparent px-4 py-3 text-left text-[13px] font-normal whitespace-normal"
            >
              {rootTitle && <span className="text-caption truncate text-text-2">{rootTitle}</span>}
              <span className="truncate font-semibold">{item.title}</span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-text-2">
                <StatusLabel status={status} />
                {due && <span className="font-num">{due}</span>}
                <AssigneeLabel assigneeId={item.assigneeId} members={members} />
                {urgency}
              </span>
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}
