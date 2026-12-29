// `/risukerugg` の「登録する」の提案の取り出しと書き戻し（IN-020-4）を Firestore Emulator で確かめる。
// 差し替えるのは Discord への返信だけ。実行方法は vitest.emulator.config.ts を参照。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { handleButtonClick } from '@/app/api/discord/interactions/handlers/handleButtonClick';
import {
  restorePendingProposals,
  takePendingProposals,
  upsertSession,
  deleteSession,
  clearPendingProposals,
} from '@/app/api/discord/interactions/sessionManager';

const PROJECT = 'demo-risukeru';
// Emulator を他の作業と共有するため、固有の ID を使い、自分のデータだけを消す
const ID = `confirm-test-${Date.now()}`;
const SCHEDULE = {
  type: 'schedule',
  title: '配信',
  startAt: '2026-12-20T20:00:00+09:00',
  endAt: '2026-12-20T22:00:00+09:00',
};
const MISSING = { type: 'task_update', taskId: 'missing', changes: { title: '新' } };
const BEFORE = Timestamp.fromDate(new Date('2026-12-01T00:00:00+09:00'));

let db: Firestore;
const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));
const replies = () =>
  fetchMock.mock.calls.map(
    ([, init]) => (JSON.parse(init.body as string) as { content: string }).content
  );
const session = () => db.doc(`discord_sessions/${ID}`);
const data = async () => (await session().get()).data();
const schedules = async () => (await db.collection(`teams/${ID}/schedules`).get()).size;
const seed = (proposals: Array<Record<string, unknown>>) =>
  session().set({
    guildId: ID,
    teamId: ID,
    messages: [],
    pendingProposals: proposals,
    initiatorDiscordUserId: '42',
    updatedAt: BEFORE,
  });
const confirm = (discordUserId = '42') =>
  handleButtonClick({
    action: 'confirm',
    guildId: ID,
    discordUserId,
    discordUsername: 'Taro_01',
    appId: 'app',
    token: 'tok',
  });

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw new Error('FIRESTORE_EMULATOR_HOST が無い。firebase emulators:exec から実行する');
  // getAdminFirestore は初期化済みの app を使う
  db = getFirestore(getApps()[0] ?? initializeApp({ projectId: PROJECT }));
  await db.doc(`teams/${ID}/members/u_member`).set({
    displayName: 'メンバー',
    role: 'member',
    // 保存形式は小文字（TE-012-1）。押した人の名前（大文字あり）と違っても照合できる
    discordUsername: 'taro_01',
  });
});
beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await session().delete();
  await db.recursiveDelete(db.collection(`teams/${ID}/schedules`));
});
afterAll(() => db.recursiveDelete(db.doc(`teams/${ID}`)));

describe('「登録する」の提案の取り出し', () => {
  it('AC-1: 同時に 2 回押しても、スケジュールは 1 件で、完了メッセージは 1 通', async () => {
    await seed([SCHEDULE]);
    await Promise.all([confirm(), confirm()]);
    expect(await schedules()).toBe(1);
    expect(replies().filter((r) => r.startsWith('✅'))).toHaveLength(1);
  });

  it('AC-3: 発行者でない利用者が押しても、セッションは変わらない', async () => {
    await seed([SCHEDULE]);
    const before = await data();
    await confirm('99');
    expect(replies()).toEqual(['❌ この操作はプロポーザルを発行した本人のみが実行できます。']);
    expect(await data()).toEqual(before);
    expect(await schedules()).toBe(0);
  });

  it('AC-5: 途中で失敗すると、残りの提案だけを戻し、updatedAt を更新する', async () => {
    await seed([SCHEDULE, MISSING]);
    await confirm();
    const after = await data();
    expect(after?.pendingProposals).toEqual([MISSING]);
    expect((after?.updatedAt as Timestamp).toMillis()).toBeGreaterThan(BEFORE.toMillis());
    expect(await schedules()).toBe(1);
  });
});

describe('restorePendingProposals（AC-9）', () => {
  const restore = () => restorePendingProposals(ID, [SCHEDULE], '42');
  const take = async () => {
    await seed([SCHEDULE]);
    await takePendingProposals(ID, '42');
  };

  it('取り出したままなら戻す', async () => {
    await take();
    expect(await restore()).toBe(true);
    expect((await data())?.pendingProposals).toEqual([SCHEDULE]);
  });

  it('削除されたセッションは作り直さない', async () => {
    await take();
    await deleteSession(ID);
    expect(await restore()).toBe(false);
    expect((await session().get()).exists).toBe(false);
  });

  it('別の提案で置き換わったセッションは変えない', async () => {
    await take();
    await upsertSession(ID, { pendingProposals: [MISSING] });
    const before = await data();
    expect(await restore()).toBe(false);
    expect(await data()).toEqual(before);
  });

  it('削除後にできた発行者の無いセッションは変えない', async () => {
    await take();
    await deleteSession(ID);
    await clearPendingProposals(ID);
    const before = await data();
    expect(await restore()).toBe(false);
    expect(await data()).toEqual(before);
  });
});
