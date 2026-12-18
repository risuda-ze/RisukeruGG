import type { TeamMember, TeamRole } from '@/types/entities';

export const ROLE_LABELS: Record<TeamRole, string> = {
  member: 'メンバー',
  staff: 'スタッフ',
};

export const ROLE_BADGE: Record<TeamRole, 'purple' | 'amber'> = {
  member: 'purple',
  staff: 'amber',
};

/**
 * 保存値をロールに変換する。
 * `member` 以外（旧値や未知の値）は管理者にしないため `staff` に倒す。
 */
export function toTeamRole(raw: unknown): TeamRole {
  return raw === 'member' ? 'member' : 'staff';
}

/** メンバー（チームの全権限）か */
export function isMemberRole(role: TeamRole | null | undefined): boolean {
  return role === 'member';
}

/**
 * 自分がチームの最後のメンバー（全権限のロール）か。自分以外にメンバーがいなければ true。
 * 最後のメンバーは、ほかの所属者がいる間は退出・アカウント削除の前に、別の所属者をメンバーにする必要がある。
 */
export function isLastMember(
  members: ReadonlyArray<{ userId: string; role: TeamRole }>,
  uid: string | null | undefined
): boolean {
  if (!uid) return false;
  const me = members.find((m) => m.userId === uid);
  return isMemberRole(me?.role) && !members.some((m) => m.userId !== uid && isMemberRole(m.role));
}

/**
 * 自分が最後のメンバーで、ほかに所属者がいるチームを、そのチームの自分以外の所属者（指名の候補）とともに返す。
 * アカウント削除では、これらすべてのチームで新しいメンバーの指名が必要（TE-010-3）。
 */
export function teamsNeedingNewMember<
  T extends { id: string },
  M extends { userId: string; role: TeamRole },
>(
  teams: ReadonlyArray<{ team: T; members: ReadonlyArray<M> }>,
  uid: string | null | undefined
): { team: T; candidates: M[] }[] {
  return teams
    .filter(({ members }) => isLastMember(members, uid) && members.length > 1)
    .map(({ team, members }) => ({ team, candidates: members.filter((m) => m.userId !== uid) }));
}

/**
 * 作成者本人かメンバーか。スタッフが「自分が作ったもの」を扱えるかの判定。
 * `createdBy` が無い・Discord 経由（'discord-bot'）・退会済みは誰にも一致せず、メンバーのみが扱える。
 */
export function canManageCreated(
  role: TeamRole | null | undefined,
  createdBy: string | null | undefined,
  uid: string | null | undefined
): boolean {
  return isMemberRole(role) || (!!uid && !!createdBy && createdBy === uid);
}

/**
 * ダッシュボードの「チームメンバー」欄の並び（TE-026-1）。
 * ロール（メンバー → スタッフ）→ 参加日時の古い順 → 表示名（'ja'）→ ユーザー ID（コード単位順。一意化のみ）。
 */
export function compareMembersForDashboard(
  a: Pick<TeamMember, 'userId' | 'role' | 'displayName' | 'joinedAt'>,
  b: Pick<TeamMember, 'userId' | 'role' | 'displayName' | 'joinedAt'>
): number {
  return (
    Number(!isMemberRole(a.role)) - Number(!isMemberRole(b.role)) ||
    a.joinedAt.getTime() - b.joinedAt.getTime() ||
    a.displayName.localeCompare(b.displayName, 'ja') ||
    (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0)
  );
}

/** TE-026-1 の順に並べたコピーを返す。渡した配列（ストアの配列）は変えない */
export function sortMembersForDashboard<T extends Parameters<typeof compareMembersForDashboard>[0]>(
  members: ReadonlyArray<T>
): T[] {
  return [...members].sort(compareMembersForDashboard);
}
