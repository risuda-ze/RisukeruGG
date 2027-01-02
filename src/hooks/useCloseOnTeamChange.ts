'use client';

import { useEffect, useRef } from 'react';
import { useAuthStore } from '@/stores/auth';

/**
 * ダイアログを開いた後にアクティブチームが変わったら close を呼ぶ。
 * 実行中（busy）は呼ばず、終わっても開いたままなら呼ぶ。実行は押した時点のチームに対して続く。
 */
export function useCloseOnTeamChange(open: boolean, busy: boolean, close: () => void): void {
  // 別タブの切り替えでは currentTeamId が先に変わり、currentTeam は後から変わるので両方を見る
  const teamKey = useAuthStore((s) => `${s.currentTeamId}/${s.currentTeam?.id}`);
  const openedKey = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      openedKey.current = null;
      return;
    }
    openedKey.current ??= teamKey;
    if (!busy && openedKey.current !== teamKey) close();
  });
}
