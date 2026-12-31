// @vitest-environment node
import { defined } from '../../helpers/defined';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 動画依頼の Functions がタスク（taskItems）に書くことを実コードで確かめる（変更仕様 briefs-to-task-items の PR G）。
 * Firestore は functions/src/lib/admin の db をインメモリの代替に、Discord への送信は成功を返す代替に差し替える。
 */

// firebase-functions の logger は、読み込んだ時点の console.error を持ち続ける。import より前に差し替えて出力を受け取る
const consoleError = vi.hoisted(() => vi.spyOn(console, 'error').mockImplementation(() => {}));

vi.mock('../../../functions/src/lib/admin', async () => ({
  db: (await import('./fakeFirestore')).db,
}));
vi.mock('../../../functions/src/discord/rest', () => {
  let thread = 0;
  return {
    listGuildChannels: vi.fn(async () => [
      { id: '200000000000000001', type: 0 },
      { id: '200000000000000002', type: 0 },
    ]),
    createPublicThread: vi.fn(async () => `30000000000000000${++thread}`),
    sendMessage: vi.fn(async () => true),
    editChannelName: vi.fn(async () => true),
  };
});
vi.mock('../../../functions/src/discord/resolveMention', () => ({
  searchGuildMemberId: vi.fn(async () => null),
}));

import { db, docsIn, failures, resetFakeFirestore, store } from './fakeFirestore';
import {
  approveVideoRequest,
  createVideoRequest,
  requestVideoRevision,
  retryVideoRequestDiscord,
  reviewThumbnail,
  updateVideoRequest,
} from '../../../functions/src/videoRequests/videoRequests';
import { sendIntegratedVideoRequest } from '../../../functions/src/videoRequests/integratedDiscord';
import {
  cleanupDeletedVideoTaskItem,
  cleanupVideoRequestOnTaskItemDeleted,
} from '../../../functions/src/videoRequests/taskItemCleanup';

const TEAM = 'teamA';
const ME = 'me';
const GUILD = '100000000000000001';
const EDITOR = '400000000000000001';
const items = `teams/${TEAM}/taskItems`;
const events = `teams/${TEAM}/taskItemEvents`;
const requests = `teams/${TEAM}/videoRequests`;

// onCall の run は CallableRequest 全体を要求するが、関数が読むのは data と auth だけ
const call = (data: unknown) => ({ data, auth: { uid: ME } }) as never;
/** JST のその日の 00:00 */
const jst = (day: number) => new Date(`2026-12-${day}T00:00:00+09:00`);
const item = (id: string) => defined(store.get(`${items}/${id}`));
const request = (id: string) => defined(store.get(`${requests}/${id}`));
const eventsOf = (itemId: string) => docsIn(events).filter((e) => e.itemId === itemId);

const input = {
  teamId: TEAM,
  title: '新作',
  editorDiscordIds: [EDITOR],
  videoType: 'long' as const,
  summary: 'カット編集',
  projectManagementUrl: 'https://example.com/pm',
  notes: null,
  titleIdea: '仮タイトル',
  startAt: '2026-12-10',
  firstDraftDueAt: '2026-12-15',
  finalPackageDueAt: '2026-12-20',
};

/** 動画依頼を作り、依頼とタスクの ID を返す */
async function create(overrides: Partial<typeof input> = {}) {
  const { videoRequestId, taskId } = await createVideoRequest.run(call({ ...input, ...overrides }));
  return {
    videoRequestId,
    taskId,
    thumbnailTaskId: request(videoRequestId).thumbnailTaskId as string,
  };
}

/** Discord への送信の完了まで進める */
async function send(videoRequestId: string) {
  await sendIntegratedVideoRequest.run({
    data: { ref: db.doc(`${requests}/${videoRequestId}`) },
    params: { teamId: TEAM },
  } as never);
}

/** タスクに子を 1 件足す（利用者がガントから足した状態） */
function addChild(parentId: string, id: string) {
  store.set(`${items}/${id}`, {
    title: '子',
    columnId: 'todo',
    parentId,
    ancestorIds: [parentId],
  });
}

/** 利用者がガントからタスクを削除した後の、削除のトリガーの呼び出し */
function deleteItem(id: string) {
  const deleted = item(id);
  store.delete(`${items}/${id}`);
  return () => cleanupDeletedVideoTaskItem(TEAM, id, deleted);
}

beforeEach(() => {
  resetFakeFirestore();
  consoleError.mockClear();
  store.set(`teams/${TEAM}/members/${ME}`, { role: 'member' });
  store.set(`teams/${TEAM}/discord/config`, { guildId: GUILD });
  store.set(`teams/${TEAM}/settings/videoRequests`, {
    pendingColumnId: 'todo',
    progressColumnId: 'doing',
    reviewColumnId: 'review',
    createThumbnailTask: true,
    routing: {
      editorChannelId: '200000000000000001',
      thumbnailChannelId: '200000000000000002',
      thumbnailLongIds: ['400000000000000002'],
    },
  });
  // 完了の状態は 2 つ。読み出しの順（ID 順）では order が大きいほうが先に来る
  const statuses = { todo: 0, doing: 1, review: 2, done_a: 4, done_b: 3 };
  for (const [id, order] of Object.entries(statuses))
    store.set(`teams/${TEAM}/taskStatuses/${id}`, {
      order,
      role: id.startsWith('done') ? 'done' : null,
    });
});

describe('依頼のタイトルの上限', () => {
  const title91 = 'あ'.repeat(91);
  const title92 = 'あ'.repeat(92);
  const limitError = 'タイトルは91文字以内で入力してください';

  it('AC-2: 91 文字なら作成でき、動画のタスクは 97 文字、サムネのタスクは 100 文字', async () => {
    const { taskId, thumbnailTaskId } = await create({ title: title91 });
    expect((item(taskId).title as string).length).toBe(97);
    expect((item(thumbnailTaskId).title as string).length).toBe(100);
  });

  it('AC-3: 92 文字の作成は invalid-argument で失敗し、依頼もタスクも増えない', async () => {
    await expect(create({ title: title92 })).rejects.toMatchObject({
      code: 'invalid-argument',
      message: limitError,
    });
    expect(docsIn(requests)).toEqual([]);
    expect(docsIn(items)).toEqual([]);
  });

  it('AC-4: 92 文字への編集は失敗し、依頼・タスク・Discord への通知は変わらない', async () => {
    const { videoRequestId, taskId, thumbnailTaskId } = await create();
    await send(videoRequestId);
    const before = [request(videoRequestId), item(taskId), item(thumbnailTaskId)].map((d) =>
      structuredClone(d)
    );
    const discordEvents = structuredClone(docsIn(`${requests}/${videoRequestId}/discordEvents`));

    await expect(
      updateVideoRequest.run(call({ ...input, videoRequestId, title: title92 }))
    ).rejects.toMatchObject({ code: 'invalid-argument', message: limitError });
    expect([request(videoRequestId), item(taskId), item(thumbnailTaskId)]).toEqual(before);
    expect(docsIn(`${requests}/${videoRequestId}/discordEvents`)).toEqual(discordEvents);
  });

  it('AC-6: 既存の長いタイトルを 91 文字以内に直すと保存でき、タスクのタイトルが揃う', async () => {
    const { videoRequestId, taskId, thumbnailTaskId } = await create();
    // 上限より前に作られた長いタイトルの依頼
    store.set(`${requests}/${videoRequestId}`, {
      ...request(videoRequestId),
      title: 'い'.repeat(95),
    });

    await updateVideoRequest.run(call({ ...input, videoRequestId, title: title91 }));
    expect(request(videoRequestId)).toMatchObject({ title: title91 });
    expect(item(taskId)).toMatchObject({ title: `動画依頼: ${title91}` });
    expect(item(thumbnailTaskId)).toMatchObject({ title: `サムネイル制作: ${title91}` });
  });

  it('AC-7: 前後の空白は数えず、除いて保存する', async () => {
    const { videoRequestId } = await create({ title: `  ${title91}  ` });
    expect(request(videoRequestId)).toMatchObject({ title: title91 });
  });

  it('AC-8: 既存の長いタイトルの依頼でも、修正の依頼・承認・Discord への再送信はできる', async () => {
    const { videoRequestId, taskId } = await create();
    await send(videoRequestId);
    const longTitle = { title: 'い'.repeat(95) };
    store.set(`${requests}/${videoRequestId}`, {
      ...request(videoRequestId),
      ...longTitle,
      status: 'review_requested',
    });
    store.set(`${items}/${taskId}`, { ...item(taskId), columnId: 'review' });

    await requestVideoRevision.run(call({ teamId: TEAM, videoRequestId, message: '直して' }));
    expect(item(taskId)).toMatchObject({ columnId: 'doing' });

    store.set(`${requests}/${videoRequestId}`, {
      ...request(videoRequestId),
      status: 'review_requested',
    });
    await approveVideoRequest.run(call({ teamId: TEAM, videoRequestId }));
    expect(request(videoRequestId)).toMatchObject({ ...longTitle, status: 'completed' });

    const current = request(videoRequestId);
    store.set(`${requests}/${videoRequestId}`, {
      ...current,
      discord: { ...(current.discord as object), status: 'failed' },
    });
    await retryVideoRequestDiscord.run(call({ teamId: TEAM, videoRequestId }));
    expect(request(videoRequestId)).toMatchObject({ discord: { status: 'bot_queued' } });
  });
});

const padded = {
  projectManagementUrl: `  ${input.projectManagementUrl}\n`,
  titleIdea: `\u3000${input.titleIdea}  `,
};

describe('依頼の作成', () => {
  it('AC-62: 動画とサムネの単発タスクを taskItems に作り、旧 tasks には書かない', async () => {
    const { videoRequestId, taskId, thumbnailTaskId } = await create();

    const common = {
      columnId: 'todo',
      categoryId: null,
      assigneeId: null,
      startAt: jst(10),
      dueAt: jst(21),
      allDay: true,
      parentId: null,
      ancestorIds: [],
      order: 0,
      playbookId: null,
      linkedScheduleId: null,
      createdBy: ME,
      updatedBy: ME,
    };
    expect(item(taskId)).toMatchObject({
      ...common,
      title: '動画依頼: 新作',
      description: 'カット編集',
      videoRequestId,
      thumbnailRequestId: null,
    });
    expect(item(thumbnailTaskId)).toMatchObject({
      ...common,
      title: 'サムネイル制作: 新作',
      description: null,
      videoRequestId: null,
      thumbnailRequestId: videoRequestId,
    });
    expect(request(videoRequestId)).toMatchObject({ taskId, thumbnailTaskId });

    // 記録は各 1 件の item.created。タスクごとに別の opId
    const created = [taskId, thumbnailTaskId].map((id) => eventsOf(id));
    expect(created.map((e) => e.length)).toEqual([1, 1]);
    expect(created[0][0]).toMatchObject({
      rootId: taskId,
      type: 'item.created',
      before: null,
      after: { title: '動画依頼: 新作' },
      actorId: ME,
      source: 'web',
      seq: 0,
    });
    expect(created[0][0].opId).not.toBe(created[1][0].opId);
  });

  it('プロマネのリンクとタイトル案は、前後の空白を除いて保存する', async () => {
    const { videoRequestId } = await create(padded);
    expect(request(videoRequestId)).toMatchObject({
      projectManagementUrl: input.projectManagementUrl,
      titleIdea: input.titleIdea,
    });
  });

  it('AC-63: 編集開始日が無ければ、開始は完パケ納期の日になる', async () => {
    const { taskId } = await create({ startAt: null as never });
    expect(item(taskId)).toMatchObject({ startAt: jst(20), dueAt: jst(21), allDay: true });
  });
});

describe('Discord への送信の完了', () => {
  it('AC-64: 2 つのタスクが制作中になり、system の item.status_changed が各 1 件付く', async () => {
    const { videoRequestId, taskId, thumbnailTaskId } = await create();
    await send(videoRequestId);

    expect(request(videoRequestId)).toMatchObject({ status: 'in_progress' });
    for (const id of [taskId, thumbnailTaskId]) {
      expect(item(id)).toMatchObject({ columnId: 'doing', updatedBy: 'system' });
      expect(eventsOf(id).filter((e) => e.type === 'item.status_changed')).toEqual([
        expect.objectContaining({
          before: 'todo',
          after: { columnId: 'doing', descendantCount: 0 },
          actorId: null,
          source: 'system',
          seq: 0,
          opId: expect.any(String),
        }),
      ]);
    }
  });

  it('状態の変更は配下にも及び、記録は対象の 1 件だけ', async () => {
    const { videoRequestId, taskId } = await create();
    addChild(taskId, 'child');
    await send(videoRequestId);

    expect(item('child')).toMatchObject({ columnId: 'doing', updatedBy: 'system' });
    expect(eventsOf('child')).toEqual([]);
    expect(eventsOf(taskId).at(-1)).toMatchObject({
      after: { columnId: 'doing', descendantCount: 1 },
    });
  });
});

describe('依頼の編集', () => {
  it('空白付きで作った依頼は、同じ内容の保存で変更の通知を作らない', async () => {
    const { videoRequestId } = await create(padded);
    await send(videoRequestId);
    await updateVideoRequest.run(call({ ...input, ...padded, videoRequestId }));

    expect(docsIn(`${requests}/${videoRequestId}/discordEvents`)).toEqual([]);
  });

  it('AC-65: 2 つのタスクのタイトルと締切が変わり、項目ごとの記録が同じ opId で付く', async () => {
    const { videoRequestId, taskId, thumbnailTaskId } = await create();
    await updateVideoRequest.run(
      call({ ...input, videoRequestId, title: '新作2', finalPackageDueAt: '2026-12-25' })
    );

    expect(item(taskId)).toMatchObject({ title: '動画依頼: 新作2', dueAt: jst(26) });
    expect(item(thumbnailTaskId)).toMatchObject({ title: 'サムネイル制作: 新作2', dueAt: jst(26) });
    const changes = eventsOf(taskId).filter((e) => e.type !== 'item.created');
    expect(changes.sort((a, b) => Number(a.seq) - Number(b.seq))).toEqual([
      expect.objectContaining({
        type: 'item.title_changed',
        before: '動画依頼: 新作',
        after: '動画依頼: 新作2',
        actorId: ME,
        source: 'web',
        seq: 0,
      }),
      expect.objectContaining({
        type: 'item.dates_changed',
        before: { startAt: jst(10), dueAt: jst(21), allDay: true },
        after: { startAt: jst(10), dueAt: jst(26), allDay: true },
        seq: 1,
      }),
    ]);
    expect(changes[0].opId).toBe(changes[1].opId);
  });

  it('AC-66: 子を持つタスクは、タイトル・説明だけが変わり、日時は変わらない', async () => {
    const { videoRequestId, taskId, thumbnailTaskId } = await create();
    addChild(taskId, 'child');
    await updateVideoRequest.run(
      call({
        ...input,
        videoRequestId,
        title: '新作2',
        summary: 'テロップ追加',
        finalPackageDueAt: '2026-12-25',
      })
    );

    expect(request(videoRequestId)).toMatchObject({ title: '新作2', summary: 'テロップ追加' });
    expect(item(taskId)).toMatchObject({
      title: '動画依頼: 新作2',
      description: 'テロップ追加',
      startAt: jst(10),
      dueAt: jst(21),
    });
    expect(eventsOf(taskId).map((e) => e.type)).not.toContain('item.dates_changed');
    // 子の無いサムネのタスクは日時も変わる
    expect(item(thumbnailTaskId)).toMatchObject({ dueAt: jst(26) });
  });

  it('説明だけの変更は記録せず、値が変わらない編集はタスクに書かない', async () => {
    const { videoRequestId, taskId, thumbnailTaskId } = await create();
    const before = eventsOf(taskId).length;
    await updateVideoRequest.run(call({ ...input, videoRequestId, summary: 'テロップ追加' }));

    expect(item(taskId)).toMatchObject({ description: 'テロップ追加' });
    expect(eventsOf(taskId)).toHaveLength(before);
    expect(eventsOf(thumbnailTaskId)).toHaveLength(1);
  });
});

describe('修正の依頼・承認', () => {
  /** 納品確認待ちまで進める（納品は Next.js 側の受け口のため、依頼とタスクを直接その状態にする） */
  async function delivered() {
    const ids = await create();
    await send(ids.videoRequestId);
    store.set(`${requests}/${ids.videoRequestId}`, {
      ...request(ids.videoRequestId),
      status: 'review_requested',
      thumbnailStatus: 'review_requested',
    });
    for (const id of [ids.taskId, ids.thumbnailTaskId])
      store.set(`${items}/${id}`, { ...item(id), columnId: 'review' });
    return ids;
  }

  it('AC-69・AC-71: 修正で制作中、承認で order が最小の完了の状態になる', async () => {
    const { videoRequestId, taskId } = await delivered();
    await requestVideoRevision.run(call({ teamId: TEAM, videoRequestId, message: '直して' }));
    expect(item(taskId)).toMatchObject({ columnId: 'doing', updatedBy: ME });
    expect(eventsOf(taskId).at(-1)).toMatchObject({
      type: 'item.status_changed',
      before: 'review',
      actorId: ME,
      source: 'web',
    });

    store.set(`${requests}/${videoRequestId}`, {
      ...request(videoRequestId),
      status: 'review_requested',
    });
    await approveVideoRequest.run(call({ teamId: TEAM, videoRequestId }));
    expect(item(taskId)).toMatchObject({ columnId: 'done_b' });
    expect(request(videoRequestId)).toMatchObject({ status: 'completed' });
  });

  it('AC-70: サムネを修正に戻すと制作中、承認すると完了になる', async () => {
    const { videoRequestId, thumbnailTaskId } = await delivered();
    await reviewThumbnail.run(
      call({ teamId: TEAM, videoRequestId, action: 'revise', message: '直して' })
    );
    expect(item(thumbnailTaskId)).toMatchObject({ columnId: 'doing' });

    await reviewThumbnail.run(call({ teamId: TEAM, videoRequestId, action: 'approve' }));
    expect(item(thumbnailTaskId)).toMatchObject({ columnId: 'done_b' });
    expect(request(videoRequestId)).toMatchObject({ thumbnailStatus: 'completed' });
  });

  it('AC-74: タスクが無ければ、修正の依頼・承認は失敗し、依頼は変わらない', async () => {
    const { videoRequestId, taskId } = await delivered();
    store.delete(`${items}/${taskId}`);
    const before = structuredClone(request(videoRequestId));

    await expect(
      requestVideoRevision.run(call({ teamId: TEAM, videoRequestId, message: '直して' }))
    ).rejects.toThrow('対応するタスクが見つかりません');
    await expect(approveVideoRequest.run(call({ teamId: TEAM, videoRequestId }))).rejects.toThrow(
      '対応するタスクが見つかりません'
    );
    expect(request(videoRequestId)).toEqual(before);
    expect(docsIn(`${requests}/${videoRequestId}/discordEvents`)).toEqual([]);
  });
});

describe('タスクの削除のトリガー', () => {
  it('AC-72: 動画のタスクの削除で、依頼・サムネのタスク・その子を削除し、item.removed を 1 件記録する', async () => {
    const { videoRequestId, taskId, thumbnailTaskId } = await create();
    addChild(thumbnailTaskId, 'thumb-child');
    const deleted = item(taskId);
    store.delete(`${items}/${taskId}`);
    await cleanupVideoRequestOnTaskItemDeleted.run({
      data: { data: () => deleted },
      params: { teamId: TEAM, itemId: taskId },
    } as never);

    expect(store.has(`${requests}/${videoRequestId}`)).toBe(false);
    expect(docsIn(items)).toEqual([]);
    expect(docsIn(events).filter((e) => e.type === 'item.removed')).toEqual([
      expect.objectContaining({
        itemId: thumbnailTaskId,
        rootId: thumbnailTaskId,
        before: { title: 'サムネイル制作: 新作' },
        after: { descendantCount: 1 },
        actorId: null,
        source: 'system',
        seq: 0,
        opId: expect.any(String),
      }),
    ]);
  });

  it('AC-73: サムネのタスクの削除で、依頼のサムネの項目だけを空にする', async () => {
    const { videoRequestId, taskId, thumbnailTaskId } = await create();
    await deleteItem(thumbnailTaskId)();

    expect(request(videoRequestId)).toMatchObject({
      taskId,
      thumbnailTaskId: null,
      thumbnailStatus: null,
    });
    expect(store.has(`${items}/${taskId}`)).toBe(true);
  });

  it('動画依頼のタスクでなければ、何も読まずに終わる', async () => {
    const runTransaction = vi.spyOn(db, 'runTransaction');
    await cleanupDeletedVideoTaskItem(TEAM, 'plain', { title: '単発' });
    expect(runTransaction).not.toHaveBeenCalled();
    runTransaction.mockRestore();
  });

  it('依頼が別のタスクを指しているときは、何も書かない', async () => {
    const { videoRequestId, taskId } = await create();
    const before = new Map(store);
    await cleanupDeletedVideoTaskItem(TEAM, 'other', { videoRequestId });
    await cleanupDeletedVideoTaskItem(TEAM, 'other', { thumbnailRequestId: videoRequestId });
    expect(new Map(store)).toEqual(before);
    expect(store.has(`${items}/${taskId}`)).toBe(true);
  });

  it('AC-122: 失敗したらエラーを投げて何も消さず、再実行で片付け、その次は何も書かない', async () => {
    const { videoRequestId, taskId, thumbnailTaskId } = await create();
    await send(videoRequestId);
    addChild(thumbnailTaskId, 'thumb-child');
    store.set(`${requests}/${videoRequestId}`, {
      ...request(videoRequestId),
      status: 'review_requested',
    });
    const trigger = deleteItem(taskId);

    // 1 回目: 書き込みが失敗する
    failures.commits = 1;
    await expect(trigger()).rejects.toThrow('commit failed');
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(JSON.parse(consoleError.mock.calls[0][0] as string)).toMatchObject({
      severity: 'ERROR',
      teamId: TEAM,
      requestId: videoRequestId,
    });
    expect(request(videoRequestId)).toMatchObject({ taskId });
    expect(store.has(`${items}/${thumbnailTaskId}`)).toBe(true);
    expect(store.has(`${items}/thumb-child`)).toBe(true);
    await expect(approveVideoRequest.run(call({ teamId: TEAM, videoRequestId }))).rejects.toThrow(
      '対応するタスクが見つかりません'
    );
    expect(request(videoRequestId)).toMatchObject({ status: 'review_requested' });

    // 2 回目: 片付く
    await trigger();
    expect(store.has(`${requests}/${videoRequestId}`)).toBe(false);
    expect(docsIn(items)).toEqual([]);

    // 3 回目: 何も書かない
    const after = new Map(store);
    await trigger();
    expect(new Map(store)).toEqual(after);
    expect(docsIn(events).filter((e) => e.type === 'item.removed')).toHaveLength(1);
  });
});
