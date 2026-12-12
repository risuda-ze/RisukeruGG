import { Dropdown } from '@/components/ui/Dropdown';
import { Input, fieldLabelClass } from '@/components/ui/Input';
import type { GanttSearch } from '@/lib/taskItems/gantt';
import type { Category, TeamMember } from '@/types/entities';

interface Props {
  search: GanttSearch;
  onChange: (search: GanttSearch) => void;
  members: readonly TeamMember[];
  categories: readonly Category[];
}

/** 検索条件の入力欄（タイトル・担当者・カテゴリ）。ガントと一覧で共用する */
export function GanttSearchFields({ search, onChange, members, categories }: Props) {
  return (
    <>
      <div className="w-full sm:w-64">
        <Input
          id="gantt-filter-title"
          type="search"
          label="タイトル"
          value={search.title}
          onChange={(e) => onChange({ ...search, title: e.target.value })}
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
          onChange={(assigneeId) => onChange({ ...search, assigneeId })}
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
          onChange={(categoryId) => onChange({ ...search, categoryId })}
        />
      </label>
    </>
  );
}
