'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { endOfDay } from 'date-fns';
import { AddTaskItemModal } from '@/components/gantt/AddTaskItemModal';
import { GanttChart } from '@/components/gantt/GanttChart';
import { GanttMobile } from '@/components/gantt/GanttMobile';
import { TaskItemDrawer } from '@/components/gantt/TaskItemDrawer';
import { TopBar } from '@/components/layout/TopBar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Dropdown } from '@/components/ui/Dropdown';
import { Icon } from '@/components/ui/Icon';
import { Input } from '@/components/ui/Input';
import { Spinner } from '@/components/ui/Spinner';
import { useTaskItemContext } from '@/hooks/useTaskItemContext';
import {
  EMPTY_GANTT_SEARCH,
  barPosition,
  extendGanttRange,
  ganttRangeAround,
  type GanttSearch,
} from '@/lib/taskItems/gantt';
import { useAuthStore } from '@/stores/auth';
import { useCategoryStore } from '@/stores/categories';
import { useTaskItemsStore } from '@/stores/taskItems';
import { useTaskStatusesStore } from '@/stores/taskStatuses';

/** ガントチャート(β)（/gantt）。タスク詳細は /gantt?item={id} のドロワーで開く */
export default function GanttPage() {
  // useSearchParams を使うので Suspense で包む
  return (
    <Suspense fallback={null}>
      <GanttContent />
    </Suspense>
  );
}

function GanttContent() {
  const router = useRouter();
  const itemId = useSearchParams().get('item');
  const teamId = useAuthStore((s) => s.currentTeam?.id);
  const members = useAuthStore((s) => s.members);
  const { canWrite } = useTaskItemContext();
  const dated = useTaskItemsStore((s) => s.dated);
  const undated = useTaskItemsStore((s) => s.undated);
  const loading = useTaskItemsStore((s) => s.loading);
  const loadError = useTaskItemsStore((s) => s.error);
  const subscribeItems = useTaskItemsStore((s) => s.subscribe);
  const statuses = useTaskStatusesStore((s) => s.statuses);
  const subscribeStatuses = useTaskStatusesStore((s) => s.subscribe);
  const categories = useCategoryStore((s) => s.categories);
  const subscribeCategories = useCategoryStore((s) => s.subscribe);

  const [today] = useState(() => new Date());
  const [adding, setAdding] = useState(false);
  // 初回は当日の前後 1 か月。時間軸の端まで来たら、その方向に 1 か月広げる
  const [range, setRange] = useState(() => ganttRangeAround(today));
  const [search, setSearch] = useState<GanttSearch>(EMPTY_GANTT_SEARCH);
  const onExtend = (direction: 'past' | 'future') =>
    setRange((r) => extendGanttRange(r, direction));

  useEffect(() => {
    if (!teamId) return;
    const unsubs = [
      subscribeItems(teamId, range.from, endOfDay(range.to)),
      subscribeStatuses(teamId),
      subscribeCategories(teamId),
    ];
    return () => unsubs.forEach((unsub) => unsub());
  }, [teamId, range, subscribeItems, subscribeStatuses, subscribeCategories]);

  // 範囲の境界に触れるだけで、範囲内の日を占めないタスクは出さない
  const items = useMemo(
    () => [...dated.filter((i) => barPosition(i, range) !== null), ...undated],
    [dated, undated, range]
  );

  const openItem = (id: string) => router.push(`/gantt?item=${encodeURIComponent(id)}`);

  if (!teamId) {
    return (
      <div className="flex flex-1 flex-col overflow-hidden">
        <TopBar title="ガントチャート" />
        <div className="max-w-lg flex-1 overflow-y-auto px-4 py-6 md:px-7">
          <Card>
            <p className="text-sm text-text-muted">
              チームに参加すると、タスクをガントチャートで管理できます。
            </p>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <TopBar title="ガントチャート" subtitle="タスクを日付の軸で見る（β）">
        {canWrite && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Icon name="add" size={14} />
            タスクを追加
          </Button>
        )}
      </TopBar>
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 py-4 md:px-7">
        <p className="flex shrink-0 items-center gap-1.5 text-[11px] text-text-muted">
          <Badge variant="info">β</Badge>
          ここで作ったタスクだけが表示されます。Discord への通知と締切のリマインドは届きません。
        </p>
        {loadError ? (
          <p role="alert" className="text-sm text-danger">
            {loadError}
          </p>
        ) : loading ? (
          <div className="flex justify-center py-16">
            <Spinner size="lg" />
          </div>
        ) : (
          <>
            {/* 検索。読み込み済みのタスクを画面側で絞る（条件同士は AND） */}
            <div role="search" className="grid shrink-0 grid-cols-2 gap-2 md:flex">
              <div className="col-span-2 md:w-64">
                <Input
                  type="search"
                  aria-label="タイトルで検索"
                  placeholder="タイトルで検索"
                  value={search.title}
                  onChange={(e) => setSearch((s) => ({ ...s, title: e.target.value }))}
                />
              </div>
              <div className="md:w-48">
                <Dropdown
                  aria-label="担当者で絞り込む"
                  scroll
                  value={search.assigneeId}
                  options={[
                    { value: '', label: '担当者: すべて' },
                    ...members.map((m) => ({ value: m.userId, label: m.displayName })),
                  ]}
                  onChange={(assigneeId) => setSearch((s) => ({ ...s, assigneeId }))}
                />
              </div>
              <div className="md:w-48">
                <Dropdown
                  aria-label="カテゴリで絞り込む"
                  scroll
                  value={search.categoryId}
                  options={[
                    { value: '', label: 'カテゴリ: すべて' },
                    ...categories.map((c) => ({ value: c.id, label: c.name })),
                  ]}
                  onChange={(categoryId) => setSearch((s) => ({ ...s, categoryId }))}
                />
              </div>
            </div>
            {/* md 未満は縦横を入れ替えたモバイル表示 */}
            <div className="hidden min-h-0 flex-1 md:block">
              <GanttChart
                items={items}
                range={range}
                today={today}
                statuses={statuses}
                categories={categories}
                members={members}
                search={search}
                onOpen={openItem}
                onExtend={onExtend}
              />
            </div>
            <div className="min-h-0 flex-1 md:hidden">
              <GanttMobile
                items={items}
                range={range}
                today={today}
                statuses={statuses}
                search={search}
                onOpen={openItem}
                onExtend={onExtend}
              />
            </div>
          </>
        )}
      </div>

      {adding && <AddTaskItemModal onClose={() => setAdding(false)} />}
      {itemId && (
        <TaskItemDrawer
          itemId={itemId}
          items={items}
          onClose={() => router.push('/gantt')}
          onOpenItem={openItem}
        />
      )}
    </div>
  );
}
