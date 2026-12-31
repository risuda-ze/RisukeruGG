'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AddTaskItemModal } from '@/components/gantt/AddTaskItemModal';
import { GanttChart } from '@/components/gantt/GanttChart';
import { GanttMobile } from '@/components/gantt/GanttMobile';
import { GanttSearchFields } from '@/components/gantt/GanttSearchFields';
import { GanttViewTabs } from '@/components/gantt/GanttViewTabs';
import { TaskItemDrawer } from '@/components/gantt/TaskItemDrawer';
import { useGanttBulkDelete } from '@/components/gantt/useGanttBulkDelete';
import { TopBar } from '@/components/layout/TopBar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Dropdown } from '@/components/ui/Dropdown';
import { Icon } from '@/components/ui/Icon';
import { fieldLabelClass } from '@/components/ui/Input';
import { Spinner } from '@/components/ui/Spinner';
import { useTaskItemContext } from '@/hooks/useTaskItemContext';
import {
  EMPTY_GANTT_SEARCH,
  barPosition,
  extendGanttRange,
  ganttFetchWindow,
  ganttRangeAround,
  isSearching,
  type GanttSearch,
  type GanttSort,
} from '@/lib/taskItems/gantt';
import { useAuthStore } from '@/stores/auth';
import { CATEGORY_LOAD_ERROR, useCategoryStore } from '@/stores/categories';
import { LOAD_ERROR, useTaskItemsStore } from '@/stores/taskItems';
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

/** ガントチャート（/gantt）。タスク詳細は /gantt?item={id} のドロワーで開く */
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
  const itemsError = useTaskItemsStore((s) => s.error);
  // 状態が読めないと完了・状態名を出せないので、タスクの読み込み失敗と同じ表示にする
  const statusesError = useTaskStatusesStore((s) => s.error);
  const loadError = itemsError ?? (statusesError ? LOAD_ERROR : null);
  const subscribeItems = useTaskItemsStore((s) => s.subscribe);
  const statuses = useTaskStatusesStore((s) => s.statuses);
  const subscribeStatuses = useTaskStatusesStore((s) => s.subscribe);
  const categories = useCategoryStore((s) => s.categories);
  const categoriesError = useCategoryStore((s) => s.error);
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
  // 編集モード（行にチェックを入れて、まとめて削除する）
  const bulkDelete = useGanttBulkDelete();
  const onExtend = (direction: 'past' | 'future') =>
    setRange((r) => extendGanttRange(r, direction));

  useEffect(() => {
    if (!teamId) return;
    const fetchWindow = ganttFetchWindow(range);
    const unsubs = [
      subscribeItems(teamId, fetchWindow.from, fetchWindow.to),
      subscribeStatuses(teamId),
      subscribeCategories(teamId),
    ];
    return () => unsubs.forEach((unsub) => unsub());
  }, [teamId, range, subscribeItems, subscribeStatuses, subscribeCategories]);

  // 範囲の境界に触れるだけで、範囲内の日を占めないタスクは出さない
  // dated と undated の同じタスクの重複はストアで除いてある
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
          {/* 削除の実行中にどのチームにも属さなくなった場合の、失敗のエラー */}
          {bulkDelete.toolbar}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <TopBar title="ガントチャート" subtitle="タスクを日付の軸で見る">
        {canWrite && (
          // 1 つにまとめる（スタッフには TopBar の区切り線も出さない）
          <>
            {bulkDelete.editButton}
            <Button size="sm" onClick={() => setAdding(true)}>
              <Icon name="add" size={14} />
              タスクを追加
            </Button>
          </>
        )}
      </TopBar>
      {/* 検索条件。対応不可時間と同じ作りで、初期は折り畳む */}
      <div className="shrink-0 border-b border-border bg-surface px-4 md:px-7">
        <div className="flex flex-wrap items-center gap-x-3">
          <GanttViewTabs current="gantt" />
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
          {bulkDelete.toolbar}
        </div>
        {filtersOpen && (
          // 読み込み済みのタスクを画面側で絞る（条件同士は AND）
          <div
            id="gantt-filters"
            role="search"
            className="flex flex-wrap items-end gap-3 pt-1 pb-4"
          >
            <GanttSearchFields
              search={search}
              onChange={setSearch}
              members={members}
              categories={categories}
            />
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
      {categoriesError && (
        <p role="alert" className="shrink-0 px-4 pt-4 text-sm text-danger md:px-7">
          {CATEGORY_LOAD_ERROR}
        </p>
      )}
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
                selection={bulkDelete.selection}
                onRowsChange={bulkDelete.onRowsChange}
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
      {bulkDelete.dialog}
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
