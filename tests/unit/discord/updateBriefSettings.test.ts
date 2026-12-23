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
  const set = vi.fn(async (path: string, data: Record<string, unknown>) => {
    store.set(path, { ...store.get(path), ...data });
  });
  const db = {
    doc: (path: string) => ({
      get: async () => ({ exists: store.has(path), data: () => store.get(path) }),
      set: (data: Record<string, unknown>) => set(path, data),
    }),
  };
  return { store, set, db };
});

vi.mock('@/lib/firebase/admin', () => ({ getAdminFirestore: () => fake.db }));
vi.mock('@/lib/firebase/verifyBearerToken', () => ({
  verifyBearerToken: async (req: NextRequest) => ({ uid: defined(req.headers.get('x-uid')) }),
}));
vi.mock('@/lib/discord/sendBotMessage', () => ({ fetchGuildTextChannels: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { delete: () => 'DELETE_FIELD' } }));

import { POST } from '@/app/api/discord/update-brief-settings/route';

const CONFIG = 'teams/t1/discord/config';
const post = (uid: string, taskReminderDays: unknown) =>
  POST(
    new NextRequest('http://localhost/api/discord/update-brief-settings', {
      method: 'POST',
      headers: { 'x-uid': uid },
      body: JSON.stringify({
        teamId: 't1',
        briefThreadsEnabled: true,
        briefChannelId: null,
        digestEnabled: true,
        digestChannelId: null,
        digestTime: '09:00',
        taskReminderDays,
      }),
    })
  );

beforeEach(() => {
  fake.store.clear();
  fake.set.mockClear();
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
    expect(fake.set).not.toHaveBeenCalled();
  }
);

it('AC-112: スタッフが呼ぶと 403 が返り、保存されない', async () => {
  const res = await post('u_staff', [0, 3]);
  expect(res.status).toBe(403);
  expect(fake.set).not.toHaveBeenCalled();
});
