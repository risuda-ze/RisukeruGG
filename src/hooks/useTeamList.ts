import { useEffect, useState } from 'react';

type Subscribe<T> = (
  teamId: string,
  callback: (items: T[], fromCache: boolean) => void,
  onError: (err: Error) => void
) => () => void;

const EMPTY: never[] = [];

/**
 * チームの一覧を購読する。前のチーム・前のユーザーの値は返さない（切り替えた直後は未着に戻る）。
 * error は、購読の失敗か、サーバーに届かず（オフライン）0 件かを確かめられていないことを表す。
 */
export function useTeamList<T>(
  subscribe: Subscribe<T>,
  uid: string | undefined,
  teamId: string | null
) {
  const key = `${uid}|${teamId}`;
  const [state, setState] = useState<{ key: string; items: T[]; error: boolean } | null>(null);

  useEffect(() => {
    if (!teamId) return;
    const unsubscribe = subscribe(
      teamId,
      (items, fromCache) => setState({ key, items, error: fromCache && items.length === 0 }),
      () => setState({ key, items: [], error: true })
    );
    return () => {
      unsubscribe();
      setState(null);
    };
  }, [subscribe, teamId, key]);

  const current = state?.key === key ? state : null;
  return {
    items: current?.items ?? EMPTY,
    ready: !teamId || current !== null,
    error: current?.error ?? false,
  };
}
