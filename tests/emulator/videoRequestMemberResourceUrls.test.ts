// 動画依頼のメンバー共有資料（memberResourceUrls）の書き込みを Firestore Emulator で確かめる
// （変更仕様 member-resource-urls の AC-2b・AC-4・AC-5）。実行方法は vitest.emulator.config.ts を参照。
import { defined } from '../helpers/defined';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

const PROJECT = 'demo-risukeru';
const admin = vi.hoisted((): { db: unknown } => ({ db: null }));
vi.mock('@/lib/firebase/admin', () => ({ getAdminFirestore: () => admin.db }));

import {
  addVideoMemberResourceUrl,
  createVideoRequest,
} from '../../functions/src/videoRequests/videoRequests';

const TEAM = 'member-resource-test';
const ME = 'u_me';
const STAFF = 'u_staff';
const URL_X = 'https://drive.google.com/x';
const call = (data: unknown, uid = ME) => ({ data, auth: { uid } }) as never;

let db: Firestore;
const team = () => db.doc(`teams/${TEAM}`);
const request = async (id: string) =>
  defined((await team().collection('videoRequests').doc(id).get()).data());
const columnOf = async (taskId: string) =>
  (await team().collection('taskItems').doc(taskId).get()).get('columnId');

async function create() {
  return createVideoRequest.run(
    call({
      teamId: TEAM,
      title: '新作',
      editorDiscordIds: ['400000000000000001'],
      videoType: 'long',
      summary: 'カット編集',
      projectManagementUrl: 'https://example.com/pm',
      notes: null,
      titleIdea: '仮タイトル',
      startAt: '2026-12-10',
      firstDraftDueAt: '2026-12-15',
      finalPackageDueAt: '2026-12-20',
    })
  );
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
  await team().collection('members').doc(STAFF).set({ role: 'staff' });
  await team().collection('discord').doc('config').set({ guildId: '100000000000000001' });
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
  for (const [id, order] of Object.entries({ todo: 0, doing: 1, review: 2, done: 3 }))
    await team()
      .collection('taskStatuses')
      .doc(id)
      .set({ order, role: id === 'done' ? 'done' : null });
});

describe('メンバー共有資料', () => {
  it('AC-5: 作成した依頼は memberResourceUrls が空で、ownerResourceUrls は無い', async () => {
    const { videoRequestId } = await create();
    const data = await request(videoRequestId);
    expect(data.memberResourceUrls).toEqual([]);
    expect(data).not.toHaveProperty('ownerResourceUrls');
  });

  it('AC-2b: メンバーが追加すると memberResourceUrls に入り、状態とタスクの列は変わらない', async () => {
    const { videoRequestId, taskId } = await create();
    const before = await request(videoRequestId);
    const thumbnailTaskId = before.thumbnailTaskId as string;
    const columns = [await columnOf(taskId), await columnOf(thumbnailTaskId)];

    await addVideoMemberResourceUrl.run(call({ teamId: TEAM, videoRequestId, url: URL_X }));

    const after = await request(videoRequestId);
    expect(after.memberResourceUrls).toEqual([URL_X]);
    expect(after).not.toHaveProperty('ownerResourceUrls');
    expect(after.status).toBe(before.status);
    expect(after.thumbnailStatus).toBe(before.thumbnailStatus);
    expect([await columnOf(taskId), await columnOf(thumbnailTaskId)]).toEqual(columns);
  });

  it('AC-4: スタッフが呼ぶと権限エラーで、memberResourceUrls は変わらない', async () => {
    const { videoRequestId } = await create();
    await expect(
      addVideoMemberResourceUrl.run(call({ teamId: TEAM, videoRequestId, url: URL_X }, STAFF))
    ).rejects.toMatchObject({ code: 'permission-denied' });
    expect((await request(videoRequestId)).memberResourceUrls).toEqual([]);
  });
});
