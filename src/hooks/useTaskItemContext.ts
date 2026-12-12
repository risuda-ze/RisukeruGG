'use client';

import { useMemo } from 'react';
import { useAuthStore } from '@/stores/auth';
import { isMemberRole } from '@/lib/utils/teamRoles';
import type { TaskItemContext } from '@/lib/taskItems/operations';

/**
 * 画面から新タスクの操作層を呼ぶための実行文脈（チーム・操作者・ロール・入口 = web）。
 * チーム未選択・未ログインの間は ctx が null。canWrite はメンバーだけ true
 * （スタッフによる担当タスクの状態の変更は、操作層の canStaffChangeStatus で判定する）。
 */
export function useTaskItemContext(): { ctx: TaskItemContext | null; canWrite: boolean } {
  const uid = useAuthStore((s) => s.currentUser?.uid ?? null);
  const teamId = useAuthStore((s) => s.currentTeam?.id ?? null);
  const role = useAuthStore((s) => s.members.find((m) => m.userId === uid)?.role ?? null);

  return useMemo(
    () => ({
      ctx: teamId && uid ? { teamId, actorId: uid, role, source: 'web' as const } : null,
      canWrite: isMemberRole(role),
    }),
    [teamId, uid, role]
  );
}
