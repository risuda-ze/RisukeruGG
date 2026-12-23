// 操作層ポートの Admin SDK 実装を Firestore Emulator で確かめる（変更仕様 briefs-to-task-items の PR B）。
// 実行方法は vitest.emulator.config.ts を参照。
import { defined } from '../helpers/defined';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { AdminTaskItemsPort } from '@/lib/repositories/taskItemsAdmin';
import { resolveDiscordActor } from '@/lib/discord/resolveActor';
import { toTaskItemEvent } from '@/lib/taskItems/convert';
import {
  changeTaskItemStatus,
  createTaskItem,
  updateTaskItemDates,
  type TaskItemContext,
} from '@/lib/taskItems/operations';
import { createTaskItemInputSchema } from '@/lib/validations/taskItems';
import type { TaskStatus } from '@/types/entities';

const PROJECT = 'demo-risukeru';
const TEAM = 'admin-port-test';
const ctx: TaskItemContext = { teamId: TEAM, actorId: 'u_me', role: 'member', source: 'web' };
const system: TaskItemContext = { ...ctx, actorId: null, role: 'system', source: 'discord' };
const statuses: TaskStatus[] = ['col_todo', 'col_done'].map((id, order) => ({
  id,
  name: id,
  order,
  color: '#000',
  role: null,
  icon: null,
  createdAt: new Date(0),
}));
const d = (day: number) => new Date(2026, 11, day);

let db: Firestore;
let port: AdminTaskItemsPort;

const create = async (input: Parameters<typeof createTaskItemInputSchema.parse>[0]) =>
  defined((await createTaskItem(port, ctx, createTaskItemInputSchema.parse(input), statuses)).id);
const item = async (id: string) => defined(await port.getItem(TEAM, id));
const events = async () =>
  (await db.collection(`teams/${TEAM}/taskItemEvents`).get()).docs.map((e) =>
    toTaskItemEvent(e.id, e.data())
  );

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
});

describe('AdminTaskItemsPort（トランザクションなし）', () => {
  it('作成・日時の変更・配下に及ぶ状態の変更を、クライアント実装と同じ意味で書く', async () => {
    const parent = await create({
      title: '親',
      dates: { startAt: d(1), dueAt: d(10), allDay: true },
    });
    const child = await create({ title: '子', parentId: parent });
    expect(await item(child)).toMatchObject({
      parentId: parent,
      ancestorIds: [parent],
      order: 1000,
      columnId: 'col_todo',
      createdBy: 'u_me',
      updatedBy: 'u_me',
      discord: null,
    });
    expect((await item(child)).createdAt.getTime()).toBeGreaterThan(0);

    // 子の日時で親が広がる。記録は子が seq 0、親が seq 1 で、opId が同じ（AC-11）
    await updateTaskItemDates(port, ctx, child, { startAt: d(5), dueAt: d(15), allDay: true });
    expect((await item(parent)).dueAt).toEqual(d(16));
    const dates = (await events()).filter((e) => e.type === 'item.dates_changed');
    expect(dates.map((e) => [e.itemId, e.seq]).sort()).toEqual(
      [
        [child, 0],
        [parent, 1],
      ].sort()
    );
    expect(dates[0].opId).toBe(dates[1].opId);

    await changeTaskItemStatus(port, system, parent, 'col_done');
    expect(await item(parent)).toMatchObject({ columnId: 'col_done', updatedBy: 'discord-bot' });
    expect((await item(child)).columnId).toBe('col_done');
    expect(await port.countDescendants(TEAM, parent)).toBe(1);
  });

  it('opId == のクエリは、追加の索引なしで 1 操作分の記録を返す', async () => {
    const parent = await create({
      title: '親',
      dates: { startAt: d(1), dueAt: d(10), allDay: true },
    });
    const child = await create({ title: '子', parentId: parent });
    await updateTaskItemDates(port, ctx, child, { startAt: d(5), dueAt: d(15), allDay: true });
    const first = defined(
      (await events()).find((e) => e.type === 'item.dates_changed' && e.seq === 0)
    );
    const sameOp = await db
      .collection(`teams/${TEAM}/taskItemEvents`)
      .where('opId', '==', first.opId)
      .get();
    expect(sameOp.docs.map((e) => e.get('itemId')).sort()).toEqual([child, parent].sort());
  });
});

describe('AdminTaskItemsPort（Firestore のトランザクションに載せる）', () => {
  it('AC-18: 操作の後でトランザクションを失敗させると、タスクも記録も変わらない', async () => {
    const parent = await create({ title: '親' });
    const child = await create({ title: '子', parentId: parent });
    const before = (await events()).length;

    await expect(
      db.runTransaction(async (tx) => {
        await changeTaskItemStatus(new AdminTaskItemsPort(db, tx), system, parent, 'col_done');
        throw new Error('後続の失敗');
      })
    ).rejects.toThrow('後続の失敗');

    expect((await item(parent)).columnId).toBe('col_todo');
    expect((await item(child)).columnId).toBe('col_todo');
    expect(await events()).toHaveLength(before);
  });

  it('呼び出し側の読み込み → 操作層（クエリを含む読み込みと書き込み）→ 呼び出し側の書き込み、の順で成り立つ', async () => {
    const parent = await create({
      title: '親',
      dates: { startAt: d(1), dueAt: d(10), allDay: true },
    });
    const child = await create({ title: '子', parentId: parent });
    const receipt = db.doc(`teams/${TEAM}/receipts/r1`);

    await db.runTransaction(async (tx) => {
      expect((await tx.get(receipt)).exists).toBe(false);
      // listDescendants（クエリ）と getItem を読んでから、タスクと記録を書く
      await changeTaskItemStatus(new AdminTaskItemsPort(db, tx), system, parent, 'col_done');
      tx.set(receipt, { done: true });
    });
    expect((await item(parent)).columnId).toBe('col_done');
    expect((await item(child)).columnId).toBe('col_done');
    expect((await receipt.get()).exists).toBe(true);

    // 集計クエリ（countDescendants）と祖先の読み込みも、トランザクションの中で読める
    await db.runTransaction(async (tx) => {
      const txPort = new AdminTaskItemsPort(db, tx);
      await createTaskItem(
        txPort,
        ctx,
        createTaskItemInputSchema.parse({
          title: '孫',
          parentId: child,
          dates: { startAt: d(20), dueAt: d(20), allDay: true },
        }),
        statuses
      );
    });
    expect((await item(parent)).dueAt).toEqual(d(21));
    expect(await port.countDescendants(TEAM, parent)).toBe(2);
  });

  it('同じトランザクションで、書き込みの後に操作層を呼ぶと失敗し、何も保存されない', async () => {
    const a = await create({ title: 'a' });
    const receipt = db.doc(`teams/${TEAM}/receipts/r2`);
    await expect(
      db.runTransaction(async (tx) => {
        tx.set(receipt, { done: true });
        await changeTaskItemStatus(new AdminTaskItemsPort(db, tx), system, a, 'col_done');
      })
    ).rejects.toThrow(/all reads to be executed before all writes/);
    expect((await item(a)).columnId).toBe('col_todo');
    expect((await receipt.get()).exists).toBe(false);
  });
});

describe('resolveDiscordActor（索引なしのクエリ）', () => {
  it('discordUserId ==・discordUsername == が、追加の索引なしで動く（AC-20）', async () => {
    const members = db.collection(`teams/${TEAM}/members`);
    await members
      .doc('u_id')
      .set({ role: 'member', discordUserId: '111', discordUsername: 'hanako' });
    await members
      .doc('u_name')
      .set({ role: 'staff', discordUserId: null, discordUsername: 'taro_01' });
    await members
      .doc('u_dup')
      .set({ role: 'staff', discordUserId: null, discordUsername: 'taro_01x' });
    expect(await resolveDiscordActor(db, TEAM, '111', 'x')).toEqual({
      ok: true,
      uid: 'u_id',
      role: 'member',
    });
    expect(await resolveDiscordActor(db, TEAM, '999', 'Taro_01')).toEqual({
      ok: true,
      uid: 'u_name',
      role: 'staff',
    });
    expect(await resolveDiscordActor(db, TEAM, '999', 'nobody')).toEqual({
      ok: false,
      reason: 'unregistered',
    });
  });
});
