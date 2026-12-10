// @vitest-environment node
import { generateKeyPairSync, sign } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@vercel/functions', () => ({ waitUntil: vi.fn() }));
vi.mock('@/app/api/discord/interactions/handlers/handleRisukerugg', () => ({
  handleAiConversation: vi.fn(),
}));
vi.mock('@/app/api/discord/interactions/handlers/handleStepButton', () => ({
  handleStepButton: vi.fn(),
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

const GUILD = '123456789012345678';
const { publicKey, privateKey } = generateKeyPairSync('ed25519');

beforeEach(() => {
  vi.mocked(handleButtonClick).mockClear();
  vi.stubEnv(
    'DISCORD_PUBLIC_KEY',
    publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex')
  );
  vi.stubEnv('DISCORD_APPLICATION_ID', GUILD);
});
afterEach(() => vi.unstubAllEnvs());

/** 署名付きで確定ボタンの押下を送る */
async function clickConfirm(who: object) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({
    type: 3,
    guild_id: GUILD,
    token: 'local-test',
    data: { custom_id: `confirm:${GUILD}` },
    ...who,
  });
  const headers = {
    'x-signature-timestamp': timestamp,
    'x-signature-ed25519': sign(null, Buffer.from(timestamp + body), privateKey).toString('hex'),
  };
  const res = await POST(
    new NextRequest('http://localhost/api/discord/interactions', { method: 'POST', headers, body })
  );
  expect(await res.json()).toEqual({ type: 6 });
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
