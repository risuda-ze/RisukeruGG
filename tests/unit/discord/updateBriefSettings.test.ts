// @vitest-environment node
import { defined } from '../../helpers/defined';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

/**
 * 連携の設定の保存 API（POST /api/discord/update-brief-settings）の締切前リマインドの日（IN-023 / IN-028）。
 * Firestore は保存した内容を記録するだけの代替に、認証はヘッダーの uid を返す関数に差し替える。
 */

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
      update: (data: Record<string, unknown>) => update(path, data),
    }),
  };
  return { store, update, db, fetchChannels: vi.fn() };
});

vi.mock('@/lib/firebase/admin', () => ({ getAdminFirestore: () => fake.db }));
vi.mock('@/lib/firebase/verifyBearerToken', () => ({
  verifyBearerToken: async (req: NextRequest) => ({ uid: defined(req.headers.get('x-uid')) }),
}));
vi.mock('@/lib/discord/sendBotMessage', () => ({ fetchGuildTextChannels: fake.fetchChannels }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { delete: () => 'DELETE_FIELD' } }));

import { POST } from '@/app/api/discord/update-brief-settings/route';

const CONFIG = 'teams/t1/discord/config';
const post = (uid: string, taskReminderDays: unknown, briefChannelId: string | null = null) =>
  POST(
    new NextRequest('http://localhost/api/discord/update-brief-settings', {
      method: 'POST',
      headers: { 'x-uid': uid },
      body: JSON.stringify({
        teamId: 't1',
        briefThreadsEnabled: true,
        briefChannelId,
        digestEnabled: true,
        digestChannelId: null,
        digestTime: '09:00',
        taskReminderDays,
      }),
    })
  );

beforeEach(() => {
  fake.store.clear();
  fake.update.mockClear();
  fake.store.set('teams/t1/members/u_member', { role: 'member' });
  fake.store.set('teams/t1/members/u_staff', { role: 'staff' });
  fake.store.set(CONFIG, { guildId: 'g1', channelId: 'ch_notify' });
});

it('AC-112: メンバーが [3, 0, 3] を保存すると、重複を除いた [0, 3] が保存される', async () => {
  const res = await post('u_member', [3, 0, 3]);
  expect(res.status).toBe(200);
  expect(defined(fake.store.get(CONFIG)).taskReminderDays).toEqual([0, 3]);
});

it('AC-112: 空の配列は「送らない」として保存される', async () => {
  await post('u_member', []);
  expect(defined(fake.store.get(CONFIG)).taskReminderDays).toEqual([]);
});

it.each([[[2]], [[1, 5]], [['1']], [undefined]])(
  'AC-112: %j を送ると 400 が返り、保存されない',
  async (days) => {
    const res = await post('u_member', days);
    expect(res.status).toBe(400);
    expect(fake.update).not.toHaveBeenCalled();
  }
);

it('AC-112: スタッフが呼ぶと 403 が返り、保存されない', async () => {
  const res = await post('u_staff', [0, 3]);
  expect(res.status).toBe(403);
  expect(fake.update).not.toHaveBeenCalled();
});

it('AC-14: 設定が無いチームのスタッフは 403 で、設定を作らない', async () => {
  fake.store.delete(CONFIG);
  expect((await post('u_staff', [0])).status).toBe(403);
  expect(fake.store.has(CONFIG)).toBe(false);
});

const WRITE_ERRORS = [
  ['コード 14（UNAVAILABLE）の例外', Object.assign(new Error('UNAVAILABLE'), { code: 14 })],
  ['コードの無い例外', new Error('write failed')],
] as const;

it.each(WRITE_ERRORS)('AC-17: 書き込みが%sで失敗すると、そのまま失敗する', async (_, error) => {
  fake.update.mockRejectedValueOnce(error);
  await expect(post('u_member', [0])).rejects.toBe(error);
});

it('AC-18: 問い合わせの間に解除され、問い合わせも失敗すると 502 で、設定を作らない', async () => {
  fake.fetchChannels.mockImplementation(async () => {
    fake.store.delete(CONFIG);
    throw new Error('fetch failed');
  });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const res = await post('u_member', [0], 'ch_new');
  expect(res.status).toBe(502);
  expect(await res.json()).toEqual({ error: 'チャンネル一覧の取得に失敗しました' });
  expect(fake.store.has(CONFIG)).toBe(false);
  log.mockRestore();
});
