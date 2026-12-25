'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { DateInput } from '@/components/ui/DateInput';
import { Dropdown } from '@/components/ui/Dropdown';
import { Input, fieldLabelClass } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { useTaskItemContext } from '@/hooks/useTaskItemContext';
import { subscribePlaybooks } from '@/lib/repositories/playbooks';
import { firestoreTaskItemsPort } from '@/lib/repositories/taskItems';
import {
  TaskItemOperationError,
  createTaskItem,
  generateTaskItemsFromPlaybook,
} from '@/lib/taskItems/operations';
import {
  createTaskItemInputSchema,
  generateTaskItemsInputSchema,
  type TaskItemDatesInput,
} from '@/lib/validations/taskItems';
import { useAuthStore } from '@/stores/auth';
import { CATEGORY_LOAD_ERROR, useCategoryStore } from '@/stores/categories';
import { useTaskStatusesStore } from '@/stores/taskStatuses';
import type { Playbook } from '@/types/playbooks';
import type { TaskItem } from '@/types/taskItems';
import { EMPTY_DATES, TaskItemDatesFields } from './TaskItemDatesFields';
import { useConfirmWiden } from './useConfirmWiden';

type Mode = 'single' | 'playbook';
type Errors = {
  title?: string;
  dates?: string;
  dueDate?: string;
  playbookId?: string;
  form?: string;
};

interface Props {
  onClose: () => void;
  /** 指定すると、その子タスクとして作る（進め方からの生成は選べない） */
  parent?: TaskItem;
}

/**
 * 「タスクを追加」。単発タスクの作成と、進め方からの生成。
 * 開いている間だけマウントする前提（閉じると入力は破棄される）。
 */
export function AddTaskItemModal({ onClose, parent }: Props) {
  const { ctx } = useTaskItemContext();
  const members = useAuthStore((s) => s.members);
  const statuses = useTaskStatusesStore((s) => s.statuses);
  const categories = useCategoryStore((s) => s.categories);
  const categoriesError = useCategoryStore((s) => s.error);
  const { confirmWiden, dialog } = useConfirmWiden();

  const [mode, setMode] = useState<Mode>('single');
  const [title, setTitle] = useState('');
  const [dates, setDates] = useState<TaskItemDatesInput>(EMPTY_DATES);
  const [dueDate, setDueDate] = useState('');
  const [playbookId, setPlaybookId] = useState('');
  const [playbooks, setPlaybooks] = useState<Playbook[] | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);

  const teamId = ctx?.teamId;
  useEffect(() => {
    if (!teamId || parent) return;
    return subscribePlaybooks(teamId, setPlaybooks, () =>
      setErrors({ form: '進め方を読み込めませんでした' })
    );
  }, [teamId, parent]);

  // 工程が 0 件の進め方は選べない
  const usable = (playbooks ?? []).filter((p) => p.steps.length > 0);

  async function submit() {
    if (!ctx) return;
    const port = firestoreTaskItemsPort;
    setErrors({});
    setSaving(true);
    try {
      if (mode === 'single') {
        const t = createTaskItemInputSchema.shape.title.safeParse(title);
        if (!t.success) {
          setErrors({ title: t.error.issues[0]?.message });
          return;
        }
        const result = await createTaskItem(
          port,
          ctx,
          {
            title: t.data,
            parentId: parent?.id ?? null,
            categoryId: null,
            assigneeId: null,
            description: null,
            dates,
          },
          statuses,
          confirmWiden
        );
        // 確認ダイアログのキャンセルは、入力を残して作成画面に戻る
        if (result.committed) onClose();
        return;
      }
      const parsed = generateTaskItemsInputSchema.safeParse({
        title,
        // 選んだ日は JST の日として読む
        dueDate: dueDate ? new Date(`${dueDate}T00:00:00+09:00`) : undefined,
        playbookId,
      });
      const playbook = usable.find((p) => p.id === playbookId);
      if (!parsed.success || !playbook) {
        const next: Errors = {};
        for (const issue of parsed.error?.issues ?? []) {
          const key = issue.path[0];
          if (key === 'title' || key === 'dueDate' || key === 'playbookId')
            next[key] ??= issue.message;
        }
        if (!playbook) next.playbookId ??= '必須項目です。';
        setErrors(next);
        return;
      }
      // カテゴリを読めないまま生成すると、工程の既定のカテゴリが付かないタスクができる
      if (categoriesError) {
        setErrors({ form: CATEGORY_LOAD_ERROR });
        return;
      }
      await generateTaskItemsFromPlaybook(
        port,
        ctx,
        parsed.data,
        playbook,
        statuses,
        members.map((m) => m.userId),
        categories.map((c) => c.id)
      );
      onClose();
    } catch (e) {
      if (e instanceof TaskItemOperationError) {
        setErrors(e.code === 'invalid-dates' ? { dates: e.message } : { form: e.message });
      } else {
        setErrors({ form: '保存に失敗しました。時間をおいてもう一度お試しください' });
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={parent ? '子タスクを追加' : 'タスクを追加'}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>
            キャンセル
          </Button>
          <Button size="sm" onClick={submit} loading={saving}>
            {mode === 'single' ? '追加する' : '生成する'}
          </Button>
        </>
      }
    >
      <div className="space-y-4" data-testid="add-task-item">
        {!parent && (
          <div className="flex gap-2">
            {(
              [
                ['single', '単発タスク'],
                ['playbook', '進め方から生成'],
              ] as Array<[Mode, string]>
            ).map(([key, label]) => (
              <Button
                key={key}
                type="button"
                size="sm"
                variant={mode === key ? 'primary' : 'ghost'}
                onClick={() => {
                  setMode(key);
                  setErrors({});
                }}
                aria-pressed={mode === key}
              >
                {label}
              </Button>
            ))}
          </div>
        )}
        <Input
          label="タイトル"
          id="task-item-new-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={100}
          error={errors.title}
        />
        {mode === 'single' ? (
          <TaskItemDatesFields value={dates} onChange={setDates} error={errors.dates} />
        ) : (
          <>
            <DateInput
              label="締切"
              value={dueDate}
              onChange={setDueDate}
              required
              error={errors.dueDate}
              hint="子タスクの日時はこの日から逆算されます"
            />
            <div className="flex flex-col gap-1.5">
              <span className={fieldLabelClass}>進め方</span>
              <Dropdown
                aria-label="進め方"
                options={usable.map((p) => ({
                  value: p.id,
                  label: `${p.name}（${p.steps.length} 工程）`,
                }))}
                value={playbookId || null}
                onChange={setPlaybookId}
                disabled={usable.length === 0}
                placeholder={playbooks === null ? '読み込み中…' : '進め方を選択…'}
              />
              {errors.playbookId && <p className="text-caption text-danger">{errors.playbookId}</p>}
              {playbooks !== null && usable.length === 0 && (
                <p className="text-caption text-text-muted">
                  工程のある進め方がありません。
                  <Link href="/settings/playbooks" className="text-brand-2 hover:underline">
                    進め方設定
                  </Link>
                  で工程を追加してください
                </p>
              )}
            </div>
          </>
        )}
        {errors.form && (
          <p role="alert" className="text-caption text-danger">
            {errors.form}
          </p>
        )}
      </div>
      {dialog}
    </Modal>
  );
}
