// Discord の接続解除の後に届いた保存（IN-011-1）を Firestore Emulator で確かめる。
// 差し替えるのは認証と Discord との通信だけ。実行方法は vitest.emulator.config.ts を参照。
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

const discord = vi.hoisted(() => ({
  fetchChannels: vi.fn(),
  register: vi.fn(),
  leaveGuild: vi.fn(),
}));

vi.mock('@/lib/firebase/verifyBearerToken', () => ({
  verifyBearerToken: async () => ({ uid: 'u_member' }),
}));
vi.mock('@/lib/discord/sendBotMessage', () => ({ fetchGuildTextChannels: discord.fetchChannels }));
vi.mock('@/lib/discord/registerGuildCommands', () => ({ registerGuildCommands: discord.register }));
vi.mock('@/lib/discord/guildTeardown', () => ({
  deleteGuildCommands: vi.fn(),
  leaveGuild: discord.leaveGuild,
}));

import { updateDiscordSettings } from '../../functions/src/teams/updateDiscordSettings';
import { POST as updateChannel } from '@/app/api/discord/update-channel/route';
import { POST as updateBrief } from '@/app/api/discord/update-brief-settings/route';
import { POST as saveGuildConfig } from '@/app/api/discord/save-guild-config/route';
import { POST as disconnectGuild } from '@/app/api/discord/disconnect-guild/route';

const PROJECT = 'demo-risukeru';
// Emulator を他の作業と共有するため、固有の ID を使い、自分のデータだけを消す
const TEAM = `save-after-disconnect-${Date.now()}`;
const CONFIG = `teams/${TEAM}/discord/config`;
const MESSAGE = 'Discord Bot が接続されていません';
const TOGGLES = {
  notifyOnTaskCreate: false,
  notifyOnTaskUpdate: false,
  notifyOnCollabCreate: false,
  notifyOnCollabResponse: false,
  notifyBefore1h: false,
  notifyBefore15min: false,
};
const CONNECTED = {
  guildId: 'g1',
  channelId: 'c1',
  channelName: 'お知らせ',
  briefThreadsEnabled: false,
  digestEnabled: false,
  digestTime: '08:00',
  taskReminderDays: [1],
};
const CHANNELS = [
  { id: 'c1', name: 'お知らせ' },
  { id: 'c2', name: '雑談' },
  { id: 'c3', name: '朝会' },
];
const BRIEF = {
  briefThreadsEnabled: true,
  briefChannelId: 'c2',
  digestEnabled: true,
  digestChannelId: 'c3',
  digestTime: '21:00',
  taskReminderDays: [0, 3],
};

let db: Firestore;
const doc = () => db.doc(CONFIG);
const config = async () => (await doc().get()).data();
const request = (body: object) =>
  new NextRequest('http://localhost/api/discord', {
    method: 'POST',
    body: JSON.stringify({ teamId: TEAM, ...body }),
  });
const saveToggles = () =>
  updateDiscordSettings.run({
    data: { teamId: TEAM, ...TOGGLES },
    auth: { uid: 'u_member' },
  } as never);
const saveChannel = () => updateChannel(request({ channelId: 'c2' }));
const saveBrief = (body: object = {}) => updateBrief(request({ ...BRIEF, ...body }));
const result = async (res: Response) => [res.status, await res.json()];
const NOT_CONNECTED = [400, { error: MESSAGE }];
/** チャンネル一覧の問い合わせの間に、接続の解除が終わる */
const deleteWhileFetching = () =>
  discord.fetchChannels.mockImplementation(async () => {
    await doc().delete();
    return CHANNELS;
  });

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw new Error('FIRESTORE_EMULATOR_HOST が無い。firebase emulators:exec から実行する');
  // getAdminFirestore は初期化済みの app を使う
  db = getFirestore(getApps()[0] ?? initializeApp({ projectId: PROJECT }));
  await db.doc(`teams/${TEAM}/members/u_member`).set({ role: 'member' });
});
beforeEach(async () => {
  await doc().delete();
  discord.fetchChannels.mockReset().mockResolvedValue(CHANNELS);
  discord.register.mockReset();
  discord.leaveGuild.mockReset();
});
afterAll(async () => {
  await db.recursiveDelete(db.doc(`teams/${TEAM}`));
});

it('AC-1: 設定が無いと、トグルの保存は failed-precondition で失敗し、何も作らない', async () => {
  await expect(saveToggles()).rejects.toMatchObject({
    code: 'failed-precondition',
    message: MESSAGE,
  });
  expect((await doc().get()).exists).toBe(false);
});

it.each([
  ['設定が無い', undefined],
  ['guildId の無い設定がある', { notifyOnTaskCreate: false }],
])('AC-2: %sチームの 2 つの保存は 400 で、設定を変えない', async (_, before) => {
  if (before) await doc().set(before);
  expect(await result(await saveChannel())).toEqual(NOT_CONNECTED);
  expect(await result(await saveBrief())).toEqual(NOT_CONNECTED);
  expect(await config()).toEqual(before);
});

it('AC-3: 通知チャンネルの変更は、問い合わせの間に解除されると 400 で、コマンドを登録しない', async () => {
  await doc().set(CONNECTED);
  deleteWhileFetching();
  expect(await result(await saveChannel())).toEqual(NOT_CONNECTED);
  expect((await doc().get()).exists).toBe(false);
  expect(discord.register).not.toHaveBeenCalled();
});

it('AC-4: スレッドとダイジェストの保存は、問い合わせの間に解除されると 400', async () => {
  await doc().set(CONNECTED);
  deleteWhileFetching();
  expect(await result(await saveBrief())).toEqual(NOT_CONNECTED);
  expect((await doc().get()).exists).toBe(false);
});

it('AC-5: 解除が Discord と通信している間の保存は成功し、解除の後に設定は無い', async () => {
  await doc().set(CONNECTED);
  discord.leaveGuild.mockImplementation(async () => {
    await expect(saveToggles()).resolves.toEqual({ success: true });
  });
  expect((await disconnectGuild(request({}))).status).toBe(200);
  expect(discord.leaveGuild).toHaveBeenCalledOnce();
  expect((await doc().get()).exists).toBe(false);
});

it('AC-6: 設定があると、6 トグルだけが変わる', async () => {
  await doc().set(CONNECTED);
  await expect(saveToggles()).resolves.toEqual({ success: true });
  expect(await config()).toEqual({ ...CONNECTED, ...TOGGLES });
});

it('AC-7: guildId の無い設定にも 6 トグルを保存する', async () => {
  await doc().set({ notifyOnTaskCreate: true });
  await expect(saveToggles()).resolves.toEqual({ success: true });
  expect(await config()).toEqual(TOGGLES);
});

it('AC-8: チャンネルを null で保存すると、ID と名前が消える', async () => {
  await doc().set({
    ...CONNECTED,
    briefChannelId: 'c2',
    briefChannelName: '雑談',
    digestChannelId: 'c3',
    digestChannelName: '朝会',
  });
  expect((await saveBrief({ briefChannelId: null, digestChannelId: null })).status).toBe(200);
  expect(await config()).toEqual({
    ...CONNECTED,
    briefThreadsEnabled: true,
    digestEnabled: true,
    digestTime: '21:00',
    taskReminderDays: [0, 3],
  });
});

it('AC-9: 設定が無くても、Bot 招待後の通知チャンネルの保存は設定を作る', async () => {
  const nonce = db.doc(`discord_bot_invite_pending/${TEAM}`);
  await nonce.set({ teamId: TEAM, guildId: 'g1', channels: CHANNELS });
  const res = await saveGuildConfig(request({ guildId: 'g1', channelId: 'c1', nonce: TEAM }));
  expect(res.status).toBe(200);
  expect(await config()).toEqual({ guildId: 'g1', channelId: 'c1', channelName: 'お知らせ' });
});

it('AC-15: 通知チャンネルの変更は、channelId と channelName だけを変える', async () => {
  await doc().set({ ...CONNECTED, ...TOGGLES });
  expect((await saveChannel()).status).toBe(200);
  expect(await config()).toEqual({
    ...CONNECTED,
    ...TOGGLES,
    channelId: 'c2',
    channelName: '雑談',
  });
  expect(discord.register).toHaveBeenCalledOnce();
});

it('AC-16: スレッドとダイジェストの保存は、指定した値を保存し、ほかは変えない', async () => {
  await doc().set({ ...CONNECTED, ...TOGGLES });
  expect((await saveBrief()).status).toBe(200);
  expect(await config()).toEqual({
    ...CONNECTED,
    ...TOGGLES,
    ...BRIEF,
    briefChannelName: '雑談',
    digestChannelName: '朝会',
  });
});
