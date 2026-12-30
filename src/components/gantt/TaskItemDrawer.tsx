'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { format } from 'date-fns';
import { useRouter } from 'next/navigation';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Drawer, DrawerClose, DrawerContent, DrawerTitle } from '@/components/ui/Drawer';
import { Dropdown } from '@/components/ui/Dropdown';
import { Icon } from '@/components/ui/Icon';
import { Input, fieldLabelClass } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import { Textarea } from '@/components/ui/Textarea';
import { useTaskItemContext } from '@/hooks/useTaskItemContext';
import {
  firestoreTaskItemsPort,
  subscribeTaskItemChildren,
  subscribeTaskItemEvents,
} from '@/lib/repositories/taskItems';
import { toJstWallClock, type DateRange } from '@/lib/taskItems/dates';
import { formatDateRange, formatItemDates } from '@/lib/taskItems/gantt';
import {
  TaskItemOperationError,
  canStaffChangeStatus,
  changeTaskItemStatus,
  deleteTaskItem,
  moveTaskItem,
  updateTaskItem,
  updateTaskItemDates,
  type TaskItemContext,
} from '@/lib/taskItems/operations';
import type { TaskItemDatesInput } from '@/lib/validations/taskItems';
import { useAIChatStore } from '@/stores/aiChat';
import { useAuthStore } from '@/stores/auth';
import { CATEGORY_LOAD_ERROR, useCategoryStore } from '@/stores/categories';
import { useTaskStatusesStore } from '@/stores/taskStatuses';
import type { Category, TaskStatus, TeamMember } from '@/types/entities';
import type { TaskItem, TaskItemEvent } from '@/types/taskItems';
import { AddTaskItemModal } from './AddTaskItemModal';
import { TaskItemDatesFields, toDatesInput } from './TaskItemDatesFields';
import { useConfirmWiden } from './useConfirmWiden';

const NONE = '';
const SAVE_ERROR = '保存に失敗しました。時間をおいてもう一度お試しください';

interface Props {
  itemId: string;
  /** 読み込み済みのタスク（親の候補にも使う） */
  items: TaskItem[];
  onClose: () => void;
  onOpenItem: (itemId: string) => void;
}

/**
 * タスク詳細ドロワー（/gantt?item={id}）。
 * 読み込み済みに無いタスクは ID で 1 件取得し、無ければ「タスクが見つかりません」を出す。
 */
export function TaskItemDrawer({ itemId, items, onClose, onOpenItem }: Props) {
  const { ctx, canWrite } = useTaskItemContext();
  const teamId = ctx?.teamId;
  const loaded = items.find((i) => i.id === itemId);
  const isLoaded = loaded !== undefined;
  const [fetched, setFetched] = useState<{ id: string; item: TaskItem | null } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (isLoaded || !teamId) return;
    let cancelled = false;
    const done = (item: TaskItem | null) => {
      if (!cancelled) setFetched({ id: itemId, item });
    };
    // 存在しない・読めないタスクは、どちらも「見つかりません」と出す
    firestoreTaskItemsPort.getItem(teamId, itemId).then(done, () => done(null));
    return () => {
      cancelled = true;
    };
  }, [isLoaded, teamId, itemId, reloadKey]);

  const item = loaded ?? (fetched?.id === itemId ? fetched.item : undefined);

  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      swipeDirection="right"
    >
      <DrawerContent
        aria-label="タスク詳細"
        data-testid="task-item-drawer"
        style={{ ['--drawer-content-width' as string]: 'min(32rem, 92vw)' }}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5">
          <div className="flex items-center justify-between">
            <DrawerTitle className="text-[0.9375rem] font-semibold">タスク詳細</DrawerTitle>
            <DrawerClose
              aria-label="閉じる"
              className="flex size-9 cursor-pointer items-center justify-center rounded-sm text-text-muted transition-colors hover:bg-surface-2 hover:text-text"
            >
              <Icon name="close" size={18} />
            </DrawerClose>
          </div>
          {item === undefined || !ctx ? (
            <div className="flex justify-center py-10">
              <Spinner />
            </div>
          ) : item === null ? (
            <p className="py-10 text-center text-sm text-text-muted">タスクが見つかりません</p>
          ) : (
            <TaskItemDetail
              key={item.id}
              item={item}
              ctx={ctx}
              canWrite={canWrite}
              // 自分と自分の配下は親に選べない
              parentCandidates={items.filter(
                (i) => i.id !== item.id && !i.ancestorIds.includes(item.id)
              )}
              onChanged={() => setReloadKey((k) => k + 1)}
              onDeleted={onClose}
              onOpenItem={onOpenItem}
            />
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className={fieldLabelClass}>{label}</span>
      {children}
    </div>
  );
}

function MaterialIcon({ name, color }: { name: string; color?: string }) {
  return (
    <span className="material-icons shrink-0 text-[16px]" style={{ color }} aria-hidden="true">
      {name}
    </span>
  );
}

interface DetailProps {
  item: TaskItem;
  ctx: TaskItemContext;
  canWrite: boolean;
  parentCandidates: TaskItem[];
  onChanged: () => void;
  onDeleted: () => void;
  onOpenItem: (itemId: string) => void;
}

function TaskItemDetail({
  item,
  ctx,
  canWrite,
  parentCandidates,
  onChanged,
  onDeleted,
  onOpenItem,
}: DetailProps) {
  const port = firestoreTaskItemsPort;
  const router = useRouter();
  const members = useAuthStore((s) => s.members);
  const statuses = useTaskStatusesStore((s) => s.statuses);
  const categories = useCategoryStore((s) => s.categories);
  const categoriesError = useCategoryStore((s) => s.error);
  const { confirmWiden, dialog } = useConfirmWiden();

  /** 直下の子。読み込みが済むまで null（子の有無が分かるまで、スタッフに状態の入力欄を出さない） */
  const [loadedChildren, setLoadedChildren] = useState<TaskItem[] | null>(null);
  const children = loadedChildren ?? [];
  const [events, setEvents] = useState<TaskItemEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** 購読の失敗。操作のエラーと分け、操作を始めても消さない */
  const [childrenFailed, setChildrenFailed] = useState(false);
  const [eventsFailed, setEventsFailed] = useState(false);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [datesError, setDatesError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [addingChild, setAddingChild] = useState(false);
  /** 削除の確認。count は配下の件数（取得中は null） */
  const [deleting, setDeleting] = useState<{ count: number | null } | null>(null);

  useEffect(() => {
    const unsubChildren = subscribeTaskItemChildren(
      ctx.teamId,
      item.id,
      (next) => {
        setLoadedChildren(next);
        setChildrenFailed(false);
      },
      () => setChildrenFailed(true)
    );
    const unsubEvents = subscribeTaskItemEvents(
      ctx.teamId,
      item.id,
      (next) => {
        setEvents(next);
        setEventsFailed(false);
      },
      () => setEventsFailed(true)
    );
    return () => {
      unsubChildren();
      unsubEvents();
    };
  }, [ctx.teamId, item.id]);

  /** 操作を実行する。操作層のエラーは握りつぶさず、渡された欄（既定はドロワー上部）に出す */
  async function run(
    op: () => Promise<unknown>,
    showError: (message: string | null) => void = setError
  ): Promise<boolean> {
    setError(null);
    showError(null);
    setBusy(true);
    try {
      await op();
      onChanged();
      return true;
    } catch (e) {
      showError(e instanceof TaskItemOperationError ? e.message : SAVE_ERROR);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function openDelete() {
    setDeleting({ count: null });
    try {
      const count = await port.countDescendants(ctx.teamId, item.id);
      setDeleting((d) => d && { count });
    } catch {
      setDeleting(null);
      setError('配下のタスクの件数を取得できませんでした');
    }
  }

  const status = statuses.find((s) => s.id === item.columnId);
  const category = categories.find((c) => c.id === item.categoryId);
  const assignee = members.find((m) => m.userId === item.assigneeId);
  const dates = formatItemDates(item);

  const childList = (
    <Field label="子タスク">
      {children.length === 0 ? (
        <p className="text-[12px] text-text-muted">子タスクはありません</p>
      ) : (
        <ul className="flex flex-col gap-1" data-testid="task-item-children">
          {children.map((c) => (
            <li key={c.id}>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => onOpenItem(c.id)}
                className="w-full justify-between"
              >
                <span className="truncate">{c.title}</span>
                <span className="shrink-0 text-[11px] text-text-muted">
                  {statuses.find((s) => s.id === c.columnId)?.name ?? '—'}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Field>
  );

  const eventList = (
    <Field label="変更の記録">
      {events.length === 0 ? (
        <p className="text-[12px] text-text-muted">記録はありません</p>
      ) : (
        <ul className="flex flex-col gap-1.5" data-testid="task-item-events">
          {events.map((e) => (
            <li key={e.id} className="text-[12px] text-text-2">
              <span className="font-num text-text-muted">
                {format(toJstWallClock(e.createdAt), 'yyyy/M/d HH:mm')}
              </span>{' '}
              {members.find((m) => m.userId === e.actorId)?.displayName ?? '—'}:{' '}
              {describeEvent(e, statuses, categories, categoriesError, members)}
            </li>
          ))}
        </ul>
      )}
    </Field>
  );

  const shownError =
    error ?? (childrenFailed || eventsFailed ? '子タスクと変更の記録を読み込めませんでした' : null);
  const errorLine = shownError && (
    <p role="alert" className="text-caption text-danger">
      {shownError}
    </p>
  );

  // カテゴリを読めないときは、「なし」の表示・選択肢で代えない
  const categoryErrorLine = categoriesError ? (
    <p role="alert" className="text-caption text-danger">
      {CATEGORY_LOAD_ERROR}
    </p>
  ) : null;

  const statusField = (
    <Field label="状態">
      <Dropdown
        aria-label="状態"
        size="sm"
        disabled={busy}
        value={item.columnId}
        options={statuses.map((s) => ({
          value: s.id,
          label: s.name,
          leading: s.icon ? <MaterialIcon name={s.icon} color={s.color} /> : undefined,
        }))}
        onChange={(columnId) => void run(() => changeTaskItemStatus(port, ctx, item.id, columnId))}
      />
    </Field>
  );

  // スタッフには内容の表示だけを出す。自分が担当者で子を持たないタスクでは、状態の入力欄だけを出す
  if (!canWrite) {
    return (
      <div className="flex flex-col gap-4" data-testid="task-item-readonly">
        {errorLine}
        <Field label="タイトル">
          <p className="text-sm font-semibold text-text">{item.title}</p>
        </Field>
        {loadedChildren && canStaffChangeStatus(ctx, item, loadedChildren.length > 0) ? (
          statusField
        ) : (
          <Field label="状態">
            <p className="flex items-center gap-1.5 text-sm">
              {status?.icon && <MaterialIcon name={status.icon} color={status.color} />}
              {status?.name ?? '—'}
            </p>
          </Field>
        )}
        <Field label="カテゴリ">
          {categoryErrorLine ?? (
            <p className="flex items-center gap-1.5 text-sm">
              {category?.icon && <MaterialIcon name={category.icon} />}
              {category?.name ?? 'なし'}
            </p>
          )}
        </Field>
        <Field label="担当者">
          <p className="text-sm">{assignee?.displayName ?? 'なし'}</p>
        </Field>
        <Field label="開始・締切">
          <p className="font-num text-sm">{dates ? `${dates.start}〜${dates.due}` : '未設定'}</p>
        </Field>
        <Field label="説明">
          <p className="text-sm whitespace-pre-wrap">{item.description ?? ''}</p>
        </Field>
        {childList}
        {eventList}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4" data-testid="task-item-detail">
      {errorLine}
      <Input
        // 他の人の変更が届いたら入力欄を作り直して反映する
        key={`title-${item.title}`}
        id="task-item-title"
        label="タイトル"
        defaultValue={item.title}
        maxLength={100}
        error={titleError ?? undefined}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const title = e.target.value;
          if (title !== item.title)
            void run(() => updateTaskItem(port, ctx, item.id, { title }), setTitleError);
        }}
      />
      {statusField}
      <Field label="カテゴリ">
        {categoryErrorLine ?? (
          <Dropdown
            aria-label="カテゴリ"
            size="sm"
            disabled={busy}
            value={item.categoryId ?? NONE}
            options={[
              { value: NONE, label: 'なし' },
              ...categories.map((c) => ({
                value: c.id,
                label: c.name,
                leading: c.icon ? <MaterialIcon name={c.icon} /> : undefined,
              })),
            ]}
            onChange={(v) =>
              void run(() => updateTaskItem(port, ctx, item.id, { categoryId: v || null }))
            }
          />
        )}
      </Field>
      <Field label="担当者">
        <Dropdown
          aria-label="担当者"
          size="sm"
          disabled={busy}
          value={item.assigneeId ?? NONE}
          options={[
            { value: NONE, label: 'なし' },
            ...members.map((m) => ({
              value: m.userId,
              label: m.displayName,
              leading: <Avatar initials={m.displayName} src={m.avatarUrl} size="sm" />,
            })),
          ]}
          onChange={(v) =>
            void run(() => updateTaskItem(port, ctx, item.id, { assigneeId: v || null }))
          }
        />
      </Field>
      <DatesEditor
        // 保存後・他の人の変更後は、保存値から入力を作り直す
        key={`${item.startAt?.getTime()}-${item.dueAt?.getTime()}-${item.allDay}`}
        item={item}
        busy={busy}
        error={datesError}
        onSave={(input) =>
          run(() => updateTaskItemDates(port, ctx, item.id, input, confirmWiden), setDatesError)
        }
      />
      <Textarea
        key={`description-${item.description ?? ''}`}
        id="task-item-description"
        label="説明"
        defaultValue={item.description ?? ''}
        maxLength={2000}
        rows={4}
        onBlur={(e) => {
          const description = e.target.value || null;
          if (description !== item.description) {
            void run(() => updateTaskItem(port, ctx, item.id, { description }));
          }
        }}
      />
      <Field label="親タスク">
        <Dropdown
          aria-label="親タスク"
          size="sm"
          scroll
          disabled={busy}
          value={item.parentId ?? NONE}
          placeholder="（表示範囲の外のタスク）"
          options={[
            { value: NONE, label: '親なし' },
            ...parentCandidates.map((p) => ({ value: p.id, label: p.title })),
          ]}
          onChange={(v) =>
            void run(() => moveTaskItem(port, ctx, item.id, v || null, confirmWiden))
          }
        />
      </Field>
      {childList}
      <Button
        variant="secondary"
        size="sm"
        className="self-start"
        onClick={() => setAddingChild(true)}
      >
        <Icon name="add" size={14} />
        子タスクを追加
      </Button>
      {eventList}
      <div className="flex flex-wrap gap-2 border-t border-border pt-4">
        {/* このタスクをピン留めして AI 相談へ移る（メンバーだけ） */}
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            useAIChatStore.getState().setPinnedTaskId(item.id);
            router.push('/chat');
          }}
        >
          <Icon name="auto_awesome" size={14} />
          AIに相談
        </Button>
        <Button variant="danger" size="sm" onClick={openDelete} disabled={busy}>
          <Icon name="delete_outline" size={14} />
          タスクを削除
        </Button>
      </div>

      {addingChild && <AddTaskItemModal parent={item} onClose={() => setAddingChild(false)} />}
      <Modal
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="タスクの削除"
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setDeleting(null)} disabled={busy}>
              キャンセル
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={busy}
              disabled={deleting?.count == null}
              onClick={async () => {
                const ok = await run(() => deleteTaskItem(port, ctx, item.id));
                setDeleting(null);
                if (ok) onDeleted();
              }}
            >
              削除する
            </Button>
          </>
        }
      >
        <div className="space-y-2" data-testid="task-item-delete-confirm">
          <p>「{item.title}」を削除しますか？</p>
          {deleting?.count == null ? (
            <Spinner size="sm" />
          ) : (
            deleting.count > 0 && <p>配下のタスク {deleting.count} 件も削除されます。</p>
          )}
        </div>
      </Modal>
      {dialog}
    </div>
  );
}

function DatesEditor({
  item,
  busy,
  error,
  onSave,
}: {
  item: TaskItem;
  busy: boolean;
  error: string | null;
  onSave: (input: TaskItemDatesInput) => Promise<boolean>;
}) {
  const [input, setInput] = useState<TaskItemDatesInput>(() => toDatesInput(item));
  return (
    <div className="flex flex-col gap-2">
      <TaskItemDatesFields value={input} onChange={setInput} error={error} />
      <Button
        variant="secondary"
        size="sm"
        className="self-start"
        loading={busy}
        onClick={() => void onSave(input)}
      >
        日時を保存
      </Button>
    </div>
  );
}

/* ── 変更の記録の表示 ───────────────────────────────────── */

function asRange(v: unknown): DateRange | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Partial<DateRange>;
  return r.startAt instanceof Date && r.dueAt instanceof Date
    ? { startAt: r.startAt, dueAt: r.dueAt, allDay: r.allDay === true }
    : null;
}

function describeEvent(
  e: TaskItemEvent,
  statuses: TaskStatus[],
  categories: Category[],
  categoriesError: boolean,
  members: TeamMember[]
): string {
  const after = e.after;
  switch (e.type) {
    case 'item.created':
      return 'タスクを作成';
    case 'item.title_changed':
      return `タイトルを「${String(after)}」に変更`;
    case 'item.status_changed': {
      const columnId = (after as { columnId?: string } | null)?.columnId;
      return `状態を「${statuses.find((s) => s.id === columnId)?.name ?? '—'}」に変更`;
    }
    case 'item.assignee_changed':
      return `担当者を「${members.find((m) => m.userId === after)?.displayName ?? 'なし'}」に変更`;
    case 'item.dates_changed':
      return `日時を ${formatDateRange(asRange(e.before))} から ${formatDateRange(asRange(after))} に変更`;
    case 'item.category_changed':
      // カテゴリを読めないときは、変更先の名前を「なし」で代えない
      if (categoriesError && after != null) return `カテゴリを変更（${CATEGORY_LOAD_ERROR}）`;
      return `カテゴリを「${categories.find((c) => c.id === after)?.name ?? 'なし'}」に変更`;
    case 'item.parent_changed':
      return '親タスクを変更';
    case 'item.removed':
      return 'タスクを削除';
  }
}
