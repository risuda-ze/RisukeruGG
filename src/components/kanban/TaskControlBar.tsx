'use client';

import { useRouter } from 'next/navigation';
import type { Category, TeamMember } from '@/types/entities';
import { Button } from '@/components/ui/Button';
import { Dropdown } from '@/components/ui/Dropdown';

interface TaskControlBarProps {
  categories: Category[];
  members: TeamMember[];
  activeCategoryIds: string[];
  activeAssigneeId: string | null;
  taskCount: number;
  onCategoryToggle: (categoryId: string) => void;
  onClearCategories: () => void;
  onAssigneeChange: (assigneeId: string | null) => void;
  onShowHint: () => void;
}

/**
 * タスク管理画面のコントロールバー。
 * 左エリア: カテゴリ複数選択バッジ（OR条件）+ 担当者プルダウン（単一選択）。
 * 右エリア: タスク件数 + 設定ボタン + ヒントボタン。
 * タスク追加の導線は PC=各列下部の「＋」、モバイル=FAB（TaskMobileBoard）に集約する。
 * モバイル (390px) でも同一1行レイアウトを維持する（左エリアは横スクロール）。
 */
export function TaskControlBar({
  categories,
  members,
  activeCategoryIds,
  activeAssigneeId,
  taskCount,
  onCategoryToggle,
  onClearCategories,
  onAssigneeChange,
  onShowHint,
}: TaskControlBarProps) {
  const router = useRouter();

  return (
    <div className="flex items-center gap-3 px-4 py-2 md:px-7 shrink-0">
      {/* 左エリア: フィルタ（横スクロール可能） */}
      <div className="flex items-center gap-2 flex-1 min-w-0 overflow-x-auto scrollbar-none">
        {/* 「すべて」バッジ: activeCategoryIds が空の場合にアクティブ */}
        <Button
          variant="subtle"
          size="sm"
          onClick={onClearCategories}
          aria-pressed={activeCategoryIds.length === 0}
          className={`rounded-full ${
            activeCategoryIds.length === 0
              ? 'bg-primary/35 text-brand-2 hover:bg-primary/45'
              : 'border-border bg-surface text-text-muted hover:text-text'
          }`}
        >
          すべて
        </Button>

        {/* カテゴリバッジ: activeCategoryIds に含まれる場合アクティブスタイル */}
        {categories.map((cat) => (
          <Button
            key={cat.id}
            variant="subtle"
            size="sm"
            onClick={() => onCategoryToggle(cat.id)}
            aria-pressed={activeCategoryIds.includes(cat.id)}
            className={`gap-1 rounded-full px-3 ${
              activeCategoryIds.includes(cat.id)
                ? 'bg-primary/35 text-brand-2 hover:bg-primary/45'
                : 'border-border bg-surface text-text-muted hover:text-text'
            }`}
          >
            {cat.icon && (
              <span className="material-icons text-[11px]" aria-hidden="true">
                {cat.icon}
              </span>
            )}
            {cat.name}
          </Button>
        ))}

        {/* 担当者プルダウン: チームの全メンバーを常に表示 */}
        <Dropdown
          value={activeAssigneeId ?? ''}
          options={[
            { value: '', label: '担当者: すべて' },
            ...members.map((m) => ({ value: m.userId, label: m.displayName })),
          ]}
          // 値 '' は Base UI では未選択扱いになり placeholder が出るため、placeholder に同じ文言を入れる
          placeholder="担当者: すべて"
          onChange={(v) => onAssigneeChange(v || null)}
          size="sm"
          className="w-auto shrink-0 rounded-full"
          aria-label="担当者でフィルタ"
        />
      </div>

      {/* 右エリア: アクションボタン群（縮まない） */}
      <div className="flex items-center gap-2 shrink-0">
        {/* タスク件数テキスト */}
        <span className="text-[12px] text-text-muted whitespace-nowrap">{taskCount}件</span>

        {/* タスク追加の導線はPC=各列下部の「＋」、モバイル=FABに集約（ツールバーのボタンは廃止） */}

        {/* ステータス・カテゴリ設定ボタン: Next.js router で遷移 */}
        <Button
          variant="secondary"
          size="sm"
          onClick={() => router.push('/settings/categories')}
          aria-label="ステータス・カテゴリ設定"
        >
          設定
        </Button>

        {/* ヒント表示ボタン */}
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onShowHint}
          className="rounded-full border-border bg-surface text-[13px] font-bold text-text-muted hover:text-text"
          aria-label="ヒントを表示"
          title="操作ヒントを表示"
        >
          ?
        </Button>
      </div>
    </div>
  );
}
