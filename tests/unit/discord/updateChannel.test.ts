// @vitest-environment node
import { defined } from '../../helpers/defined';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/**
 * 通知チャンネルの変更 API（POST /api/discord/update-channel）の保存と
 * /risukerugg の再登録（IN-009-1 / IN-010 / IN-030）。
 */

const fake = vi.hoisted(() => {
  const store = new Map<string, Record<string, unknown>>();
  const set = vi.fn(async (path: string, data: Record<string, unknown>) => {
    store.set(path, { ...store.get(path), ...data });
  });
  const db = {
    doc: (path: string) => ({
      get: async () => ({ exists: store.has(path), data: () => store.get(path) }),
      set: (data: Record<string, unknown>) => set(path, data),
    }),
  };
  return { store, set, db, fetchChannels: vi.fn(), register: vi.fn() };
});

vi.mock('@/lib/firebase/admin', () => ({ getAdminFirestore: () => fake.db }));
vi.mock('@/lib/firebase/verifyBearerToken', () => ({
  verifyBearerToken: async (req: NextRequest) => ({ uid: defined(req.headers.get('x-uid')) }),
}));
vi.mock('@/lib/discord/sendBotMessage', () => ({ fetchGuildTextChannels: fake.fetchChannels }));
vi.mock('@/lib/discord/registerGuildCommands', () => ({ registerGuildCommands: fake.register }));

import { POST } from '@/app/api/discord/update-channel/route';

const CONFIG = 'teams/t1/discord/config';
const BEFORE = { guildId: 'g1', channelId: 'ch_old', channelName: 'old' };
const post = (uid: string, channelId: string, teamId = 't1') =>
  POST(
    new NextRequest('http://localhost/api/discord/update-channel', {
      method: 'POST',
      headers: { 'x-uid': uid },
      body: JSON.stringify({ teamId, channelId }),
    })
  );

beforeEach(() => {
  fake.store.clear();
  fake.set.mockClear();
  fake.register.mockReset();
  fake.fetchChannels.mockReset().mockResolvedValue([
    { id: 'ch_old', name: 'old' },
    { id: 'ch_new', name: 'new' },
  ]);
  fake.store.set('teams/t1/members/u_member', { role: 'member' });
  fake.store.set('teams/t1/members/u_staff', { role: 'staff' });
  fake.store.set('teams/t2/members/u_member', { role: 'member' });
  fake.store.set(CONFIG, BEFORE);
});

afterEach(() => {
  vi.restoreAllMocks();
});

it.each([
  ['別のチャンネル', 'ch_new', 'new'],
  ['今と同じチャンネル', 'ch_old', 'old'],
])('%sを保存すると、/risukerugg が 1 回再登録される', async (_, channelId, channelName) => {
  const res = await post('u_member', channelId);
  expect(res.status).toBe(200);
  expect(fake.store.get(CONFIG)).toEqual({ guildId: 'g1', channelId, channelName });
  expect(fake.register.mock.calls).toEqual([['g1']]);
});

it('コマンド登録に失敗しても 200 を返し、変更は保存されたままログに残る', async () => {
  const error = new Error('register failed');
  fake.register.mockRejectedValue(error);
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const res = await post('u_member', 'ch_new');
  expect(res.status).toBe(200);
  expect(fake.store.get(CONFIG)).toMatchObject({ channelId: 'ch_new', channelName: 'new' });
  expect(log).toHaveBeenCalledWith(expect.any(String), error);
});

it.each([
  ['スタッフ', 'u_staff', 't1', 'ch_new', 403],
  ['Bot 未接続のチーム', 'u_member', 't2', 'ch_new', 400],
  ['一覧に無いチャンネル', 'u_member', 't1', 'ch_unknown', 400],
  ['チャンネル一覧の取得失敗', 'u_member', 't1', 'ch_new', 502],
])('%sはエラーになり、保存も登録もしない', async (_, uid, teamId, channelId, status) => {
  if (status === 502) {
    fake.fetchChannels.mockRejectedValue(new Error('fetch failed'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
  }
  const res = await post(uid, channelId, teamId);
  expect(res.status).toBe(status);
  expect(fake.set).not.toHaveBeenCalled();
  expect(fake.register).not.toHaveBeenCalled();
});
