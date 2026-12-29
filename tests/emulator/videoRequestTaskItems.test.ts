// 動画依頼のタスクへの書き込みを Firestore Emulator で確かめる（変更仕様 briefs-to-task-items の PR G）。実行方法は vitest.emulator.config.ts を参照。
// 対象は、tests/unit/videoRequests/ の代替の Firestore では確かめられない実物のトランザクション（読み書きの順序、トランザクション内のクエリ）
import { defined } from '../helpers/defined';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

const PROJECT = 'demo-risukeru';
const admin = vi.hoisted((): { db: unknown } => ({ db: null }));
vi.mock('@/lib/firebase/admin', () => ({ getAdminFirestore: () => admin.db }));

import {
  approveVideoRequest,
  createVideoRequest,
  updateVideoRequest,
} from '../../functions/src/videoRequests/videoRequests';
import { cleanupDeletedVideoTaskItem } from '../../functions/src/videoRequests/taskItemCleanup';
import { handleDelivery } from '@/app/api/discord/interactions/handlers/handleVideoDelivery';
import { toTaskItem, toTaskItemEvent } from '@/lib/taskItems/convert';

const TEAM = 'video-request-test';
const ME = 'u_me';
const GUILD = '100000000000000001';
const call = (data: unknown) => ({ data, auth: { uid: ME } }) as never;
const jst = (day: number) => new Date(`2026-12-${day}T00:00:00+09:00`);
const input = {
  teamId: TEAM,
  title: '新作',
  editorDiscordIds: ['400000000000000001'],
  videoType: 'long' as const,
  summary: 'カット編集',
  projectManagementUrl: 'https://example.com/pm',
  notes: null,
  titleIdea: '仮タイトル',
  startAt: '2026-12-10',
  firstDraftDueAt: '2026-12-15',
  finalPackageDueAt: '2026-12-20',
};

let db: Firestore;
const team = () => db.doc(`teams/${TEAM}`);
const item = async (id: string) => {
  const snap = await team().collection('taskItems').doc(id).get();
  return snap.exists ? toTaskItem(snap.id, defined(snap.data())) : null;
};
const events = async () =>
  (await team().collection('taskItemEvents').get()).docs.map((e) =>
    toTaskItemEvent(e.id, e.data())
  );
const request = async (id: string) =>
  (await team().collection('videoRequests').doc(id).get()).data();

async function create() {
  const { videoRequestId, taskId } = await createVideoRequest.run(call(input));
  const thumbnailTaskId = defined(await request(videoRequestId)).thumbnailTaskId as string;
  return { videoRequestId, taskId, thumbnailTaskId };
}

async function addChild(parentId: string) {
  const ref = team().collection('taskItems').doc();
  const now = new Date();
  await ref.set({
    title: '子',
    columnId: 'todo',
    parentId,
    ancestorIds: [parentId],
    createdAt: now,
    updatedAt: now,
  });
  return ref.id;
}

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw new Error('FIRESTORE_EMULATOR_HOST が無い。firebase emulators:exec から実行する');
  db = getFirestore(getApps()[0] ?? initializeApp({ projectId: PROJECT }));
  admin.db = db;
});

beforeEach(async () => {
  const res = await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  expect(res.ok).toBe(true);
  await team().collection('members').doc(ME).set({ role: 'member' });
  await team().collection('discord').doc('config').set({ guildId: GUILD });
  await team()
    .collection('settings')
    .doc('videoRequests')
    .set({
      pendingColumnId: 'todo',
      progressColumnId: 'doing',
      reviewColumnId: 'review',
      createThumbnailTask: true,
      routing: {
        editorChannelId: '200000000000000001',
        thumbnailChannelId: '200000000000000002',
      },
    });
  const statuses = { todo: 0, doing: 1, review: 2, done_a: 4, done_b: 3 };
  for (const [id, order] of Object.entries(statuses))
    await team()
      .collection('taskStatuses')
      .doc(id)
      .set({ order, role: id.startsWith('done') ? 'done' : null });
});

afterEach(() => vi.unstubAllGlobals());

describe('動画依頼の Functions', () => {
  it('作成・編集・承認が、操作層の読み取りで読めるタスクと記録を書く', async () => {
    const { videoRequestId, taskId, thumbnailTaskId } = await create();
    expect(await item(taskId)).toMatchObject({
      title: '動画依頼: 新作',
      description: 'カット編集',
      startAt: jst(10),
      dueAt: jst(21),
      allDay: true,
      parentId: null,
      videoRequestId,
      createdBy: ME,
    });
    expect(await item(thumbnailTaskId)).toMatchObject({ thumbnailRequestId: videoRequestId });

    // 子を持つ動画のタスクは日時を変えず、子の無いサムネのタスクは日時も変える（トランザクション内のクエリ）
    const child = await addChild(taskId);
    await updateVideoRequest.run(
      call({ ...input, videoRequestId, title: '新作2', finalPackageDueAt: '2026-12-25' })
    );
    expect(await item(taskId)).toMatchObject({ title: '動画依頼: 新作2', dueAt: jst(21) });
    expect(await item(thumbnailTaskId)).toMatchObject({
      title: 'サムネイル制作: 新作2',
      dueAt: jst(26),
    });

    // 承認で、配下も order が最小の完了の状態になる
    await team().collection('videoRequests').doc(videoRequestId).update({
      status: 'review_requested',
      'discord.status': 'created',
    });
    await approveVideoRequest.run(call({ teamId: TEAM, videoRequestId }));
    expect(defined(await item(taskId)).columnId).toBe('done_b');
    expect(defined(await item(child)).columnId).toBe('done_b');

    const all = await events();
    expect(
      all
        .filter((e) => e.itemId === taskId)
        .map((e) => e.type)
        .sort()
    ).toEqual(['item.created', 'item.status_changed', 'item.title_changed']);
    const thumbnailEdit = all.filter((e) => e.itemId === thumbnailTaskId && e.opId && e.seq >= 0);
    const dates = defined(thumbnailEdit.find((e) => e.type === 'item.dates_changed'));
    const title = defined(thumbnailEdit.find((e) => e.type === 'item.title_changed'));
    expect([title.seq, dates.seq, title.opId]).toEqual([0, 1, dates.opId]);
    expect(dates.after).toEqual({ startAt: jst(10), dueAt: jst(26), allDay: true });
  });

  it('動画のタスクの削除の片付けは、依頼・サムネのタスク・その子を消し、再実行では何も書かない', async () => {
    const { videoRequestId, taskId, thumbnailTaskId } = await create();
    const child = await addChild(thumbnailTaskId);
    const ref = team().collection('taskItems').doc(taskId);
    const deleted = defined((await ref.get()).data());
    await ref.delete();

    await cleanupDeletedVideoTaskItem(TEAM, taskId, deleted);
    expect(await request(videoRequestId)).toBeUndefined();
    expect(await item(thumbnailTaskId)).toBeNull();
    expect(await item(child)).toBeNull();

    await cleanupDeletedVideoTaskItem(TEAM, taskId, deleted);
    const removed = (await events()).filter((e) => e.type === 'item.removed');
    expect(removed).toHaveLength(1);
    expect(removed[0]).toMatchObject({
      itemId: thumbnailTaskId,
      after: { descendantCount: 1 },
      actorId: null,
      source: 'system',
    });
  });
});

describe('動画の納品', () => {
  it('受付の記録・依頼の更新と同じトランザクションで、タスクと配下を確認待ちへ移す', async () => {
    const { videoRequestId, taskId } = await create();
    const child = await addChild(taskId);
    await team()
      .collection('videoRequests')
      .doc(videoRequestId)
      .update({
        status: 'in_progress',
        discord: { status: 'created', guildId: GUILD, editorThreadIds: ['300000000000000001'] },
      });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({}))
    );
    const delivery = {
      kind: 'submit' as const,
      teamId: TEAM,
      requestId: videoRequestId,
      guild: GUILD,
      channel: '300000000000000001',
      user: '400000000000000001',
      interaction: 'interaction-1',
      app: 'app',
      token: 'token',
      url: 'https://example.com/delivery',
      note: '',
    };
    await handleDelivery(delivery);
    await handleDelivery(delivery);

    expect(await item(taskId)).toMatchObject({ columnId: 'review', updatedBy: 'discord-bot' });
    expect(defined(await item(child)).columnId).toBe('review');
    expect(await request(videoRequestId)).toMatchObject({
      status: 'review_requested',
      deliveryUrls: ['https://example.com/delivery'],
    });
    const changed = (await events()).filter((e) => e.type === 'item.status_changed');
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ itemId: taskId, actorId: null, source: 'discord' });
  });
});
