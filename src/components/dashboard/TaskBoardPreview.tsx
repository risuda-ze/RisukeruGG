'use client';

import Link from 'next/link';
import { format } from 'date-fns';
import { ja } from 'date-fns/locale';
import { AssigneeLabel, CategoryChip } from '@/components/gantt/TaskItemLabels';
import { Card } from '@/components/ui/Card';
import { dueDayOf } from '@/lib/taskItems/list';
import type { Category, TeamMember } from '@/types/entities';
import type { TaskItem } from '@/types/taskItems';

interface TaskBoardPreviewProps {
  /** 出すタスク（未完了で子を持たないタスクを、締切の早い順に並べたもの） */
  items: readonly TaskItem[];
  /** 最上位タスクの ID → タイトル */
  rootTitles: ReadonlyMap<string, string>;
  categories: readonly Category[];
  members: readonly TeamMember[];
}

/** ダッシュボードの「締切が近いタスク」。カードを押すと一覧でそのタスクの詳細を開く */
export function TaskBoardPreview({
  items,
  rootTitles,
  categories,
  members,
}: TaskBoardPreviewProps) {
  if (items.length === 0) {
    return <p className="py-4 text-center text-[12px] text-text-muted">タスクはありません</p>;
  }

  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item) => {
        const rootId = item.ancestorIds[0];
        const rootTitle = rootId ? rootTitles.get(rootId) : undefined;
        const dueDay = dueDayOf(item);
        return (
          <li key={item.id}>
            <Link
              href={`/gantt/list?item=${encodeURIComponent(item.id)}`}
              data-testid="upcoming-task-item"
              className="block h-full rounded-lg no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              <Card interactive noPadding className="flex h-full flex-col items-start gap-2 p-4">
                <div className="w-full min-w-0">
                  {rootTitle && <p className="text-caption truncate text-text-2">{rootTitle}</p>}
                  <p className="line-clamp-2 text-sm font-semibold text-text">{item.title}</p>
                </div>
                <CategoryChip category={categories.find((c) => c.id === item.categoryId)} />
                {dueDay && (
                  <p className="text-[11px] text-text-muted">
                    {format(dueDay, 'M月d日（E）', { locale: ja })}
                  </p>
                )}
                <div className="max-w-full text-[11px] text-text-muted">
                  <AssigneeLabel assigneeId={item.assigneeId} members={members} />
                </div>
              </Card>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
