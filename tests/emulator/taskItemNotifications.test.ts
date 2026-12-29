// タスクの作成・変更の通知（変更仕様 briefs-to-task-items の PR F）を、操作層が Firestore Emulator に書いた記録を 1 件ずつ処理に渡し（トリガーと同じ入力）、
// 送る Embed を見て確かめる。差し替えるのは Discord への送信だけ。実行方法は vitest.emulator.config.ts を参照。
import { defined } from '../helpers/defined';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { AdminTaskItemsPort } from '@/lib/repositories/taskItemsAdmin';
import {
  applyTaskItemUpdate,
  changeTaskItemStatus,
  createTaskItem,
  deleteTaskItem,
  generateTaskItemsFromPlaybook,
  moveTaskItem,
  updateTaskItem,
  updateTaskItemDates,
  type TaskItemContext,
} from '@/lib/taskItems/operations';
import {
  createTaskItemInputSchema,
  generateTaskItemsInputSchema,
} from '@/lib/validations/taskItems';
import type { TaskStatus } from '@/types/entities';
import type { Playbook } from '@/types/playbooks';

// 終日の日時は実行環境の時刻帯の 00:00 で保存される。通知は JST で表示するため、JST で実行する
const send = vi.hoisted(() => {
  process.env.TZ = 'Asia/Tokyo';
  return vi.fn(async (_channelId: string, _payload: { embeds?: unknown[] }) => {});
});
vi.mock('../../functions/src/discord/rest', () => ({ sendMessage: send }));

import { notifyTaskItemOperation } from '../../functions/src/notifications/taskItemNotifications';

const PROJECT = 'demo-risukeru';
const TEAM = 'notice-test';
const T = `teams/${TEAM}`;
const ctx: TaskItemContext = { teamId: TEAM, actorId: 'u1', role: 'member', source: 'web' };
const statuses: TaskStatus[] = [
  ['todo', '未着手'],
  ['done', '完了'],
].map(([id, name], order) => ({
  id: id,
  name: name,
  order,
  color: '#000',
  role: null,
  icon: null,
  createdAt: new Date(0),
}));
const d = (day: number) => new Date(2026, 11, day);

let db: Firestore;
let port: AdminTaskItemsPort;

const create = async (
  input: Parameters<typeof createTaskItemInputSchema.parse>[0],
  context = ctx
) =>
  defined(
    (await createTaskItem(port, context, createTaskItemInputSchema.parse(input), statuses)).id
  );

/** まだ渡していない記録を、トリガーと同じく 1 件ずつ通知の処理に渡し、送った Embed を返す */
const delivered = new Set<string>();
async function notices(): Promise<string[][]> {
  send.mockClear();
  const snap = await db.collection(`${T}/taskItemEvents`).get();
  for (const doc of snap.docs.filter((e) => !delivered.has(e.id))) {
    delivered.add(doc.id);
    await notifyTaskItemOperation(TEAM, doc.id, doc.data());
  }
  return send.mock.calls.map(([, payload]) => {
    const e = payload.embeds?.[0] as { title: string; fields: { name: string; value: string }[] };
    return [e.title, ...e.fields.map((f) => `${f.name}: ${f.value}`)];
  });
}

beforeAll(() => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host)
    throw new Error('FIRESTORE_EMULATOR_HOST が無い。firebase emulators:exec から実行する');
  db = getFirestore(getApps()[0] ?? initializeApp({ projectId: PROJECT }));
  port = new AdminTaskItemsPort(db);
});

beforeEach(async () => {
  const res = await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  expect(res.ok).toBe(true);
  delivered.clear();
  await db.doc(`${T}/discord/config`).set({ channelId: 'ch1' });
  for (const s of statuses) await db.doc(`${T}/taskStatuses/${s.id}`).set({ name: s.name });
  await db.doc(`${T}/members/u1`).set({ displayName: '田中' });
  await db.doc(`${T}/members/u2`).set({ displayName: '佐藤' });
});

describe('タスクの作成・変更の通知（操作層が書いた記録）', () => {
  it('AC-53: 単発タスクの作成', async () => {
    await create({ title: '備品購入', assigneeId: 'u1' });
    expect(await notices()).toEqual([
      ['📝 タスクが追加されました', 'タイトル: 備品購入', 'ステータス: 未着手', '担当: 田中'],
    ]);
  });

  it('Discord からの作成は送らない', async () => {
    await create({ title: '備品購入' }, { ...ctx, source: 'discord' });
    expect(await notices()).toEqual([]);
  });

  it('同じ記録が 2 回届いても 1 通だけ送り、処理済みの記録を 1 件残す（IN-003-5）', async () => {
    await create({ title: '備品購入' });
    const [record] = (await db.collection(`${T}/taskItemEvents`).get()).docs;
    send.mockClear();
    await Promise.all([
      notifyTaskItemOperation(TEAM, record.id, record.data()),
      notifyTaskItemOperation(TEAM, record.id, record.data()),
    ]);
    await notifyTaskItemOperation(TEAM, record.id, record.data());
    expect(send).toHaveBeenCalledTimes(1);
    const claimed = await db.collection(`${T}/discordNotifiedEvents`).get();
    expect(claimed.docs.map((d) => d.id)).toEqual([record.id]);
  });

  it('AC-54: 進め方（工程 5 件）からの生成は 1 通だけ', async () => {
    const playbook: Playbook = {
      id: 'pb_1',
      name: '動画',
      version: 1,
      origin: 'manual',
      steps: [5, 4, 3, 2, 1].map((leadDays) => ({
        key: `s${leadDays}`,
        title: `工程${leadDays}`,
        defaultAssigneeId: null,
        leadDays,
      })),
      createdAt: new Date(0),
      updatedAt: new Date(0),
      createdBy: null,
      updatedBy: null,
    };
    await generateTaskItemsFromPlaybook(
      port,
      ctx,
      generateTaskItemsInputSchema.parse({ title: '動画A', dueDate: d(20), playbookId: 'pb_1' }),
      playbook,
      statuses,
      [],
      []
    );
    expect(await notices()).toEqual([
      ['📝 タスクが追加されました', 'タイトル: 動画A', 'ステータス: 未着手', '子タスク: 5 件'],
    ]);
  });

  it('AC-55・AC-56: 配下に及ぶ状態の変更と、親が広がる子の締切の変更は、それぞれ 1 通', async () => {
    const parent = await create({
      title: '動画A',
      dates: { startAt: d(1), dueAt: d(10), allDay: true },
    });
    const children = [];
    for (const title of ['台本', '撮影', '編集']) {
      children.push(
        await create({
          title,
          parentId: parent,
          dates: { startAt: d(1), dueAt: d(10), allDay: true },
        })
      );
    }
    // 作成 4 回で 4 通（記録を読む順は決まらないので並べ替える）
    expect((await notices()).map((n) => n.at(-1)).sort()).toEqual([
      'ステータス: 未着手',
      '親タスク: 動画A',
      '親タスク: 動画A',
      '親タスク: 動画A',
    ]);

    await updateTaskItemDates(port, ctx, children[0], {
      startAt: d(1),
      dueAt: d(15),
      allDay: true,
    });
    expect((await db.doc(`${T}/taskItems/${parent}`).get()).get('dueAt').toDate()).toEqual(d(16));
    expect(await notices()).toEqual([
      ['✏️ タスクが更新されました', 'タスク: 台本', '締切: 2026/12/10 → 2026/12/15'],
    ]);

    await changeTaskItemStatus(port, ctx, parent, 'done');
    expect(await notices()).toEqual([
      [
        '✏️ タスクが更新されました',
        'タスク: 動画A',
        'ステータス: 未着手 → 完了（配下 3 件も同じ状態）',
      ],
    ]);
  });

  it('AC-1: 対象の状態が変わらず配下だけが変わる状態の変更は、配下の件数だけを出して送る', async () => {
    const parent = await create({ title: '動画A', columnId: 'done' });
    const children = [
      await create({ title: '台本', parentId: parent }),
      await create({ title: '撮影', parentId: parent }),
      await create({ title: '編集', parentId: parent }),
    ];
    await changeTaskItemStatus(port, ctx, children[0], 'done');
    await notices();

    await changeTaskItemStatus(port, ctx, parent, 'done');
    for (const c of children)
      expect((await db.doc(`${T}/taskItems/${c}`).get()).get('columnId')).toBe('done');
    expect(await notices()).toEqual([
      ['✏️ タスクが更新されました', 'タスク: 動画A', 'ステータス: 配下 3 件を 完了 にそろえた'],
    ]);
  });

  it('AC-2: タイトルの変更と配下だけの状態の変更を 1 回の操作ですると、1 通に両方の行を出す', async () => {
    const parent = await create({ title: '動画A', columnId: 'done' });
    const child = await create({ title: '台本', parentId: parent });
    expect((await db.doc(`${T}/taskItems/${child}`).get()).get('columnId')).toBe('todo');
    await notices();

    await applyTaskItemUpdate(port, ctx, parent, { title: '動画B', columnId: 'done' });
    expect((await db.doc(`${T}/taskItems/${child}`).get()).get('columnId')).toBe('done');
    expect(await notices()).toEqual([
      [
        '✏️ タスクが更新されました',
        'タスク: 動画B',
        'タイトル: 動画A → 動画B',
        'ステータス: 配下 1 件を 完了 にそろえた',
      ],
    ]);
  });

  it('AC-57: AI からタイトル・担当者・状態を同時に変えると 1 通', async () => {
    const id = await create({ title: '備品購入', assigneeId: 'u1' });
    await notices();
    await applyTaskItemUpdate(port, { ...ctx, source: 'ai' }, id, {
      title: '備品を買う',
      assigneeId: 'u2',
      columnId: 'done',
    });
    expect(await notices()).toEqual([
      [
        '✏️ タスクが更新されました',
        'タスク: 備品を買う',
        'タイトル: 備品購入 → 備品を買う',
        '担当: 田中 → 佐藤',
        'ステータス: 未着手 → 完了',
      ],
    ]);
  });

  it('AC-58: カテゴリ・説明・開始だけの変更、親の付け替え、削除は送らない', async () => {
    const parent = await create({ title: '親' });
    const id = await create({
      title: '備品購入',
      dates: { startAt: d(5), dueAt: d(10), allDay: true },
    });
    await notices();
    await updateTaskItem(port, ctx, id, { categoryId: 'cat1' });
    await updateTaskItem(port, ctx, id, { description: '説明' });
    await updateTaskItemDates(port, ctx, id, { startAt: d(3), dueAt: d(10), allDay: true });
    await moveTaskItem(port, ctx, id, parent);
    await deleteTaskItem(port, ctx, id);
    expect(await notices()).toEqual([]);
  });
});
