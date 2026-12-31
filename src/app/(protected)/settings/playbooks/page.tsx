'use client';

import { useEffect, useState } from 'react';
import { useAuthStore } from '@/stores/auth';
import { CATEGORY_LOAD_ERROR, useCategoryStore } from '@/stores/categories';
import { useTaskItemContext } from '@/hooks/useTaskItemContext';
import {
  createPlaybook,
  deletePlaybook,
  subscribePlaybooks,
  updatePlaybook,
} from '@/lib/repositories/playbooks';
import { TopBar } from '@/components/layout/TopBar';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { Icon } from '@/components/ui/Icon';
import { Spinner } from '@/components/ui/Spinner';
import { PlaybookEditor } from '@/components/playbooks/PlaybookEditor';
import type { Playbook } from '@/types/playbooks';

type EditorState = { mode: 'closed' } | { mode: 'new' } | { mode: 'edit'; playbook: Playbook };

const ORIGIN_LABELS: Record<Playbook['origin'], string> = {
  dialogue: '対話で作成',
  manual: '手で作成',
  derived: '既存の流れから作成',
};

/**
 * 進め方設定（/settings/playbooks）。親タスクと子タスクをまとめて作る型を一覧・編集する。
 * 閲覧は所属者全員、作成・編集・削除はメンバーだけ。
 */
export default function PlaybooksPage() {
  const currentTeam = useAuthStore((s) => s.currentTeam);
  const members = useAuthStore((s) => s.members);
  const categories = useCategoryStore((s) => s.categories);
  const categoriesError = useCategoryStore((s) => s.error);
  const subscribeCategories = useCategoryStore((s) => s.subscribe);
  const { canWrite: isMember } = useTaskItemContext();
  // 読み込み結果はチームごとに持ち、チームを切り替えたら前のチームの一覧とエラーを出さない
  const [loaded, setLoaded] = useState<{
    teamId: string;
    playbooks: Playbook[] | null;
    error: string | null;
  } | null>(null);
  const [editor, setEditor] = useState<EditorState>({ mode: 'closed' });
  const [error, setError] = useState<string | null>(null);

  const teamId = currentTeam?.id;
  const current = loaded && loaded.teamId === teamId ? loaded : null;
  const playbooks = current?.playbooks ?? null;
  const loadError = current?.error ?? null;
  useEffect(() => {
    if (!teamId) return;
    const unsub1 = subscribePlaybooks(
      teamId,
      (p) => setLoaded({ teamId, playbooks: p, error: null }),
      () => setLoaded({ teamId, playbooks: null, error: '進め方を読み込めませんでした' })
    );
    const unsub2 = subscribeCategories(teamId);
    return () => {
      unsub1();
      unsub2();
    };
  }, [teamId, subscribeCategories]);

  async function handleDelete(p: Playbook) {
    if (!teamId || !confirm(`進め方「${p.name}」を削除しますか？作成済みのタスクには影響しません`))
      return;
    setError(null);
    try {
      await deletePlaybook(teamId, p.id);
    } catch {
      setError('削除に失敗しました');
    }
  }

  return (
    <div className="flex flex-col flex-1 overflow-hidden">
      <TopBar
        title="進め方設定"
        subtitle="親タスクと子タスクをまとめて作る型。「タスクを追加」の「進め方から生成」で使います"
      >
        {isMember && editor.mode === 'closed' && (
          <Button size="sm" onClick={() => setEditor({ mode: 'new' })}>
            <Icon name="add" size={14} />
            進め方を作る
          </Button>
        )}
      </TopBar>
      <div className="flex-1 overflow-y-auto px-4 py-6 md:px-7 max-w-3xl space-y-4">
        {error && (
          <p role="alert" className="text-[12px] text-live">
            {error}
          </p>
        )}
        {/* カテゴリを読めないときは、工程の既定のカテゴリを「なし」だけの選択肢で代えない */}
        {categoriesError && (
          <p role="alert" className="text-[12px] text-danger">
            {CATEGORY_LOAD_ERROR}
          </p>
        )}

        {editor.mode !== 'closed' && teamId && (
          <Card>
            <CardHeader
              title={editor.mode === 'new' ? '新しい進め方' : `「${editor.playbook.name}」を編集`}
            />
            <PlaybookEditor
              key={editor.mode === 'edit' ? editor.playbook.id : 'new'}
              initial={editor.mode === 'edit' ? editor.playbook : null}
              members={members}
              categories={categories}
              onCancel={() => setEditor({ mode: 'closed' })}
              onSaveErrorAfterUnmount={(message) =>
                setError(
                  `${editor.mode === 'new' ? '新しい進め方' : `「${editor.playbook.name}」`}の保存に失敗しました（${message}）`
                )
              }
              onSave={async (input) => {
                setError(null);
                const saved = editor;
                if (saved.mode === 'new') {
                  await createPlaybook(teamId, input);
                } else {
                  await updatePlaybook(teamId, saved.playbook.id, input);
                }
                // 保存中に別の進め方の編集を開いていたら、そのフォームは閉じない
                setEditor((cur) => (cur === saved ? { mode: 'closed' } : cur));
              }}
            />
          </Card>
        )}

        {loadError ? (
          <Card className="text-center py-10">
            <p role="alert" className="text-sm text-danger">
              {loadError}
            </p>
          </Card>
        ) : playbooks === null ? (
          <div className="flex justify-center py-16">
            <Spinner size="lg" />
          </div>
        ) : playbooks.length === 0 && editor.mode === 'closed' ? (
          <Card className="text-center py-10">
            <p className="text-sm text-text mb-1">進め方がまだありません</p>
            <p className="text-[12px] text-text-muted mb-4">
              動画1本の工程（構成確認 → 編集 → サムネ → 告知
              など）と、担当・親の締切からの日数を一度決めておくと、次からは締切を入れるだけで親タスクと子タスクができます。
            </p>
            {isMember && (
              <Button size="sm" onClick={() => setEditor({ mode: 'new' })}>
                進め方を作る
              </Button>
            )}
          </Card>
        ) : (
          <ul className="space-y-3">
            {playbooks.map((p) => (
              <li key={p.id}>
                <Card className="space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-text">{p.name}</h3>
                      <p className="text-[11px] text-text-muted">
                        v{p.version} ・ {ORIGIN_LABELS[p.origin]} ・ {p.steps.length} 工程
                      </p>
                    </div>
                    {isMember && (
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setEditor({ mode: 'edit', playbook: p })}
                        >
                          編集
                        </Button>
                        <Button
                          type="button"
                          variant="subtle"
                          size="icon-sm"
                          onClick={() => handleDelete(p)}
                          aria-label="削除"
                        >
                          <Icon name="delete_outline" size={16} />
                        </Button>
                      </div>
                    )}
                  </div>
                  <ol className="flex flex-wrap items-center gap-1 text-[12px] text-text-2">
                    {p.steps.map((s, i) => {
                      const assignee = members.find((m) => m.userId === s.defaultAssigneeId);
                      return (
                        <li key={s.key} className="flex items-center gap-1">
                          {i > 0 && (
                            <Icon name="chevron_right" size={12} className="text-text-muted" />
                          )}
                          <span className="text-text">{s.title}</span>
                          <span className="text-text-muted">
                            ({assignee?.displayName ?? '担当未定'} / {s.leadDays}日前)
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
