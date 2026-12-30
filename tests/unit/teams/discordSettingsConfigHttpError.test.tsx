import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/* Discord 連携の設定の取得（/api/discord/get-config）が HTTP エラーを返したときの表示 */

const LOAD_ERROR = '設定の読み込みに失敗しました';
const CONNECTED = { webhookUrl: '', guildId: 'g1', channelId: 'c1', channelName: 'お知らせ' };

const mocks = vi.hoisted(() => ({
  // 描画ごとに作り直すと、searchParams に依存する effect が回り続ける
  search: new URLSearchParams(),
  toast: { success: vi.fn(), error: vi.fn() },
  // ページが読む認証ストアの状態。チームの切り替えのテストで currentTeam を差し替える
  auth: {
    idToken: 'token',
    currentUser: { uid: 'u1' },
    currentTeam: { id: 't1' },
    members: [{ userId: 'u1', role: 'member' }],
  },
}));

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) => selector(mocks.auth),
}));
vi.mock('@/components/layout/TopBar', () => ({ TopBar: () => null }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => mocks.search,
}));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/repositories/teams', () => ({ updateDiscordSettings: vi.fn() }));
vi.mock('@/components/team/DiscordBriefSettings', () => ({
  DiscordBriefSettings: ({ onSaved }: { onSaved: () => void }) => (
    <button onClick={onSaved}>brief-saved</button>
  ),
}));

import { DiscordSettingsSection } from '@/components/team/DiscordSettingsSection';
import DiscordIntegrationPage from '@/app/(protected)/integrations/discord/page';

let container: HTMLDivElement;
let root: Root;
// get-config の応答。テストの途中で差し替える
let getConfig: () => Response | Promise<Response>;
// pending-channels の応答
let pendingChannels: () => Response;

const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
  if (url.startsWith('/api/discord/get-config')) return getConfig();
  if (url.startsWith('/api/discord/pending-channels')) return pendingChannels();
  if (url.startsWith('/api/discord/guild-channels')) {
    return Response.json({ channels: [{ id: 'c2', name: '雑談' }] });
  }
  return Response.json({});
});

const httpError = () => Response.json({ error: 'internal' }, { status: 500 });
const render = () =>
  act(async () => root.render(<DiscordSettingsSection teamId="t1" isMember={true} />));
const click = (text: string) =>
  act(async () =>
    defined([...container.querySelectorAll('button')].find((b) => b.textContent === text)).click()
  );

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  mocks.toast.success.mockClear();
  mocks.search = new URLSearchParams();
  mocks.auth.currentTeam = { id: 't1' };
  mocks.auth.idToken = 'token';
  pendingChannels = () =>
    Response.json({ guildId: 'g1', channels: [{ id: 'c1', name: 'お知らせ' }] });
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('AC-1: get-config が 500 を返すと「設定の読み込みに失敗しました」を表示する', async () => {
  getConfig = httpError;
  await render();
  expect(container.textContent).toContain(LOAD_ERROR);
});

it('AC-1: get-config が 404 を返しても同じ表示になる', async () => {
  getConfig = () => Response.json({ error: 'not found' }, { status: 404 });
  await render();
  expect(container.textContent).toContain(LOAD_ERROR);
});

it('AC-3: get-config が 200 で config: null を返すと、エラーなしで未接続の表示になる', async () => {
  getConfig = () => Response.json({ config: null });
  await render();
  expect(container.textContent).not.toContain(LOAD_ERROR);
  expect(container.textContent).toContain('Botをサーバーに追加');
});

it('AC-2: 接続完了（discord=connected）後の再読み込みが 500 なら、読み込みの失敗を表示する', async () => {
  mocks.search = new URLSearchParams('discord=connected');
  getConfig = httpError;
  await render();
  expect(container.textContent).toContain(LOAD_ERROR);
});

it('AC-2: チャンネルの保存が成功し、再読み込みだけ 500 なら、保存の失敗ではなく読み込みの失敗を表示する', async () => {
  mocks.search = new URLSearchParams('discord=channel-select&nonce=n1');
  getConfig = () => Response.json({ config: null });
  await render();
  getConfig = httpError;
  await click('保存する');
  expect(fetchMock.mock.calls.some(([url]) => url === '/api/discord/save-guild-config')).toBe(true);
  expect(mocks.toast.success).toHaveBeenCalledWith('Discord Botを接続しました！');
  expect(container.textContent).toContain(LOAD_ERROR);
  expect(container.textContent).not.toContain('設定の保存に失敗しました');
});

it('AC-2: 通知チャンネルの変更が成功し、再読み込みだけ 500 なら、変更の失敗ではなく読み込みの失敗を表示する', async () => {
  getConfig = () => Response.json({ config: CONNECTED });
  await render();
  await click('通知チャンネルを変更する');
  getConfig = httpError;
  await click('保存する');
  expect(fetchMock.mock.calls.some(([url]) => url === '/api/discord/update-channel')).toBe(true);
  expect(mocks.toast.success).toHaveBeenCalledWith('通知チャンネルを変更しました');
  expect(container.textContent).toContain(LOAD_ERROR);
  expect(container.textContent).not.toContain('通知チャンネルの変更に失敗しました');
});

it('AC-2: スレッドとダイジェストの保存後の再読み込みが 500 なら、読み込みの失敗を表示し、接続済みの表示を保つ', async () => {
  getConfig = () => Response.json({ config: CONNECTED });
  await render();
  getConfig = httpError;
  await click('brief-saved');
  expect(container.textContent).toContain(LOAD_ERROR);
  expect(container.textContent).toContain('Discord Bot 接続済み');
});

it('回帰: チームが切り替わった後の読み込みが 500 なら、前のチームの接続済み表示を残さない', async () => {
  getConfig = () => Response.json({ config: CONNECTED });
  await act(async () => root.render(<DiscordIntegrationPage />));
  expect(container.textContent).toContain('Discord Bot 接続済み');

  // 別タブ・別端末での切り替え（users/{uid} の購読で currentTeam が変わる）
  mocks.auth.currentTeam = { id: 't2' };
  getConfig = httpError;
  await act(async () => root.render(<DiscordIntegrationPage />));
  expect(fetchMock.mock.calls.some(([url]) => url.includes('teamId=t2'))).toBe(true);
  expect(container.textContent).toContain(LOAD_ERROR);
  expect(container.textContent).not.toContain('Discord Bot 接続済み');
  expect(container.textContent).not.toContain('通知チャンネルを変更する');
});

it('回帰: スレッドとダイジェストの保存後の再読み込みが 500 の後、もう一度保存して 200 なら、読み込みの失敗の表示が消える', async () => {
  getConfig = () => Response.json({ config: CONNECTED });
  await render();
  getConfig = httpError;
  await click('brief-saved');
  expect(container.textContent).toContain(LOAD_ERROR);

  getConfig = () => Response.json({ config: CONNECTED });
  await click('brief-saved');
  expect(container.textContent).not.toContain(LOAD_ERROR);
  expect(container.textContent).toContain('Discord Bot 接続済み');
});

it('回帰: 初回読み込みが 401 の後、idToken の更新後の再読み込みが 200 なら、読み込みの失敗の表示が消える', async () => {
  getConfig = () => Response.json({ error: 'unauthorized' }, { status: 401 });
  await render();
  expect(container.textContent).toContain(LOAD_ERROR);

  mocks.auth.idToken = 'token2';
  getConfig = () => Response.json({ config: CONNECTED });
  await render();
  expect(container.textContent).not.toContain(LOAD_ERROR);
  expect(container.textContent).toContain('Discord Bot 接続済み');
});

it('回帰: チャンネル一覧の取得の失敗は、後から成功した読み込みで消えない', async () => {
  mocks.search = new URLSearchParams('discord=channel-select&nonce=n1');
  pendingChannels = httpError;
  // get-config の応答を保留し、pending-channels の失敗の後に解決させる
  let resolveConfig: (res: Response) => void = () => {};
  getConfig = () => new Promise<Response>((resolve) => (resolveConfig = resolve));
  await render();
  expect(container.textContent).toContain('読み込み中...');

  await act(async () => resolveConfig(Response.json({ config: null })));
  expect(container.textContent).not.toContain('読み込み中...');
  expect(container.textContent).toContain('チャンネル一覧の取得に失敗しました');
});

it('回帰: 登録解除の失敗は、idToken の更新後に成功した読み込みで消えない', async () => {
  vi.stubGlobal('confirm', () => true);
  getConfig = () => Response.json({ config: CONNECTED });
  await render();
  fetchMock.mockResolvedValueOnce(httpError());
  await click('登録を解除する');
  expect(container.textContent).toContain('解除に失敗しました');

  mocks.auth.idToken = 'token2';
  await render();
  expect(
    fetchMock.mock.calls.filter(([url]) => url.startsWith('/api/discord/get-config'))
  ).toHaveLength(2);
  expect(container.textContent).toContain('解除に失敗しました');
});
