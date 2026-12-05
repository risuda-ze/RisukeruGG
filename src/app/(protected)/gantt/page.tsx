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
import { Input, fieldLabelClass } from '@/components/ui/Input';
import { Spinner } from '@/components/ui/Spinner';
import { useTaskItemContext } from '@/hooks/useTaskItemContext';
import {
  EMPTY_GANTT_SEARCH,
  barPosition,
  extendGanttRange,
  ganttRangeAround,
  isSearching,
  type GanttSearch,
  type GanttSort,
} from '@/lib/taskItems/gantt';
import { useAuthStore } from '@/stores/auth';
import { useCategoryStore } from '@/stores/categories';
import { useTaskItemsStore } from '@/stores/taskItems';
import { useTaskStatusesStore } from '@/stores/taskStatuses';

/** 並び順の選択肢。値は「キー:向き」 */
const SORT_OPTIONS = [
  { value: 'startAt:asc', label: '開始日の早い順' },
  { value: 'startAt:desc', label: '開始日の遅い順' },
  { value: 'dueAt:asc', label: '締切の早い順' },
  { value: 'dueAt:desc', label: '締切の遅い順' },
  { value: 'status:asc', label: '状態の順' },
  { value: 'status:desc', label: '状態の逆順' },
  { value: 'title:asc', label: 'タイトルの昇順' },
  { value: 'title:desc', label: 'タイトルの降順' },
];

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
  // 検索条件は閉じておき、チャートを広く出す
  const [filtersOpen, setFiltersOpen] = useState(false);
  // 初期は開始日の早い順（PC のみ。モバイルは初期の並びのまま）
  const [sort, setSort] = useState<GanttSort>({ key: 'startAt', desc: false });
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
      {/* 検索条件。対応不可時間と同じ作りで、初期は折り畳む */}
      <div className="shrink-0 border-b border-border bg-surface px-4 md:px-7">
        <div className="flex flex-wrap items-center gap-x-3">
          <Button
            variant="ghost"
            aria-expanded={filtersOpen}
            aria-controls="gantt-filters"
            onClick={() => setFiltersOpen((open) => !open)}
            className="border-transparent bg-transparent px-0 text-text-2 hover:bg-transparent hover:text-text"
          >
            <Icon name={filtersOpen ? 'expand_less' : 'expand_more'} size={18} />
            検索条件
            {isSearching(search) && <Badge variant="info">指定中</Badge>}
          </Button>
          <p className="flex min-w-0 flex-1 items-center gap-1.5 pb-2 text-[11px] text-text-muted sm:pb-0">
            <Badge variant="info">β</Badge>
            ここで作ったタスクだけが表示されます。Discord への通知と締切のリマインドは届きません。
          </p>
        </div>
        {filtersOpen && (
          // 読み込み済みのタスクを画面側で絞る（条件同士は AND）
          <div
            id="gantt-filters"
            role="search"
            className="flex flex-wrap items-end gap-3 pt-1 pb-4"
          >
            <div className="w-full sm:w-64">
              <Input
                id="gantt-filter-title"
                type="search"
                label="タイトル"
                value={search.title}
                onChange={(e) => setSearch((s) => ({ ...s, title: e.target.value }))}
              />
            </div>
            {/* label で包み、ドロップダウンのボタンに名前を付ける */}
            <label className="flex w-44 flex-col gap-1.5">
              <span className={fieldLabelClass}>担当者</span>
              <Dropdown
                scroll
                value={search.assigneeId}
                options={[
                  { value: '', label: 'すべて' },
                  ...members.map((m) => ({ value: m.userId, label: m.displayName })),
                ]}
                onChange={(assigneeId) => setSearch((s) => ({ ...s, assigneeId }))}
              />
            </label>
            <label className="flex w-44 flex-col gap-1.5">
              <span className={fieldLabelClass}>カテゴリ</span>
              <Dropdown
                scroll
                value={search.categoryId}
                options={[
                  { value: '', label: 'すべて' },
                  ...categories.map((c) => ({ value: c.id, label: c.name })),
                ]}
                onChange={(categoryId) => setSearch((s) => ({ ...s, categoryId }))}
              />
            </label>
            <label className="hidden w-44 flex-col gap-1.5 md:flex">
              <span className={fieldLabelClass}>並び順</span>
              <Dropdown
                value={`${sort.key}:${sort.desc ? 'desc' : 'asc'}`}
                options={SORT_OPTIONS}
                onChange={(v) => {
                  const [key, dir] = v.split(':');
                  setSort({ key: key as GanttSort['key'], desc: dir === 'desc' });
                }}
              />
            </label>
            <Button variant="ghost" onClick={() => setSearch(EMPTY_GANTT_SEARCH)}>
              条件を解除
            </Button>
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1">
        {loadError ? (
          <p role="alert" className="px-4 py-4 text-sm text-danger md:px-7">
            {loadError}
          </p>
        ) : loading ? (
          <div className="flex justify-center py-16">
            <Spinner size="lg" />
          </div>
        ) : (
          <>
            {/* md 未満は縦横を入れ替えたモバイル表示 */}
            <div className="hidden h-full md:block">
              <GanttChart
                items={items}
                range={range}
                today={today}
                statuses={statuses}
                categories={categories}
                members={members}
                search={search}
                sort={sort}
                onOpen={openItem}
                onExtend={onExtend}
              />
            </div>
            <div className="h-full md:hidden">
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
