'use client';

import { useEffect, useMemo, useState } from 'react';
import { firestoreTaskItemsPort } from '@/lib/repositories/taskItems';
import type { TaskItem } from '@/types/taskItems';

/**
 * 子タスクに添える最上位タスクのタイトル（最上位タスクの ID → タイトル）。
 * 読み込み済みのタスクから引き、無い分は ancestorIds[0] を重複を除いて ID で取得する。
 * 取得に失敗したら error を true にする（タイトルは添えられない）。
 */
export function useTaskItemRootTitles(
  teamId: string | undefined,
  items: readonly TaskItem[]
): { rootTitles: ReadonlyMap<string, string>; error: boolean } {
  /** ID で取得した分。削除済みは null */
  const [fetched, setFetched] = useState<ReadonlyMap<string, string | null>>(new Map());
  const [error, setError] = useState(false);

  const loaded = useMemo(() => new Map(items.map((i) => [i.id, i.title])), [items]);
  // 配列のままだと購読のたびに取得し直すので、文字列にして比べる
  const missingKey = useMemo(() => {
    const ids = new Set<string>();
    for (const i of items) {
      const rootId = i.ancestorIds[0];
      if (rootId && !loaded.has(rootId) && !fetched.has(rootId)) ids.add(rootId);
    }
    return [...ids].sort().join('\n');
  }, [items, loaded, fetched]);

  useEffect(() => {
    if (!teamId || !missingKey) return;
    let cancelled = false;
    const ids = missingKey.split('\n');
    firestoreTaskItemsPort.getItems(teamId, ids).then(
      (roots) => {
        if (cancelled) return;
        const titles = new Map(roots.map((r) => [r.id, r.title]));
        setFetched((prev) => {
          const next = new Map(prev);
          for (const id of ids) next.set(id, titles.get(id) ?? null);
          return next;
        });
      },
      () => {
        if (!cancelled) setError(true);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [teamId, missingKey]);

  const rootTitles = useMemo(() => {
    const titles = new Map(loaded);
    for (const [id, title] of fetched) if (title !== null && !titles.has(id)) titles.set(id, title);
    return titles;
  }, [loaded, fetched]);

  return { rootTitles, error };
}
