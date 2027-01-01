'use client';

import { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { useAuthStore } from '@/stores/auth';
import { useTaskStatusesStore } from '@/stores/taskStatuses';
import { CATEGORY_LOAD_ERROR, useCategoryStore } from '@/stores/categories';
import type { TaskStatus, Category } from '@/types/entities';
import {
  createColumn,
  TASK_STATUS_LIMIT,
  TaskStatusLimitError,
  updateColumn,
  deleteColumn,
  reorderColumns,
} from '@/lib/repositories/taskStatuses';
import { createCategory, updateCategory, deleteCategory } from '@/lib/repositories/categories';
import { countTaskItemsByStatus } from '@/lib/repositories/taskItems';
import { useCloseOnTeamChange } from '@/hooks/useCloseOnTeamChange';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Pressable } from '@/components/ui/Pressable';
import { VideoRequestSettings } from '@/components/team/VideoRequestSettings';
import { TopBar } from '@/components/layout/TopBar';
import { Icon } from '@/components/ui/Icon';

const DEFAULT_COLORS = [
  '#534AB7',
  '#7F77DD',
  '#ff4d6d',
  '#EF9F27',
  '#3fcf7f',
  '#14b8a6',
  '#3b82f6',
  '#a855f7',
];

const STATUS_LIMIT_MESSAGE = `ステータスは最大${TASK_STATUS_LIMIT}個までです`;

const TASK_ICON_OPTIONS = [
  'pending',
  'check_circle',
  'cancel',
  'hourglass_empty',
  'rocket_launch',
  'flag',
  'event',
  'sports_esports',
  'video_library',
  'live_tv',
  'mic',
  'movie',
  'music_note',
  'star',
  'campaign',
  'group',
  'school',
  'build',
];

export default function CategorySettingsPage() {
  return (
    <div className="flex flex-col flex-1 overflow-hidden">
      <TopBar title="カテゴリ設定" />
      <div className="flex-1 overflow-y-auto px-4 py-6 md:px-7 max-w-3xl">
        <div className="space-y-8">
          <CategorySettings />
          <KanbanStatusSettings />
        </div>
      </div>
    </div>
  );
}

/* ── ステータス（カラム）管理 ──────────────────────────────── */
function KanbanStatusSettings() {
  const currentUser = useAuthStore((s) => s.currentUser);
  const currentTeam = useAuthStore((s) => s.currentTeam);
  const members = useAuthStore((s) => s.members);
  const columns = useTaskStatusesStore((s) => s.statuses);
  const columnsError = useTaskStatusesStore((s) => s.error);
  const subscribe = useTaskStatusesStore((s) => s.subscribe);
  const teamId = currentTeam?.id;

  const myMember = members.find((m) => m.userId === currentUser?.uid);
  const isMember = myMember?.role === 'member';

  useEffect(() => {
    if (!teamId) return;
    return subscribe(teamId);
  }, [teamId, subscribe]);

  // 状態ごとのタスク件数。開いたときと状態の増減のときに数える（購読しない）。失敗は 0 件で代えずエラーを出す
  const [taskCounts, setTaskCounts] = useState<Record<string, number> | null>(null);
  const [countError, setCountError] = useState(false);
  const columnIdsKey = columns.map((c) => c.id).join(',');
  useEffect(() => {
    if (!teamId || !columnIdsKey) return;
    let cancelled = false;
    countTaskItemsByStatus(teamId, columnIdsKey.split(','))
      .then((counts) => {
        if (cancelled) return;
        setTaskCounts(counts);
        setCountError(false);
      })
      .catch(() => {
        if (cancelled) return;
        setTaskCounts(null);
        setCountError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [teamId, columnIdsKey]);

  const [newColName, setNewColName] = useState('');
  const [newColColor, setNewColColor] = useState(DEFAULT_COLORS[0]);
  const [newColIcon, setNewColIcon] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const atStatusLimit = columns.length >= TASK_STATUS_LIMIT;

  const [editingColumn, setEditingColumn] = useState<TaskStatus | null>(null);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState('');
  const [editIcon, setEditIcon] = useState<string | null>(null);
  const [editIsDone, setEditIsDone] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  useCloseOnTeamChange(editingColumn !== null, editSaving, () => setEditingColumn(null));

  const [deleteConfirmColumn, setDeleteConfirmColumn] = useState<TaskStatus | null>(null);
  const [deleting, setDeleting] = useState(false);
  useCloseOnTeamChange(deleteConfirmColumn !== null, deleting, () => setDeleteConfirmColumn(null));

  if (!teamId) {
    return (
      <Card>
        <p className="text-sm text-text-muted">チームに参加してください</p>
      </Card>
    );
  }

  async function handleAddColumn(e: React.SubmitEvent) {
    e.preventDefault();
    if (!newColName.trim() || !teamId) return;
    setAdding(true);
    setAddError(null);
    try {
      await createColumn(teamId, {
        name: newColName.trim(),
        color: newColColor,
        order: columns.length,
        icon: newColIcon,
      });
      setNewColName('');
      setNewColIcon(null);
    } catch (err) {
      setAddError(
        err instanceof TaskStatusLimitError ? STATUS_LIMIT_MESSAGE : 'カラムの追加に失敗しました'
      );
    } finally {
      setAdding(false);
    }
  }

  async function handleEditSave() {
    if (!editingColumn || !teamId) return;
    setEditSaving(true);
    try {
      const prevDone =
        editIsDone && editingColumn.role !== 'done'
          ? columns.find((c) => c.role === 'done')
          : undefined;
      await updateColumn(
        teamId,
        editingColumn.id,
        { name: editName, color: editColor, icon: editIcon, role: editIsDone ? 'done' : null },
        prevDone?.id
      );
      setEditingColumn(null);
    } catch {
      toast.error('ステータスの保存に失敗しました');
    } finally {
      setEditSaving(false);
    }
  }

  async function handleDeleteColumn() {
    if (!deleteConfirmColumn || !teamId) return;
    setDeleting(true);
    try {
      await deleteColumn(teamId, deleteConfirmColumn.id, columns);
      setDeleteConfirmColumn(null);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'カラムの削除に失敗しました');
    } finally {
      setDeleting(false);
    }
  }

  // 失敗した書き込みは Firestore が取り消して購読に流し直すので、ここで並びは戻さない
  async function saveOrder(teamId: string, reordered: TaskStatus[]) {
    try {
      await reorderColumns(
        teamId,
        reordered.map((c, i) => ({ id: c.id, order: i }))
      );
    } catch {
      toast.error('ステータスの並び替えに失敗しました');
    }
  }

  async function handleMoveUp(index: number) {
    if (index === 0 || !teamId) return;
    const reordered = [...columns];
    [reordered[index - 1], reordered[index]] = [reordered[index], reordered[index - 1]];
    await saveOrder(teamId, reordered);
  }

  async function handleMoveDown(index: number) {
    if (index === columns.length - 1 || !teamId) return;
    const reordered = [...columns];
    [reordered[index], reordered[index + 1]] = [reordered[index + 1], reordered[index]];
    await saveOrder(teamId, reordered);
  }

  const fallbackColumn = deleteConfirmColumn
    ? columns.find((c) => c.id !== deleteConfirmColumn.id)
    : null;
  const affectedTaskCount = deleteConfirmColumn ? taskCounts?.[deleteConfirmColumn.id] : undefined;

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-sm font-semibold text-text">ステータスの管理</h3>
        <p className="text-[12px] text-text-muted mt-0.5">
          「完了」とみなす列をひとつ選択してください。ダッシュボードの達成率計算に使用されます。
        </p>
        {countError && (
          <p role="alert" className="text-[12px] text-live mt-1">
            タスクの件数を読み込めませんでした。再読み込みしてください。
          </p>
        )}
      </div>

      {isMember && <VideoRequestSettings key={teamId} teamId={teamId} columns={columns} />}

      {/* ステータス一覧 */}
      <Card noPadding>
        {/* 読み込みに失敗したら、空の一覧で代えない */}
        {columnsError ? (
          <p role="alert" className="px-[18px] py-3 text-sm text-danger">
            ステータスを読み込めませんでした
          </p>
        ) : (
          columns.length === 0 && (
            <p className="px-[18px] py-3 text-sm text-text-muted">ステータスがありません</p>
          )
        )}
        <div className="divide-y divide-border">
          {columns.map((col, index) => (
            <div key={col.id} className="flex items-center gap-3 px-[18px] py-3">
              <div
                className="w-8 h-8 rounded-[8px] flex items-center justify-center shrink-0"
                style={{ background: `${col.color}26`, color: col.color }}
              >
                {col.icon ? (
                  <span className="material-icons text-[18px]">{col.icon}</span>
                ) : (
                  <span className="w-3 h-3 rounded-full" style={{ backgroundColor: col.color }} />
                )}
              </div>
              <span className="flex-1 text-sm text-text">{col.name}</span>
              {col.role === 'done' && (
                <Badge variant="success" className="shrink-0">
                  完了列
                </Badge>
              )}
              {taskCounts?.[col.id] !== undefined && (
                <span className="text-[11px] text-text-muted font-num shrink-0">
                  {taskCounts[col.id]}件
                </span>
              )}
              {isMember && (
                <div className="flex items-center gap-1">
                  <Button
                    variant="subtle"
                    size="icon-sm"
                    onClick={() => handleMoveUp(index)}
                    disabled={index === 0}
                    aria-label="上へ移動"
                  >
                    <Icon name="keyboard_arrow_up" size={16} />
                  </Button>
                  <Button
                    variant="subtle"
                    size="icon-sm"
                    onClick={() => handleMoveDown(index)}
                    disabled={index === columns.length - 1}
                    aria-label="下へ移動"
                  >
                    <Icon name="keyboard_arrow_down" size={16} />
                  </Button>
                  <Button
                    variant="subtle"
                    size="icon-sm"
                    onClick={() => {
                      setEditingColumn(col);
                      setEditName(col.name);
                      setEditColor(col.color);
                      setEditIcon(col.icon);
                      setEditIsDone(col.role === 'done');
                    }}
                    aria-label="編集"
                  >
                    <Icon name="edit" size={16} />
                  </Button>
                  <Button
                    variant="subtle"
                    size="icon-sm"
                    className="hover:bg-danger-tint hover:text-danger"
                    onClick={() => setDeleteConfirmColumn(col)}
                    disabled={columns.length <= 1}
                    aria-label="削除"
                  >
                    <Icon name="delete" size={16} />
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>

      {/* ステータス追加 */}
      {isMember && (
        <Card>
          <h4 className="text-sm font-medium text-text mb-3">ステータスを追加</h4>
          <form onSubmit={handleAddColumn}>
            {/* 一覧を読み込めていない間は order が決まらないので、追加させない。
                min-w-0 は、長い名前で fieldset がカードより広がらないように付ける */}
            <fieldset disabled={columnsError} className="min-w-0 space-y-3">
              <Input
                label=""
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                placeholder="ステータス名"
                maxLength={30}
                error={addError ?? undefined}
              />

              {/* アイコン選択 */}
              <div>
                <p className="text-[12px] font-medium text-text-muted mb-1.5">アイコン（任意）</p>
                <div className="flex gap-1.5 flex-wrap">
                  <Pressable
                    type="button"
                    onClick={() => setNewColIcon(null)}
                    className={`w-8 h-8 rounded-[6px] flex items-center justify-center border-2 transition-all ${
                      newColIcon === null
                        ? 'border-brand-2 bg-primary/35'
                        : 'border-transparent bg-surface hover:bg-card'
                    }`}
                    title="なし"
                  >
                    <span className="text-[10px] text-text-muted font-bold">—</span>
                  </Pressable>
                  {TASK_ICON_OPTIONS.map((icon) => (
                    <Pressable
                      key={icon}
                      type="button"
                      onClick={() => setNewColIcon(icon)}
                      className={`w-8 h-8 rounded-[6px] flex items-center justify-center border-2 transition-all ${
                        newColIcon === icon
                          ? 'border-brand-2 bg-primary/35'
                          : 'border-transparent bg-surface hover:bg-card'
                      }`}
                      title={icon}
                    >
                      <span className="material-icons text-[18px] text-text">{icon}</span>
                    </Pressable>
                  ))}
                </div>
              </div>

              {/* カラー選択 */}
              <div>
                <p className="text-[12px] font-medium text-text-muted mb-1.5">カラー</p>
                <div className="flex gap-1.5 flex-wrap">
                  {DEFAULT_COLORS.map((color) => (
                    <Pressable
                      key={color}
                      type="button"
                      onClick={() => setNewColColor(color)}
                      className={`w-6 h-6 rounded-full border-2 transition-all ${newColColor === color ? 'border-text scale-110' : 'border-transparent'}`}
                      style={{ backgroundColor: color }}
                      aria-label={`色 ${color}`}
                    />
                  ))}
                </div>
              </div>

              {/* プレビュー */}
              {newColName && (
                <div className="flex items-center gap-2 py-2">
                  <div
                    className="w-7 h-7 rounded-[6px] flex items-center justify-center"
                    style={{ background: `${newColColor}26`, color: newColColor }}
                  >
                    {newColIcon ? (
                      <span className="material-icons text-[16px]">{newColIcon}</span>
                    ) : (
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: newColColor }}
                      />
                    )}
                  </div>
                  <span className="text-[13px] font-semibold text-text">{newColName}</span>
                </div>
              )}

              {atStatusLimit && (
                <p className="text-[12px] text-text-muted">{STATUS_LIMIT_MESSAGE}</p>
              )}

              <Button
                type="submit"
                size="sm"
                loading={adding}
                disabled={!newColName.trim() || atStatusLimit}
              >
                追加する
              </Button>
            </fieldset>
          </form>
        </Card>
      )}

      {/* 編集モーダル */}
      {editingColumn && (
        <Modal
          open={true}
          onClose={() => setEditingColumn(null)}
          title="ステータスを編集"
          footer={
            <>
              <Button variant="secondary" onClick={() => setEditingColumn(null)}>
                キャンセル
              </Button>
              <Button loading={editSaving} onClick={handleEditSave}>
                保存する
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <Input
              label="ステータス名"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              maxLength={30}
            />

            {/* アイコン選択 */}
            <div>
              <p className="text-sm font-medium text-text mb-2">アイコン（任意）</p>
              <div className="flex gap-1.5 flex-wrap">
                <Pressable
                  type="button"
                  onClick={() => setEditIcon(null)}
                  className={`w-8 h-8 rounded-[6px] flex items-center justify-center border-2 transition-all ${
                    editIcon === null
                      ? 'border-brand-2 bg-primary/35'
                      : 'border-transparent bg-surface hover:bg-card'
                  }`}
                  title="なし"
                >
                  <span className="text-[10px] text-text-muted font-bold">—</span>
                </Pressable>
                {TASK_ICON_OPTIONS.map((icon) => (
                  <Pressable
                    key={icon}
                    type="button"
                    onClick={() => setEditIcon(icon)}
                    className={`w-8 h-8 rounded-[6px] flex items-center justify-center border-2 transition-all ${
                      editIcon === icon
                        ? 'border-brand-2 bg-primary/35'
                        : 'border-transparent bg-surface hover:bg-card'
                    }`}
                    title={icon}
                  >
                    <span className="material-icons text-[18px] text-text">{icon}</span>
                  </Pressable>
                ))}
              </div>
            </div>

            {/* カラー選択 */}
            <div>
              <p className="text-sm font-medium text-text mb-2">色</p>
              <div className="flex gap-2 flex-wrap">
                {DEFAULT_COLORS.map((color) => (
                  <Pressable
                    key={color}
                    type="button"
                    onClick={() => setEditColor(color)}
                    className={`w-7 h-7 rounded-full border-2 ${editColor === color ? 'border-text' : 'border-transparent'}`}
                    style={{ backgroundColor: color }}
                    aria-label={`色 ${color}`}
                  />
                ))}
              </div>
            </div>

            {/* 完了列トグル */}
            <div
              className={`flex items-center justify-between rounded-[10px] px-4 py-3 border cursor-pointer transition-all select-none ${
                editIsDone ? 'border-success/30 bg-success/5' : 'border-border bg-surface/50'
              }`}
              onClick={() => setEditIsDone((v) => !v)}
            >
              <div>
                <p className="text-sm font-medium text-text">完了列に設定</p>
                <p className="text-[11px] text-text-muted mt-0.5">
                  この列を「完了」とみなし、達成率計算に使用します
                </p>
              </div>
              <div
                className={`w-10 h-6 rounded-full relative transition-all shrink-0 ${
                  editIsDone ? 'bg-success/50' : 'bg-text-muted/30'
                }`}
              >
                <div
                  className={`absolute top-1 w-4 h-4 rounded-full transition-all ${
                    editIsDone ? 'right-1 bg-success' : 'left-1 bg-text-muted'
                  }`}
                />
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* 削除確認モーダル */}
      {deleteConfirmColumn && (
        <Modal
          open={true}
          onClose={() => setDeleteConfirmColumn(null)}
          title="ステータスを削除"
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleteConfirmColumn(null)}>
                キャンセル
              </Button>
              <Button variant="danger" loading={deleting} onClick={handleDeleteColumn}>
                削除する
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-sm">
            <p className="text-text">「{deleteConfirmColumn.name}」を削除します。</p>
            {affectedTaskCount !== undefined && affectedTaskCount > 0 && (
              <p className="text-orange-text bg-warning/10 border border-warning/30 rounded-[8px] p-3">
                このステータスには {affectedTaskCount}件のタスクがあります。削除すると「
                {fallbackColumn?.name}」へ移動されます。
              </p>
            )}
            {countError && (
              <p role="alert" className="text-live">
                タスクの件数を読み込めませんでした。削除すると、このステータスのタスクは「
                {fallbackColumn?.name}
                」へ移動されます。
              </p>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ── 統合カテゴリ管理（タスク・スケジュール共通） ──────────────── */
function CategorySettings() {
  const currentUser = useAuthStore((s) => s.currentUser);
  const currentTeam = useAuthStore((s) => s.currentTeam);
  const members = useAuthStore((s) => s.members);
  const categories = useCategoryStore((s) => s.categories);
  const categoriesError = useCategoryStore((s) => s.error);
  const subscribe = useCategoryStore((s) => s.subscribe);
  const teamId = currentTeam?.id;

  const myMember = members.find((m) => m.userId === currentUser?.uid);
  const isMember = myMember?.role === 'member';

  useEffect(() => {
    if (!teamId) return;
    return subscribe(teamId);
  }, [teamId, subscribe]);

  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(DEFAULT_COLORS[0]);
  const [newIcon, setNewIcon] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState('');
  const [editIcon, setEditIcon] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  useCloseOnTeamChange(editingCat !== null, editSaving, () => setEditingCat(null));

  const [deleteConfirm, setDeleteConfirm] = useState<Category | null>(null);
  const [deleting, setDeleting] = useState(false);
  useCloseOnTeamChange(deleteConfirm !== null, deleting, () => setDeleteConfirm(null));

  if (!teamId) {
    return (
      <Card>
        <p className="text-sm text-text-muted">チームに参加してください</p>
      </Card>
    );
  }

  async function handleAdd(e: React.SubmitEvent) {
    e.preventDefault();
    if (!newName.trim() || !teamId) return;
    setAdding(true);
    setAddError(null);
    try {
      await createCategory(teamId, {
        name: newName.trim(),
        color: newColor,
        order: categories.length,
        icon: newIcon,
      });
      setNewName('');
      setNewIcon(null);
    } catch {
      setAddError('カテゴリの追加に失敗しました');
    } finally {
      setAdding(false);
    }
  }

  async function handleEditSave() {
    if (!editingCat || !teamId) return;
    setEditSaving(true);
    try {
      await updateCategory(teamId, editingCat.id, {
        name: editName,
        color: editColor,
        icon: editIcon,
      });
      setEditingCat(null);
    } catch {
      toast.error('カテゴリの保存に失敗しました');
    } finally {
      setEditSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteConfirm || !teamId) return;
    setDeleting(true);
    try {
      await deleteCategory(teamId, deleteConfirm.id);
      setDeleteConfirm(null);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'カテゴリの削除に失敗しました');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-sm font-semibold text-text">カテゴリの管理</h3>
        <p className="text-[12px] text-text-muted mt-0.5">
          タスクとスケジュールで共通して使うカテゴリを追加・編集・削除します。
        </p>
      </div>

      {/* カテゴリ一覧 */}
      <Card noPadding>
        {/* 読み込みに失敗したら、空の一覧で代えない */}
        {categoriesError ? (
          <p role="alert" className="px-[18px] py-3 text-sm text-danger">
            {CATEGORY_LOAD_ERROR}
          </p>
        ) : (
          categories.length === 0 && (
            <p className="px-[18px] py-3 text-sm text-text-muted">カテゴリがありません</p>
          )
        )}
        <div className="divide-y divide-border">
          {categories.map((cat) => (
            <div key={cat.id} className="flex items-center gap-3 px-[18px] py-3">
              <div
                className="w-8 h-8 rounded-[8px] flex items-center justify-center shrink-0"
                style={{ background: `${cat.color}26`, color: cat.color }}
              >
                {cat.icon ? (
                  <span className="material-icons text-[18px]">{cat.icon}</span>
                ) : (
                  <span className="w-3 h-3 rounded-full" style={{ backgroundColor: cat.color }} />
                )}
              </div>
              <span className="flex-1 text-sm text-text">{cat.name}</span>
              {isMember && (
                <div className="flex items-center gap-1">
                  <Button
                    variant="subtle"
                    size="icon-sm"
                    onClick={() => {
                      setEditingCat(cat);
                      setEditName(cat.name);
                      setEditColor(cat.color);
                      setEditIcon(cat.icon);
                    }}
                    aria-label="編集"
                  >
                    <Icon name="edit" size={16} />
                  </Button>
                  <Button
                    variant="subtle"
                    size="icon-sm"
                    className="hover:bg-danger-tint hover:text-danger"
                    onClick={() => setDeleteConfirm(cat)}
                    aria-label="削除"
                  >
                    <Icon name="delete" size={16} />
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>

      {/* カテゴリ追加 */}
      {isMember && (
        <Card>
          <h4 className="text-sm font-medium text-text mb-3">カテゴリを追加</h4>
          <form onSubmit={handleAdd}>
            {/* 一覧を読み込めていない間は order が決まらないので、追加させない。
                min-w-0 は、長い名前で fieldset がカードより広がらないように付ける */}
            <fieldset disabled={categoriesError} className="min-w-0 space-y-3">
              <Input
                label=""
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="カテゴリ名"
                maxLength={30}
                error={addError ?? undefined}
              />

              {/* アイコン選択 */}
              <div>
                <p className="text-[12px] font-medium text-text-muted mb-1.5">アイコン（任意）</p>
                <div className="flex gap-1.5 flex-wrap">
                  <Pressable
                    type="button"
                    onClick={() => setNewIcon(null)}
                    className={`w-8 h-8 rounded-[6px] flex items-center justify-center border-2 transition-all ${
                      newIcon === null
                        ? 'border-brand-2 bg-primary/35'
                        : 'border-transparent bg-surface hover:bg-card'
                    }`}
                    title="なし"
                  >
                    <span className="text-[10px] text-text-muted font-bold">—</span>
                  </Pressable>
                  {TASK_ICON_OPTIONS.map((icon) => (
                    <Pressable
                      key={icon}
                      type="button"
                      onClick={() => setNewIcon(icon)}
                      className={`w-8 h-8 rounded-[6px] flex items-center justify-center border-2 transition-all ${
                        newIcon === icon
                          ? 'border-brand-2 bg-primary/35'
                          : 'border-transparent bg-surface hover:bg-card'
                      }`}
                      title={icon}
                    >
                      <span className="material-icons text-[18px] text-text">{icon}</span>
                    </Pressable>
                  ))}
                </div>
              </div>

              {/* カラー選択 */}
              <div>
                <p className="text-[12px] font-medium text-text-muted mb-1.5">カラー</p>
                <div className="flex gap-1.5 flex-wrap">
                  {DEFAULT_COLORS.map((color) => (
                    <Pressable
                      key={color}
                      type="button"
                      onClick={() => setNewColor(color)}
                      className={`w-6 h-6 rounded-full border-2 transition-all ${
                        newColor === color ? 'border-text scale-110' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: color }}
                      aria-label={`色 ${color}`}
                    />
                  ))}
                </div>
              </div>

              {/* プレビュー */}
              {newName && (
                <div className="flex items-center gap-2 py-1">
                  <div
                    className="w-7 h-7 rounded-[6px] flex items-center justify-center"
                    style={{ background: `${newColor}26`, color: newColor }}
                  >
                    {newIcon ? (
                      <span className="material-icons text-[16px]">{newIcon}</span>
                    ) : (
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: newColor }}
                      />
                    )}
                  </div>
                  <Badge
                    className="text-[12px] normal-case tracking-normal"
                    style={{
                      background: `${newColor}22`,
                      color: newColor,
                      border: `1px solid ${newColor}44`,
                    }}
                  >
                    {newName}
                  </Badge>
                </div>
              )}

              <Button type="submit" size="sm" loading={adding} disabled={!newName.trim()}>
                追加する
              </Button>
            </fieldset>
          </form>
        </Card>
      )}

      {/* 編集モーダル */}
      {editingCat && (
        <Modal
          open={true}
          onClose={() => setEditingCat(null)}
          title="カテゴリを編集"
          footer={
            <>
              <Button variant="secondary" onClick={() => setEditingCat(null)}>
                キャンセル
              </Button>
              <Button loading={editSaving} onClick={handleEditSave}>
                保存する
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <Input
              label="カテゴリ名"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              maxLength={30}
            />

            {/* アイコン選択 */}
            <div>
              <p className="text-sm font-medium text-text mb-2">アイコン（任意）</p>
              <div className="flex gap-1.5 flex-wrap">
                <Pressable
                  type="button"
                  onClick={() => setEditIcon(null)}
                  className={`w-8 h-8 rounded-[6px] flex items-center justify-center border-2 transition-all ${
                    editIcon === null
                      ? 'border-brand-2 bg-primary/35'
                      : 'border-transparent bg-surface hover:bg-card'
                  }`}
                  title="なし"
                >
                  <span className="text-[10px] text-text-muted font-bold">—</span>
                </Pressable>
                {TASK_ICON_OPTIONS.map((icon) => (
                  <Pressable
                    key={icon}
                    type="button"
                    onClick={() => setEditIcon(icon)}
                    className={`w-8 h-8 rounded-[6px] flex items-center justify-center border-2 transition-all ${
                      editIcon === icon
                        ? 'border-brand-2 bg-primary/35'
                        : 'border-transparent bg-surface hover:bg-card'
                    }`}
                    title={icon}
                  >
                    <span className="material-icons text-[18px] text-text">{icon}</span>
                  </Pressable>
                ))}
              </div>
            </div>

            {/* カラー選択 */}
            <div>
              <p className="text-sm font-medium text-text mb-2">カラー</p>
              <div className="flex gap-2 flex-wrap">
                {DEFAULT_COLORS.map((color) => (
                  <Pressable
                    key={color}
                    type="button"
                    onClick={() => setEditColor(color)}
                    className={`w-7 h-7 rounded-full border-2 ${
                      editColor === color ? 'border-text' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: color }}
                    aria-label={`色 ${color}`}
                  />
                ))}
              </div>
            </div>

            {/* プレビュー */}
            {editName && (
              <div className="flex items-center gap-2 py-1">
                <div
                  className="w-7 h-7 rounded-[6px] flex items-center justify-center"
                  style={{ background: `${editColor}26`, color: editColor }}
                >
                  {editIcon ? (
                    <span className="material-icons text-[16px]">{editIcon}</span>
                  ) : (
                    <span className="w-3 h-3 rounded-full" style={{ backgroundColor: editColor }} />
                  )}
                </div>
                <Badge
                  className="text-[12px] normal-case tracking-normal"
                  style={{
                    background: `${editColor}22`,
                    color: editColor,
                    border: `1px solid ${editColor}44`,
                  }}
                >
                  {editName}
                </Badge>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* 削除確認モーダル */}
      {deleteConfirm && (
        <Modal
          open={true}
          onClose={() => setDeleteConfirm(null)}
          title="カテゴリを削除"
          footer={
            <>
              <Button variant="secondary" onClick={() => setDeleteConfirm(null)}>
                キャンセル
              </Button>
              <Button variant="danger" loading={deleting} onClick={handleDelete}>
                削除する
              </Button>
            </>
          }
        >
          <p className="text-sm text-text">
            「{deleteConfirm.name}
            」を削除します。このカテゴリを使用しているタスク・スケジュールのカテゴリは未設定になります。
          </p>
        </Modal>
      )}
    </div>
  );
}
