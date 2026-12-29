// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';

/**
 * 完了したタスクの自動削除（変更仕様 briefs-to-task-items の PR J）。
 * 定期実行は 12/10 0:30 JST に走る（基準時刻は 12/3 0:30 JST）。
 * Firestore は functions/src/lib/admin の db をインメモリの代替に差し替える。
 */

// firebase-functions の logger は、読み込んだ時点の console を持ち続ける。import より前に差し替えて出力を受け取る
const consoleError = vi.hoisted(() => vi.spyOn(console, 'error').mockImplementation(() => {}));
vi.hoisted(() => vi.spyOn(console, 'info').mockImplementation(() => {}));

vi.mock('../../../functions/src/lib/admin', async () => ({
  db: (await import('../videoRequests/fakeFirestore')).db,
}));

import { db, docsIn, failures, resetFakeFirestore, store } from '../videoRequests/fakeFirestore';
import {
  blocksDeletion,
  deleteCompletedTaskItemsAt,
  isExpiredDone,
} from '../../../functions/src/taskItems/deleteCompletedTaskItems';
import { cleanupDeletedVideoTaskItem } from '../../../functions/src/videoRequests/taskItemCleanup';
import { selectTaskItemNotice } from '../../../functions/src/notifications/taskItemNotifications';
import { toTaskItem } from '@/lib/taskItems/convert';
import { completionStats } from '@/lib/taskItems/list';
import type { TaskStatus } from '@/types/entities';

const TEAM = 'teamA';
const items = (team = TEAM) => `teams/${team}/taskItems`;
const events = (team = TEAM) => `teams/${team}/taskItemEvents`;
const requests = `teams/${TEAM}/videoRequests`;

const NOW = new Date('2026-12-10T00:30:00+09:00');
const CUTOFF = new Date('2026-12-03T00:30:00+09:00').getTime();
const at = (iso: string) => Timestamp.fromDate(new Date(`${iso}+09:00`));
const OLD = at('2026-11-20T00:00:00');
const DONE = new Set(['done_a', 'done_b']);

const realRunTransaction = db.runTransaction;

function setStatuses(team: string, statuses: Record<string, 'done' | null>) {
  store.set(`teams/${team}`, { name: team });
  for (const [id, role] of Object.entries(statuses))
    store.set(`teams/${team}/taskStatuses/${id}`, { role });
}

function put(
  id: string,
  fields: { columnId?: string; updatedAt?: Timestamp; parentId?: string } & Record<string, unknown>,
  team = TEAM
) {
  const { parentId, ...rest } = fields;
  const parent = parentId ? store.get(`${items(team)}/${parentId}`) : undefined;
  store.set(`${items(team)}/${id}`, {
    title: id,
    columnId: 'done_a',
    createdAt: OLD,
    updatedAt: OLD,
    parentId: parentId ?? null,
    ancestorIds: parentId
      ? [...((parent?.ancestorIds as string[] | undefined) ?? []), parentId]
      : [],
    ...rest,
  });
}

const exists = (id: string, team = TEAM) => store.has(`${items(team)}/${id}`);
const removed = (team = TEAM) => docsIn(events(team)).filter((e) => e.type === 'item.removed');

/** 削除されたタスクについて、削除のトリガー（依頼の片付け）を動かす */
async function runTriggers(before: Array<Record<string, unknown> & { id: string }>) {
  for (const d of before) if (!exists(d.id)) await cleanupDeletedVideoTaskItem(TEAM, d.id, d);
}

beforeEach(() => {
  resetFakeFirestore();
  consoleError.mockClear();
  setStatuses(TEAM, { todo: null, doing: null, done_a: 'done', done_b: 'done' });
});

afterEach(() => vi.restoreAllMocks());

describe('削除の条件の判定', () => {
  it('完了の状態で、最後の更新が基準時刻より前のときだけ true（基準時刻ちょうどは残す）', () => {
    const item = (columnId: string, ms: number | null) => ({
      columnId,
      updatedAt: ms === null ? undefined : Timestamp.fromMillis(ms),
    });
    expect(isExpiredDone(item('done_a', CUTOFF - 1), DONE, CUTOFF)).toBe(true);
    expect(isExpiredDone(item('done_b', CUTOFF - 1), DONE, CUTOFF)).toBe(true);
    expect(isExpiredDone(item('done_a', CUTOFF), DONE, CUTOFF)).toBe(false);
    expect(isExpiredDone(item('done_a', CUTOFF + 1), DONE, CUTOFF)).toBe(false);
    expect(isExpiredDone(item('doing', CUTOFF - 1), DONE, CUTOFF)).toBe(false);
    expect(isExpiredDone(item('done_a', null), DONE, CUTOFF)).toBe(false);
  });

  it('サムネ付きの依頼は、動画・サムネの両方が完了したときだけ削除を見送らない', () => {
    expect(blocksDeletion(undefined)).toBe(false);
    expect(blocksDeletion({ thumbnailTaskId: null, status: 'in_progress' })).toBe(false);
    expect(
      blocksDeletion({ thumbnailTaskId: 't', status: 'completed', thumbnailStatus: 'completed' })
    ).toBe(false);
    expect(
      blocksDeletion({
        thumbnailTaskId: 't',
        status: 'completed',
        thumbnailStatus: 'review_requested',
      })
    ).toBe(true);
    expect(
      blocksDeletion({ thumbnailTaskId: 't', status: 'in_progress', thumbnailStatus: 'completed' })
    ).toBe(true);
  });
});

describe('定期実行', () => {
  it('AC-124: 基準時刻より前に更新した完了の単発タスクだけを削除し、item.removed を 1 件追記する', async () => {
    put('X', { title: 'タスクX', updatedAt: at('2026-12-02T23:00:00') });
    put('Y', { updatedAt: at('2026-12-03T09:00:00') });
    put('Z', { columnId: 'doing', updatedAt: at('2026-11-01T00:00:00') });
    store.set(`${events()}/old`, { itemId: 'X', rootId: 'X', type: 'item.created', seq: 0 });

    expect(await deleteCompletedTaskItemsAt(NOW)).toEqual({ roots: 1, items: 1 });

    expect([exists('X'), exists('Y'), exists('Z')]).toEqual([false, true, true]);
    expect(store.has(`${events()}/old`)).toBe(true);
    expect(removed()).toEqual([
      expect.objectContaining({
        itemId: 'X',
        rootId: 'X',
        before: { title: 'タスクX' },
        after: { descendantCount: 0 },
        actorId: null,
        source: 'system',
        seq: 0,
        opId: expect.any(String),
      }),
    ]);
  });

  it('AC-125 (1): 親が未完了なら、完了した子も削除しない', async () => {
    put('P', { columnId: 'doing' });
    put('C1', { parentId: 'P' });
    put('C2', { parentId: 'P' });
    put('C3', { parentId: 'P', columnId: 'doing' });

    await deleteCompletedTaskItemsAt(NOW);

    expect(docsIn(items())).toHaveLength(4);
    expect(docsIn(events())).toHaveLength(0);
  });

  it('AC-125 (2): 配下の 1 件が基準時刻より後に更新されていれば、1 件も削除しない', async () => {
    put('P', {});
    put('C1', { parentId: 'P' });
    put('C2', { parentId: 'P', updatedAt: at('2026-12-05T00:00:00') });
    put('C3', { parentId: 'P' });

    await deleteCompletedTaskItemsAt(NOW);

    expect(docsIn(items())).toHaveLength(4);
    expect(docsIn(events())).toHaveLength(0);
  });

  it('AC-125 (3): 4 件とも条件を満たせば、孫を含めて削除し、記録は親の 1 件だけ', async () => {
    put('P', {});
    put('C1', { parentId: 'P', updatedAt: at('2026-12-02T23:59:59') });
    put('C2', { parentId: 'P' });
    put('G', { parentId: 'C2' });

    expect(await deleteCompletedTaskItemsAt(NOW)).toEqual({ roots: 1, items: 4 });

    expect(docsIn(items())).toHaveLength(0);
    expect(removed()).toEqual([
      expect.objectContaining({ itemId: 'P', after: { descendantCount: 3 } }),
    ]);
  });

  it('AC-126: 子の 1 件を未完了に戻してあれば、親も子も削除しない', async () => {
    put('P', {});
    put('C1', { parentId: 'P', columnId: 'doing', updatedAt: at('2026-12-08T00:00:00') });
    put('C2', { parentId: 'P' });

    await deleteCompletedTaskItemsAt(NOW);

    expect(docsIn(items())).toHaveLength(3);
  });

  it('AC-127: 完了の状態ごとに削除し、完了の状態が 0 個のチームでは削除しない', async () => {
    put('A', { columnId: 'done_a' });
    put('B', { columnId: 'done_b' });
    setStatuses('teamB', { todo: null, doing: null });
    put('N', { columnId: 'todo' }, 'teamB');

    expect(await deleteCompletedTaskItemsAt(NOW)).toEqual({ roots: 2, items: 2 });

    expect(docsIn(items())).toHaveLength(0);
    expect(exists('N', 'teamB')).toBe(true);
  });

  describe('動画依頼のタスク', () => {
    function seedRequest(status: string, thumbnailStatus: string | null, withThumbnail = true) {
      store.set(`${requests}/req`, {
        taskId: 'video',
        thumbnailTaskId: withThumbnail ? 'thumb' : null,
        status,
        thumbnailStatus,
      });
      put('video', { videoRequestId: 'req' });
      if (withThumbnail) put('thumb', { thumbnailRequestId: 'req' });
    }

    it('AC-128 (1): サムネが完了していない依頼のタスクは、どちらも削除しない', async () => {
      seedRequest('completed', 'review_requested');

      await deleteCompletedTaskItemsAt(NOW);

      expect([exists('video'), exists('thumb'), store.has(`${requests}/req`)]).toEqual([
        true,
        true,
        true,
      ]);
    });

    it('AC-128 (2): 定期実行の後にトリガーが動くとき、2 つのタスクと依頼が消え、記録は 1 件ずつ', async () => {
      seedRequest('completed', 'completed');
      const before = docsIn(items());

      await deleteCompletedTaskItemsAt(NOW);
      await runTriggers(before);

      expect(docsIn(items())).toHaveLength(0);
      expect(store.has(`${requests}/req`)).toBe(false);
      expect(removed().map((e) => [e.itemId, e.actorId, e.source])).toEqual([
        ['video', null, 'system'],
        ['thumb', null, 'system'],
      ]);
    });

    it('AC-128 (2): トリガーがサムネのタスクを先に削除しても、サムネの記録は 1 件', async () => {
      seedRequest('completed', 'completed');
      // 定期実行のトランザクション 1 件ごとの直後に、削除のトリガーを動かす
      let inTrigger = false;
      vi.spyOn(db, 'runTransaction').mockImplementation(
        async (fn: Parameters<typeof realRunTransaction>[0]) => {
          const before = docsIn(items());
          const result = await realRunTransaction(fn);
          if (!inTrigger) {
            inTrigger = true;
            await runTriggers(before);
            inTrigger = false;
          }
          return result;
        }
      );

      await deleteCompletedTaskItemsAt(NOW);

      expect(docsIn(items())).toHaveLength(0);
      expect(store.has(`${requests}/req`)).toBe(false);
      expect(removed().map((e) => e.itemId)).toEqual(['video', 'thumb']);
    });

    it('AC-129: サムネの無い依頼の動画のタスクは削除し、トリガーが依頼を削除する', async () => {
      seedRequest('in_progress', null, false);
      const before = docsIn(items());

      await deleteCompletedTaskItemsAt(NOW);
      await runTriggers(before);

      expect(exists('video')).toBe(false);
      expect(store.has(`${requests}/req`)).toBe(false);
    });

    it('AC-135: 同じ親の子になった動画・サムネのタスクは、親ごと削除し、記録は親の 1 件だけ', async () => {
      store.set(`${requests}/req`, {
        taskId: 'video',
        thumbnailTaskId: 'thumb',
        status: 'completed',
        thumbnailStatus: 'completed',
      });
      put('P', {});
      put('video', { parentId: 'P', videoRequestId: 'req' });
      put('thumb', { parentId: 'P', thumbnailRequestId: 'req' });
      const before = docsIn(items());

      await deleteCompletedTaskItemsAt(NOW);
      await runTriggers(before);

      expect(docsIn(items())).toHaveLength(0);
      expect(store.has(`${requests}/req`)).toBe(false);
      expect(removed()).toEqual([
        expect.objectContaining({ itemId: 'P', after: { descendantCount: 2 } }),
      ]);
    });

    it('同じ親の子でも、依頼のサムネが完了していなければ親ごと見送る', async () => {
      store.set(`${requests}/req`, {
        taskId: 'video',
        thumbnailTaskId: 'thumb',
        status: 'completed',
        thumbnailStatus: 'in_progress',
      });
      put('P', {});
      put('video', { parentId: 'P', videoRequestId: 'req' });

      await deleteCompletedTaskItemsAt(NOW);

      expect(docsIn(items())).toHaveLength(2);
    });
  });

  it('AC-130: 自動削除の記録では、作成・変更の通知を送らない', async () => {
    put('P', { discord: { threadId: 'th', channelId: 'ch', summaryMessageId: 'm' } });
    put('C1', { parentId: 'P' });

    await deleteCompletedTaskItemsAt(NOW);

    const [event] = removed();
    expect(event).toMatchObject({ itemId: 'P', seq: 0 });
    expect(selectTaskItemNotice([event as never])).toBeNull();
  });

  it('AC-131: 完了率・統計カードは、削除されたタスクを数えない', async () => {
    put('D1', {});
    put('D2', { updatedAt: at('2026-12-09T00:00:00') });
    put('U1', { columnId: 'todo' });
    put('U2', { columnId: 'doing' });
    const statuses = docsIn(`teams/${TEAM}/taskStatuses`) as unknown as TaskStatus[];
    const stats = () =>
      completionStats(
        docsIn(items()).map((d) => toTaskItem(d.id, d)),
        statuses
      );
    expect(stats()).toEqual({ done: 2, total: 4, rate: 50 });

    await deleteCompletedTaskItemsAt(NOW);

    expect(stats()).toEqual({ done: 1, total: 3, rate: 33 });
  });

  it('AC-132: 読み直しで未完了なら削除せず、書き込みの失敗はエラーで終わり、次の実行で削除する', async () => {
    put('A', {});
    put('A1', { parentId: 'A' });
    put('B', {});
    put('B1', { parentId: 'B' });
    let call = 0;
    vi.spyOn(db, 'runTransaction').mockImplementation(
      async (fn: Parameters<typeof realRunTransaction>[0]) => {
        call += 1;
        // A: 候補を読んだ後、トランザクションの前に配下が「作業中」に変わる
        if (call === 1)
          store.set(`${items()}/A1`, {
            ...store.get(`${items()}/A1`),
            columnId: 'doing',
            updatedAt: Timestamp.fromDate(NOW),
          });
        // B: 書き込みを失敗させる
        if (call === 2) failures.commits = 1;
        return realRunTransaction(fn);
      }
    );

    await expect(deleteCompletedTaskItemsAt(NOW)).rejects.toThrow('commit failed');
    expect(docsIn(items()).map((d) => d.id)).toEqual(['A', 'A1', 'B', 'B1']);
    expect(docsIn(events())).toHaveLength(0);
    expect(consoleError).toHaveBeenCalled();

    vi.mocked(db.runTransaction).mockRestore();
    expect(await deleteCompletedTaskItemsAt(NOW)).toEqual({ roots: 1, items: 2 });
    expect(docsIn(items()).map((d) => d.id)).toEqual(['A', 'A1']);
  });

  it('候補を読んだ後に最上位が削除されていれば、何も書かない', async () => {
    put('A', {});
    vi.spyOn(db, 'runTransaction').mockImplementation(
      async (fn: Parameters<typeof realRunTransaction>[0]) => {
        store.delete(`${items()}/A`);
        return realRunTransaction(fn);
      }
    );

    expect(await deleteCompletedTaskItemsAt(NOW)).toEqual({ roots: 0, items: 0 });
    expect(docsIn(events())).toHaveLength(0);
  });
});
