'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useTaskItemContext } from '@/hooks/useTaskItemContext';
import { firestoreTaskItemsPort } from '@/lib/repositories/taskItems';
import { bulkDeleteTargetIds } from '@/lib/taskItems/gantt';
import {
  deleteTaskItems,
  TaskItemOperationError,
  type TaskItemContext,
} from '@/lib/taskItems/operations';
import { useAuthStore } from '@/stores/auth';
import type { TaskItem } from '@/types/taskItems';

const SAVE_ERROR = '保存に失敗しました。時間をおいてもう一度お試しください';

/** 削除の確認 */
interface Confirm {
  /** 「削除」を押した時点の選択の件数 */
  selectedCount: number;
  /** 削除の対象（行の表示順） */
  targetIds: string[];
  /** 選択していない配下の件数。読み込み中は null */
  extraCount: number | null;
}

/** GanttChart に渡す編集モードの選択 */
export interface GanttSelection {
  checkedIds: ReadonlySet<string>;
  onToggle: (itemId: string) => void;
}

/**
 * ガントの編集モード（行にチェックを入れて、まとめて削除する）。メンバーの PC 表示（md 以上）だけ。
 * 返した editButton・toolbar・dialog を画面に置き、selection と onRowsChange を GanttChart に渡す。
 * md 未満の間は表示を出さず、編集モード・チェック・エラーは持ち続ける。
 * アクティブチームが変わったら、編集モード・チェック・エラー・確認を何も削除せずに破棄する。
 * 実行中の削除は元のチームで続け、失敗のエラーは編集モードや権限に関係なく toolbar に出す。
 */
export function useGanttBulkDelete(): {
  editButton: ReactNode;
  toolbar: ReactNode;
  dialog: ReactNode;
  selection: GanttSelection | undefined;
  onRowsChange: (items: TaskItem[]) => void;
} {
  const port = firestoreTaskItemsPort;
  const { ctx, canWrite } = useTaskItemContext();
  const isMobile = useMediaQuery(767);
  const [editing, setEditing] = useState(false);
  const [checkedIds, setCheckedIds] = useState<ReadonlySet<string>>(new Set());
  /** PC のガントに行として出ているタスク（上から） */
  const [rowItems, setRowItems] = useState<TaskItem[]>([]);
  const [{ confirm, error }, setDialog] = useState<{
    confirm: Confirm | null;
    error: string | null;
  }>({ confirm: null, error: null });
  const [busy, setBusy] = useState(false);
  // 別タブの切り替えでは currentTeamId が先に変わり、ctx の元になる currentTeam は後から変わるので両方を見る
  const teamKey = useAuthStore((s) => `${s.currentTeamId}/${s.currentTeam?.id}`);
  const [shownTeamKey, setShownTeamKey] = useState(teamKey);
  const currentTeamId = useAuthStore((s) => s.currentTeamId);
  const [errorTeamId, setErrorTeamId] = useState(currentTeamId);

  // md 未満になったら、開いている確認を何も削除せずに閉じる。削除の実行中は終わるまで閉じない
  if (isMobile && confirm && !busy) setDialog({ confirm: null, error });

  // 削除の実行中の確認だけは残す。runDelete は開始時の ctx（元のチーム）で最後まで実行して閉じる
  if (shownTeamKey !== teamKey) {
    setShownTeamKey(teamKey);
    setEditing(false);
    setCheckedIds(new Set());
    setDialog((s) => ({ ...s, confirm: busy ? s.confirm : null }));
  }
  // エラーは teamKey で消さない。切り替え後に currentTeam が届く前に削除が失敗すると、届いた時点で消えるため
  if (errorTeamId !== currentTeamId) {
    setErrorTeamId(currentTeamId);
    setDialog((s) => ({ ...s, error: null }));
  }

  // 選択に数えるのは、チェックが入っていて、行として表示されているタスクだけ
  const selected = rowItems.filter((i) => checkedIds.has(i.id));
  const shown = canWrite && !isMobile;

  function toggleEditing() {
    setEditing((e) => !e);
    setCheckedIds(new Set());
    setDialog({ confirm: null, error: null });
  }

  function toggleChecked(id: string) {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function openDelete({ teamId }: TaskItemContext) {
    const opened: Confirm = {
      selectedCount: selected.length,
      targetIds: bulkDeleteTargetIds(selected),
      extraCount: null,
    };
    setDialog({ confirm: opened, error: null });
    // 読み終える前に閉じた確認（confirm が opened でない）には、結果を使わない
    try {
      const counts = await Promise.all(
        opened.targetIds.map((id) => port.countDescendants(teamId, id))
      );
      const extraCount =
        opened.targetIds.length + counts.reduce((a, b) => a + b, 0) - opened.selectedCount;
      setDialog((s) => (s.confirm === opened ? { ...s, confirm: { ...opened, extraCount } } : s));
    } catch {
      setDialog((s) =>
        s.confirm === opened
          ? { confirm: null, error: '配下のタスクの件数を取得できませんでした' }
          : s
      );
    }
  }

  /** 「キャンセル」・Esc・ダイアログの外側のクリック。削除の実行中は閉じない */
  function closeConfirm() {
    if (!busy) setDialog((s) => ({ ...s, confirm: null }));
  }

  async function runDelete(runCtx: TaskItemContext, targetIds: string[]) {
    setBusy(true);
    let failure: string | null = null;
    try {
      await deleteTaskItems(port, runCtx, targetIds);
    } catch (e) {
      const reason = e instanceof TaskItemOperationError ? e.message : SAVE_ERROR;
      failure = `削除できなかったタスクがあります: ${reason}`;
    }
    setBusy(false);
    setDialog({ confirm: null, error: failure });
  }

  return {
    editButton: shown && (
      <Button variant="ghost" size="sm" onClick={toggleEditing} disabled={busy}>
        {editing ? '編集を終了' : '編集'}
      </Button>
    ),
    toolbar: !isMobile && (
      <>
        {canWrite && editing && ctx && (
          <>
            <span className="text-[13px] text-text-2">{selected.length} 件選択中</span>
            <Button
              variant="danger"
              size="sm"
              disabled={selected.length === 0 || busy}
              onClick={() => openDelete(ctx)}
            >
              <Icon name="delete_outline" size={14} />
              削除
            </Button>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </>
    ),
    dialog: (
      <Modal
        open={confirm !== null}
        onClose={closeConfirm}
        title="タスクの削除"
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={closeConfirm} disabled={busy}>
              キャンセル
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={busy}
              disabled={confirm?.extraCount == null}
              onClick={() => ctx && confirm && runDelete(ctx, confirm.targetIds)}
            >
              削除する
            </Button>
          </>
        }
      >
        {confirm && (
          <div className="space-y-2" data-testid="gantt-bulk-delete-confirm">
            <p>選択した {confirm.selectedCount} 件のタスクを削除しますか？</p>
            {confirm.extraCount === null ? (
              <Spinner size="sm" />
            ) : (
              confirm.extraCount > 0 && (
                <p>選択していない配下のタスク {confirm.extraCount} 件も削除されます。</p>
              )
            )}
          </div>
        )}
      </Modal>
    ),
    selection: canWrite && editing ? { checkedIds, onToggle: toggleChecked } : undefined,
    onRowsChange: setRowItems,
  };
}
