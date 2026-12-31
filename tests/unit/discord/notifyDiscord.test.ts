import { beforeEach, expect, it, vi } from 'vitest';

/** 通知の送信先（functions/src/discord/notifyDiscord.ts、IN-004） */

const fake = vi.hoisted(() => {
  const config: Record<string, unknown> = {};
  return { config, send: vi.fn() };
});

vi.mock('../../../functions/src/lib/admin', () => ({
  db: { doc: () => ({ get: async () => ({ exists: true, data: () => fake.config }) }) },
}));
vi.mock('../../../functions/src/discord/rest', () => ({ sendMessage: fake.send }));

import { notifyDiscord } from '../../../functions/src/discord/notifyDiscord';

const URL_VALUE = 'https://discord.com/api/webhooks/1/abc';
const EMBED = { title: 't', color: 0, fields: [] };
const fetchMock = vi.fn();

beforeEach(() => {
  fake.send.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

it.each(['notifyOnCollabCreate', 'notifyOnCollabResponse'] as const)(
  'AC-2: Webhook だけの設定のチームは、%s で Embed を作らず何も送らない',
  async (flag) => {
    fake.config = { webhookUrl: URL_VALUE };
    const build = vi.fn(() => EMBED);
    await notifyDiscord('t1', flag, build);
    expect(build).not.toHaveBeenCalled();
    expect(fake.send).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  }
);

it('AC-4: channelId と webhookUrl の両方があるチームは、Bot API で 1 通だけ送る', async () => {
  fake.config = { webhookUrl: URL_VALUE, channelId: 'c1' };
  await notifyDiscord('t1', 'notifyOnCollabCreate', () => EMBED);
  expect(fake.send.mock.calls).toEqual([['c1', { embeds: [EMBED] }]]);
  expect(fetchMock).not.toHaveBeenCalled();
});
