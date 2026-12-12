// @vitest-environment node
import { generateKeyPairSync, sign } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@vercel/functions', () => ({ waitUntil: vi.fn() }));
vi.mock('@/app/api/discord/interactions/handlers/handleRisukerugg', () => ({
  handleAiConversation: vi.fn(),
}));
vi.mock('@/app/api/discord/interactions/handlers/handleTaskItemButton', () => ({
  handleTaskItemButton: vi.fn(),
}));
vi.mock('@/app/api/discord/interactions/handlers/handleButtonClick', () => ({
  handleButtonClick: vi.fn(),
}));
vi.mock('@/app/api/discord/interactions/handlers/handlePresetAutocomplete', () => ({
  buildPresetChoices: vi.fn(),
}));
vi.mock('@/app/api/discord/interactions/handlers/handleVideoDelivery', () => ({
  deliveryModal: vi.fn(),
  handleDelivery: vi.fn(),
}));

import { POST } from '@/app/api/discord/interactions/route';
import { handleButtonClick } from '@/app/api/discord/interactions/handlers/handleButtonClick';
import { handleTaskItemButton } from '@/app/api/discord/interactions/handlers/handleTaskItemButton';

const GUILD = '123456789012345678';
const { publicKey, privateKey } = generateKeyPairSync('ed25519');

beforeEach(() => {
  vi.mocked(handleButtonClick).mockClear();
  vi.mocked(handleTaskItemButton).mockClear();
  vi.stubEnv(
    'DISCORD_PUBLIC_KEY',
    publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex')
  );
  vi.stubEnv('DISCORD_APPLICATION_ID', GUILD);
});
afterEach(() => vi.unstubAllEnvs());

/** 署名付きでボタンの押下を送り、Discord への応答を返す */
async function click(customId: string, who: object) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({
    type: 3,
    guild_id: GUILD,
    token: 'local-test',
    data: { custom_id: customId },
    ...who,
  });
  const headers = {
    'x-signature-timestamp': timestamp,
    'x-signature-ed25519': sign(null, Buffer.from(timestamp + body), privateKey).toString('hex'),
  };
  const res = await POST(
    new NextRequest('http://localhost/api/discord/interactions', { method: 'POST', headers, body })
  );
  return res.json();
}

/** 署名付きで確定ボタンの押下を送る */
async function clickConfirm(who: object) {
  expect(await click(`confirm:${GUILD}`, who)).toEqual({ type: 6 });
}

it('ボタンを押した人の ID とユーザー名（member.user）を handleButtonClick へ渡す', async () => {
  await clickConfirm({ member: { user: { id: '42', username: 'Taro_01' } } });
  expect(handleButtonClick).toHaveBeenCalledWith(
    expect.objectContaining({ action: 'confirm', discordUserId: '42', discordUsername: 'Taro_01' })
  );
});

it('member が無ければ user のユーザー名を渡し、ユーザー名が届かなければ未設定で渡す', async () => {
  await clickConfirm({ user: { id: '42', username: 'hanako' } });
  expect(handleButtonClick).toHaveBeenLastCalledWith(
    expect.objectContaining({ discordUserId: '42', discordUsername: 'hanako' })
  );
  await clickConfirm({ member: { user: { id: '42' } } });
  expect(handleButtonClick).toHaveBeenLastCalledWith(
    expect.objectContaining({ discordUserId: '42', discordUsername: undefined })
  );
});

it('AC-90: 完了ボタン（item_done）には無言の受け取り応答（type 6）を返し、押した人の ID とユーザー名を受け口へ渡す', async () => {
  const res = await click('item_done:team1:item1', {
    member: { user: { id: '42', username: 'Taro_01' } },
  });
  expect(res).toEqual({ type: 6 });
  expect(handleTaskItemButton).toHaveBeenCalledWith({
    teamId: 'team1',
    itemId: 'item1',
    guildId: GUILD,
    discordUserId: '42',
    discordUsername: 'Taro_01',
    appId: GUILD,
    token: 'local-test',
  });
});

it('完了ボタンの custom_id に ID が欠けていれば、受け口を呼ばない', async () => {
  const res = await click('item_done:team1', { member: { user: { id: '42' } } });
  expect(res).toEqual({ type: 4, data: { content: '❌ このボタンはサーバー内でのみ使えます。' } });
  expect(handleTaskItemButton).not.toHaveBeenCalled();
});

it.each(['step_done:team1:brief1:step1', 'step_start:team1:brief1:step1'])(
  'AC-96: 投稿済みの旧工程ボタン（%s）には、連携の終了を通常の投稿で返す',
  async (customId) => {
    const res = await click(customId, { member: { user: { id: '42', username: 'taro' } } });
    expect(res).toEqual({
      type: 4,
      data: { content: 'ブリーフの Discord 連携は終了しました。Web で操作してください' },
    });
    expect(handleTaskItemButton).not.toHaveBeenCalled();
  }
);
