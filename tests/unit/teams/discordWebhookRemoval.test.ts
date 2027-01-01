// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

/** Discord の設定の保存と取得は webhookUrl を扱わない（updateDiscordSettings・get-config・save-guild-config） */

const fake = vi.hoisted(() => {
  const store = new Map<string, Record<string, unknown>>();
  const update = vi.fn(async (path: string, data: Record<string, unknown>) => {
    // 実物と同じく、無いドキュメントの update はコード 5（NOT_FOUND）で失敗する
    if (!store.has(path)) throw Object.assign(new Error('NOT_FOUND'), { code: 5 });
    store.set(path, { ...store.get(path), ...data });
  });
  const db = {
    doc: (path: string) => ({
      get: async () => ({ exists: store.has(path), data: () => store.get(path) }),
      // このテストの set はすべて merge
      update: (data: Record<string, unknown>) => update(path, data),
      set: async (data: Record<string, unknown>) => {
        store.set(path, { ...store.get(path), ...data });
      },
      delete: async () => void store.delete(path),
    }),
  };
  return { store, update, db };
});

vi.mock('../../../functions/src/lib/admin', () => ({ db: fake.db }));
vi.mock('@/lib/firebase/admin', () => ({ getAdminFirestore: () => fake.db }));
vi.mock('@/lib/firebase/verifyBearerToken', () => ({
  verifyBearerToken: async () => ({ uid: 'u_member' }),
}));
vi.mock('@/lib/discord/registerGuildCommands', () => ({ registerGuildCommands: vi.fn() }));

import { updateDiscordSettings } from '../../../functions/src/teams/updateDiscordSettings';
import { GET } from '@/app/api/discord/get-config/route';
import { POST } from '@/app/api/discord/save-guild-config/route';

const CONFIG = 'teams/t1/discord/config';
const URL_VALUE = 'https://discord.com/api/webhooks/1/abc';
const TOGGLES = {
  notifyOnTaskCreate: false,
  notifyOnTaskUpdate: true,
  notifyOnCollabCreate: true,
  notifyOnCollabResponse: true,
  notifyBefore1h: true,
  notifyBefore15min: true,
};
const save = (uid: string, data: object) =>
  updateDiscordSettings.run({ data: { teamId: 't1', ...data }, auth: { uid } } as never);
const getConfig = async () => {
  const res = await GET(new NextRequest('http://localhost/api/discord/get-config?teamId=t1'));
  return ((await res.json()) as { config: Record<string, unknown> }).config;
};

beforeEach(() => {
  fake.store.clear();
  fake.store.set('teams/t1/members/u_member', { role: 'member' });
  fake.store.set('teams/t1/members/u_staff', { role: 'staff' });
});

it.each([URL_VALUE, 'not-a-url'])(
  'AC-7: webhookUrl（%s）を付けて呼んでも成功し、6 トグルだけを保存する',
  async (webhookUrl) => {
    fake.store.set(CONFIG, {});
    await expect(save('u_member', { ...TOGGLES, webhookUrl })).resolves.toEqual({ success: true });
    expect(fake.store.get(CONFIG)).toEqual(TOGGLES);

    fake.store.set(CONFIG, { webhookUrl: 'saved' });
    await save('u_member', { ...TOGGLES, webhookUrl });
    expect(fake.store.get(CONFIG)).toEqual({ ...TOGGLES, webhookUrl: 'saved' });
  }
);

it('AC-8: スタッフの保存は拒否し、設定を変えない', async () => {
  fake.store.set(CONFIG, { webhookUrl: URL_VALUE });
  await expect(save('u_staff', TOGGLES)).rejects.toMatchObject({ code: 'permission-denied' });
  expect(fake.store.get(CONFIG)).toEqual({ webhookUrl: URL_VALUE });
});

it('AC-9: get-config は webhookUrl を返さず、6 トグルは保存済みの値を返す', async () => {
  fake.store.set(CONFIG, { ...TOGGLES, webhookUrl: URL_VALUE });
  const config = await getConfig();
  expect(config).not.toHaveProperty('webhookUrl');
  expect(config).toMatchObject(TOGGLES);
});

it('AC-10: オフの Webhook だけのチームがチャンネルを保存すると、オフのまま接続される', async () => {
  fake.store.set(CONFIG, { webhookUrl: URL_VALUE, notifyOnTaskCreate: false });
  fake.store.set('discord_bot_invite_pending/n1', {
    teamId: 't1',
    guildId: 'g1',
    channels: [{ id: 'c1', name: 'お知らせ' }],
  });
  const res = await POST(
    new NextRequest('http://localhost/api/discord/save-guild-config', {
      method: 'POST',
      body: JSON.stringify({ teamId: 't1', guildId: 'g1', channelId: 'c1', nonce: 'n1' }),
    })
  );
  expect(res.status).toBe(200);
  expect(fake.store.get(CONFIG)).toMatchObject({
    guildId: 'g1',
    channelId: 'c1',
    notifyOnTaskCreate: false,
  });
  expect(await getConfig()).toMatchObject({ channelId: 'c1', notifyOnTaskCreate: false });
});

it('変更仕様 AC-14: 設定が無いチームのスタッフの保存は拒否し、設定を作らない', async () => {
  await expect(save('u_staff', TOGGLES)).rejects.toMatchObject({ code: 'permission-denied' });
  expect(fake.store.has(CONFIG)).toBe(false);
});

it.each([
  ['コード 14（UNAVAILABLE）の例外', Object.assign(new Error('UNAVAILABLE'), { code: 14 })],
  ['コードの無い例外', new Error('write failed')],
])('変更仕様 AC-17: 書き込みが%sで失敗すると、そのまま失敗する', async (_, error) => {
  fake.store.set(CONFIG, {});
  fake.update.mockRejectedValueOnce(error);
  await expect(save('u_member', TOGGLES)).rejects.toBe(error);
});
