'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AddTaskItemModal } from '@/components/gantt/AddTaskItemModal';
import { GanttSearchFields } from '@/components/gantt/GanttSearchFields';
import { GanttViewTabs } from '@/components/gantt/GanttViewTabs';
import { TaskItemDrawer } from '@/components/gantt/TaskItemDrawer';
import { TaskItemList } from '@/components/gantt/TaskItemList';
import { TopBar } from '@/components/layout/TopBar';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Icon } from '@/components/ui/Icon';
import { Spinner } from '@/components/ui/Spinner';
import { Switch } from '@/components/ui/Switch';
import { useTaskItemContext } from '@/hooks/useTaskItemContext';
import { useTaskItemRootTitles } from '@/hooks/useTaskItemRootTitles';
import { subscribeTaskItemsForList } from '@/lib/repositories/taskItems';
import { EMPTY_GANTT_SEARCH, type GanttSearch } from '@/lib/taskItems/gantt';
import { doneStatusIds, filterTaskItems, sortByDue } from '@/lib/taskItems/list';
import { useAuthStore } from '@/stores/auth';
import { useCategoryStore } from '@/stores/categories';
import { useTaskStatusesStore } from '@/stores/taskStatuses';
import type { TaskItem } from '@/types/taskItems';

const NO_ITEMS: TaskItem[] = [];

/** タスクの一覧（/gantt/list）。タスク詳細は /gantt/list?item={id} のドロワーで開く */
export default function TaskItemListPage() {
  // useSearchParams を使うので Suspense で包む
  return (
    <Suspense fallback={null}>
      <ListContent />
    </Suspense>
  );
}

function ListContent() {
  const router = useRouter();
  const params = useSearchParams();
  const itemId = params.get('item');
  const teamId = useAuthStore((s) => s.currentTeam?.id);
  const members = useAuthStore((s) => s.members);
  const { canWrite } = useTaskItemContext();
  const statuses = useTaskStatusesStore((s) => s.statuses);
  const statusesLoading = useTaskStatusesStore((s) => s.loading);
  const subscribeStatuses = useTaskStatusesStore((s) => s.subscribe);
  const categories = useCategoryStore((s) => s.categories);
  const subscribeCategories = useCategoryStore((s) => s.subscribe);

  // ?assignee={uid} で、担当者を指定して開ける
  const [search, setSearch] = useState<GanttSearch>(() => ({
    ...EMPTY_GANTT_SEARCH,
    assigneeId: params.get('assignee') ?? '',
  }));
  const [includeDone, setIncludeDone] = useState(false);
  const [adding, setAdding] = useState(false);
  /** 購読が届くまで null */
  const [loaded, setLoaded] = useState<TaskItem[] | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!teamId) return;
    const unsubs = [subscribeStatuses(teamId), subscribeCategories(teamId)];
    return () => unsubs.forEach((unsub) => unsub());
  }, [teamId, subscribeStatuses, subscribeCategories]);

  const doneIds = useMemo(() => doneStatusIds(statuses), [statuses]);
  // 配列のままだと状態の購読が届くたびに張り替えるので、文字列にして比べる
  const openStatusKey = statuses
    .filter((s) => !doneIds.has(s.id))
    .map((s) => s.id)
    .join('\n');

  // 初期は完了でない状態のタスクだけ、「完了を含める」では全件を購読する
  useEffect(() => {
    if (!teamId || statusesLoading) return;
    return subscribeTaskItemsForList(
      teamId,
      openStatusKey ? openStatusKey.split('\n') : [],
      includeDone,
      (items) => {
        setLoaded(items);
        setLoadError(false);
      },
      () => setLoadError(true)
    );
  }, [teamId, statusesLoading, openStatusKey, includeDone]);

  const items = loaded ?? NO_ITEMS;
  const { rootTitles, error: rootTitleError } = useTaskItemRootTitles(teamId, items);
  const rows = useMemo(
    () =>
      sortByDue(
        filterTaskItems(
          // 張り替えの結果が届くまでの間も、完了のタスクを出さない
          includeDone ? items : items.filter((i) => !doneIds.has(i.columnId)),
          search
        )
      ),
    [items, includeDone, doneIds, search]
  );

  const openItem = (id: string) => router.push(`/gantt/list?item=${encodeURIComponent(id)}`);

  if (!teamId) {
    return (
      <div className="flex flex-1 flex-col overflow-hidden">
        <TopBar title="タスク一覧" />
        <div className="max-w-lg flex-1 overflow-y-auto px-4 py-6 md:px-7">
          <Card>
            <p className="text-sm text-text-muted">
              チームに参加すると、タスクを一覧で管理できます。
            </p>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <TopBar title="タスク一覧" subtitle="タスクを締切の早い順に見る（β）">
        {canWrite && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Icon name="add" size={14} />
            タスクを追加
          </Button>
        )}
      </TopBar>
      {/* 絞り込みは一覧と一緒にスクロールさせる（モバイルで一覧の領域を狭めない） */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="border-b border-border bg-surface px-4 py-3 md:px-7">
          <GanttViewTabs current="list" />
          {/* 読み込み済みのタスクを画面側で絞る（条件同士は AND） */}
          <div role="search" className="flex flex-wrap items-end gap-3 pt-3">
            <GanttSearchFields
              search={search}
              onChange={setSearch}
              members={members}
              categories={categories}
            />
            <Switch
              label="完了を含める"
              checked={includeDone}
              onCheckedChange={setIncludeDone}
              className="h-11"
            />
            <Button variant="ghost" onClick={() => setSearch(EMPTY_GANTT_SEARCH)}>
              条件を解除
            </Button>
          </div>
        </div>
        {rootTitleError && (
          <p role="alert" className="px-4 pt-4 text-sm text-danger md:px-7">
            最上位タスクのタイトルを読み込めませんでした
          </p>
        )}
        {loadError ? (
          <p role="alert" className="px-4 py-4 text-sm text-danger md:px-7">
            タスクを読み込めませんでした
          </p>
        ) : loaded === null ? (
          <div className="flex justify-center py-16">
            <Spinner size="lg" />
          </div>
        ) : rows.length === 0 ? (
          <p className="px-4 py-10 text-sm text-text-muted md:px-7">タスクはありません</p>
        ) : (
          <TaskItemList
            items={rows}
            statuses={statuses}
            categories={categories}
            members={members}
            rootTitles={rootTitles}
            onOpen={openItem}
          />
        )}
      </div>

      {adding && <AddTaskItemModal onClose={() => setAdding(false)} />}
      {itemId && (
        <TaskItemDrawer
          itemId={itemId}
          items={items}
          onClose={() => router.push('/gantt/list')}
          onOpenItem={openItem}
        />
      )}
    </div>
  );
}
