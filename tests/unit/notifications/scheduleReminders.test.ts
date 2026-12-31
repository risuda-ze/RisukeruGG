// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';

/** 開始前リマインダーの送信先（functions/src/notifications/scheduleReminders.ts、IN-004） */

const fake = vi.hoisted(() => {
  const state = { config: {} as Record<string, unknown> };
  const readSchedules = vi.fn();
  const db = {
    doc: () => ({ get: async () => ({ exists: true, data: () => state.config }) }),
    collection: (path: string) => {
      if (path === 'teams') return { get: async () => ({ docs: [{ id: 't1' }] }) };
      // 1 時間後・15 分後の両方の問い合わせに、予定を 1 件ずつ返す
      const query = {
        where: () => query,
        get: async () => {
          readSchedules(path);
          return {
            docs: [{ data: () => ({ title: '配信', startAt: { toDate: () => new Date() } }) }],
          };
        },
      };
      return query;
    },
  };
  return { state, db, readSchedules, send: vi.fn() };
});

vi.mock('../../../functions/src/lib/admin', () => ({ db: fake.db }));
vi.mock('../../../functions/src/discord/rest', () => ({ sendMessage: fake.send }));

import { scheduleReminders } from '../../../functions/src/notifications/scheduleReminders';

const URL_VALUE = 'https://discord.com/api/webhooks/1/abc';
const fetchMock = vi.fn();
const run = () => scheduleReminders.run({ scheduleTime: '2026-12-10T03:00:00Z' });

beforeEach(() => {
  fake.send.mockReset();
  fake.readSchedules.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

it('AC-3: Webhook だけの設定のチームは、予定を読まず何も送らない', async () => {
  fake.state.config = { webhookUrl: URL_VALUE };
  await run();
  expect(fake.readSchedules).not.toHaveBeenCalled();
  expect(fake.send).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('AC-4: channelId と webhookUrl の両方があるチームは、通知ごとに Bot API で 1 通送る', async () => {
  fake.state.config = { webhookUrl: URL_VALUE, channelId: 'c1' };
  await run();
  expect(fake.send.mock.calls.map(([channelId]) => channelId)).toEqual(['c1', 'c1']);
  expect(fetchMock).not.toHaveBeenCalled();
});
