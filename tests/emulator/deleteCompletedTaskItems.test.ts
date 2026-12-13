// 完了した新タスクの自動削除を Firestore Emulator で確かめる（変更仕様 briefs-to-task-items の PR J）。
// 実物のトランザクションの中での ancestorIds array-contains のクエリと、最上位と配下 201 件の削除が 1 回に収まることを対象にする。
// 実行方法は vitest.emulator.config.ts を参照。
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';

import { deleteCompletedTaskItemsAt } from '../../functions/src/taskItems/deleteCompletedTaskItems';
import { cleanupDeletedVideoTaskItem } from '../../functions/src/videoRequests/taskItemCleanup';
import { toTaskItemEvent } from '@/lib/taskItems/convert';

const PROJECT = 'demo-risukeru';
const TEAM = 'auto-delete-test';
const NOW = new Date('2026-12-10T00:30:00+09:00');
const OLD = Timestamp.fromDate(new Date('2026-11-20T00:00:00+09:00'));

let db: Firestore;
const team = () => db.doc(`teams/${TEAM}`);
const itemIds = async () => (await team().collection('taskItems').get()).docs.map((d) => d.id);
const removed = async () =>
  (await team().collection('taskItemEvents').where('type', '==', 'item.removed').get()).docs.map(
    (e) => toTaskItemEvent(e.id, e.data())
  );

async function put(id: string, fields: Record<string, unknown> = {}, ancestorIds: string[] = []) {
  await team()
    .collection('taskItems')
    .doc(id)
    .set({
      title: id,
      columnId: 'done',
      updatedAt: OLD,
      parentId: ancestorIds.at(-1) ?? null,
      ancestorIds,
      ...fields,
    });
}

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw new Error('FIRESTORE_EMULATOR_HOST が無い。firebase emulators:exec から実行する');
  db = getFirestore(getApps()[0] ?? initializeApp({ projectId: PROJECT }));
});

beforeEach(async () => {
  const res = await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  expect(res.ok).toBe(true);
  await team().set({ name: 'チーム' });
  await team().collection('taskStatuses').doc('doing').set({ role: null });
  await team().collection('taskStatuses').doc('done').set({ role: 'done' });
});

describe('完了した新タスクの自動削除', () => {
  it('最上位と配下 200 件（201 件）を 1 回のトランザクションで削除し、記録は最上位の 1 件だけ', async () => {
    await put('root');
    const batch = db.batch();
    for (let i = 0; i < 200; i++)
      batch.set(team().collection('taskItems').doc(`c${i}`), {
        title: `c${i}`,
        columnId: 'done',
        updatedAt: OLD,
        parentId: 'root',
        ancestorIds: ['root'],
      });
    await batch.commit();
    await put('fresh', { updatedAt: Timestamp.fromDate(new Date('2026-12-03T09:00:00+09:00')) });

    expect(await deleteCompletedTaskItemsAt(NOW)).toEqual({ roots: 1, items: 201 });

    expect(await itemIds()).toEqual(['fresh']);
    expect(await removed()).toEqual([
      expect.objectContaining({
        itemId: 'root',
        rootId: 'root',
        before: { title: 'root' },
        after: { descendantCount: 200 },
        actorId: null,
        source: 'system',
        seq: 0,
      }),
    ]);
  });

  it('配下に未完了が 1 件でもあれば、最上位も配下も残す', async () => {
    await put('root');
    await put('c1', {}, ['root']);
    await put('g1', { columnId: 'doing' }, ['root', 'c1']);

    expect(await deleteCompletedTaskItemsAt(NOW)).toEqual({ roots: 0, items: 0 });
    expect((await itemIds()).sort()).toEqual(['c1', 'g1', 'root']);
  });

  it('AC-128 (2)・AC-135: 依頼の片付けのトリガーと合わせて、依頼とタスクが消え、記録はタスク 1 件につき 1 件まで', async () => {
    const request = (id: string, taskId: string, thumbnailTaskId: string) =>
      team().collection('videoRequests').doc(id).set({
        taskId,
        thumbnailTaskId,
        status: 'completed',
        thumbnailStatus: 'completed',
      });
    // 別々の単発タスク
    await request('r1', 'v1', 't1');
    await put('v1', { videoRequestId: 'r1' });
    await put('t1', { thumbnailRequestId: 'r1' });
    // 同じ親の子
    await request('r2', 'v2', 't2');
    await put('p2');
    await put('v2', { videoRequestId: 'r2' }, ['p2']);
    await put('t2', { thumbnailRequestId: 'r2' }, ['p2']);
    const before = (await team().collection('taskItems').get()).docs;

    await deleteCompletedTaskItemsAt(NOW);
    for (const d of before) await cleanupDeletedVideoTaskItem(TEAM, d.id, d.data());

    expect(await itemIds()).toEqual([]);
    expect((await team().collection('videoRequests').get()).empty).toBe(true);
    expect((await removed()).map((e) => [e.itemId, e.after]).sort()).toEqual([
      ['p2', { descendantCount: 2 }],
      ['t1', { descendantCount: 0 }],
      ['v1', { descendantCount: 0 }],
    ]);
  });
});
