import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import type { Category, TaskStatus, TeamMember } from '@/types/entities';

/** 状態名。色とアイコンを添える（色だけで伝えない） */
export function StatusLabel({ status }: { status: TaskStatus | undefined }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      {status?.icon ? (
        <span
          className="material-icons shrink-0 text-[14px]"
          style={{ color: status.color }}
          aria-hidden="true"
        >
          {status.icon}
        </span>
      ) : (
        <span
          className="size-2 shrink-0 rounded-full"
          style={{ background: status?.color ?? 'var(--border-strong)' }}
          aria-hidden="true"
        />
      )}
      <span className="truncate">{status?.name ?? '—'}</span>
    </span>
  );
}

/** カテゴリ名のチップ（色とアイコン付き）。カテゴリが無ければ出さない */
export function CategoryChip({ category }: { category: Category | undefined }) {
  if (!category) return null;
  return (
    <Badge
      className="gap-1 px-2 py-0.5 text-[10px] leading-none font-bold normal-case"
      style={{
        backgroundColor: category.color + '26',
        color: category.color,
        borderColor: category.color + '4d',
      }}
    >
      {category.icon && (
        <span className="material-icons text-[10px]" aria-hidden="true">
          {category.icon}
        </span>
      )}
      {category.name}
    </Badge>
  );
}

/** 担当者のアバターと表示名。所属者でなくなっていれば「元メンバー」、担当者が無ければ出さない */
export function AssigneeLabel({
  assigneeId,
  members,
}: {
  assigneeId: string | null;
  members: readonly TeamMember[];
}) {
  if (!assigneeId) return null;
  const member = members.find((m) => m.userId === assigneeId);
  const name = member?.displayName ?? '元メンバー';
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Avatar initials={name.slice(0, 2)} src={member?.avatarUrl} size="sm" />
      <span className="truncate">{name}</span>
    </span>
  );
}
