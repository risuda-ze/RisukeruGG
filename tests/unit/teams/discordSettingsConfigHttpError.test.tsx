import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/* Discord 連携の設定の取得（/api/discord/get-config）が HTTP エラーを返したときの表示 */

const LOAD_ERROR = '設定の読み込みに失敗しました';
const CONNECTED = { guildId: 'g1', channelId: 'c1', channelName: 'お知らせ' };

const mocks = vi.hoisted(() => ({
  // 描画ごとに作り直すと、searchParams に依存する effect が回り続ける
  search: new URLSearchParams(),
  toast: { success: vi.fn(), error: vi.fn() },
  // ページが読む認証ストアの状態。チームの切り替えのテストで currentTeam を差し替える
  auth: {
    idToken: 'token',
    currentUser: { uid: 'u1', getIdToken: async () => 'token' },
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
vi.mock('@/components/team/DiscordBriefSettings', () => ({ DiscordBriefSettings: () => null }));

import { DiscordSettingsSection } from '@/components/team/DiscordSettingsSection';
import DiscordIntegrationPage from '@/app/(protected)/integrations/discord/page';

let container: HTMLDivElement;
let root: Root;
// get-config の応答。テストの途中で差し替える
let getConfig: () => Response | Promise<Response>;
// pending-channels の応答
let pendingChannels: () => Response | Promise<Response>;

const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
  if (url.startsWith('/api/discord/get-config')) return getConfig();
  if (url.startsWith('/api/discord/pending-channels')) return pendingChannels();
  if (url.startsWith('/api/discord/guild-channels')) {
    return Response.json({ channels: [{ id: 'c2', name: '雑談' }] });
  }
  return Response.json({});
});

const httpError = () => Response.json({ error: 'internal' }, { status: 500 });
/** 失敗の表示（IN-031）。見出し・文言・「再読み込み」のほかに何も出ない */
const expectLoadFailure = () => {
  expect(container.textContent).toBe(`Discord 連携${LOAD_ERROR}再読み込み`);
  expect(container.querySelector('select, [role="switch"]')).toBeNull();
};
const render = () => act(async () => root.render(<DiscordSettingsSection teamId="t1" />));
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
  expectLoadFailure();
});

it('AC-1: get-config が 404 を返しても同じ表示になる', async () => {
  getConfig = () => Response.json({ error: 'not found' }, { status: 404 });
  await render();
  expectLoadFailure();
});

it.each([
  ['通信に失敗する', () => Promise.reject(new TypeError('Failed to fetch'))],
  ['JSON でない本文を 200 で返す', () => new Response('<html></html>')],
])('IN-031 AC-1: get-config が%sと、失敗の表示になる', async (_, response) => {
  getConfig = response;
  await render();
  expectLoadFailure();
});

it('IN-031 AC-2: Bot 招待後は、チャンネル一覧が取れても設定が取れなければ失敗の表示になる', async () => {
  mocks.search = new URLSearchParams('discord=channel-select&nonce=n1');
  getConfig = httpError;
  await render();
  expect(fetchMock.mock.calls.some(([url]) => url.includes('pending-channels'))).toBe(true);
  expectLoadFailure();
});

it.each(['設定', 'チャンネル一覧'])(
  'IN-031 AC-3: 両方が失敗すると、%sが後に失敗しても設定の読み込みの失敗だけを表示する',
  async (later) => {
    mocks.search = new URLSearchParams('discord=channel-select&nonce=n1');
    let resolveLater: (res: Response) => void = () => {};
    const held = () => new Promise<Response>((resolve) => (resolveLater = resolve));
    getConfig = later === '設定' ? held : httpError;
    pendingChannels = later === '設定' ? httpError : held;
    await render();
    await act(async () => resolveLater(httpError()));
    expectLoadFailure();
  }
);

it('IN-031 AC-11: 招待のキャンセルの toast を 1 回出して、失敗の表示になる', async () => {
  mocks.search = new URLSearchParams('discord=cancelled');
  getConfig = httpError;
  await render();
  expect(mocks.toast.error).toHaveBeenCalledExactlyOnceWith('Bot招待がキャンセルされました');
  expectLoadFailure();
});

it('IN-031 AC-13: 失敗の後に別のチームに切り替わると、そのチームの設定を表示する', async () => {
  getConfig = httpError;
  await act(async () => root.render(<DiscordIntegrationPage />));
  expect(container.textContent).toContain(LOAD_ERROR);

  mocks.auth.currentTeam = { id: 't2' };
  getConfig = () => Response.json({ config: CONNECTED });
  await act(async () => root.render(<DiscordIntegrationPage />));
  expect(container.textContent).toContain('Discord Bot 接続済み');
  expect(container.textContent).not.toContain(LOAD_ERROR);
});

it('AC-3: get-config が 200 で config: null を返すと、エラーなしで未接続の表示になる', async () => {
  getConfig = () => Response.json({ config: null });
  await render();
  expect(container.textContent).not.toContain(LOAD_ERROR);
  expect(container.textContent).toContain('Botをサーバーに追加');
  expect(container.textContent).not.toContain('再読み込み');
});

it('AC-2: チャンネルの保存が成功し、再読み込みだけ 500 なら、保存の失敗ではなく読み込みの失敗を表示する', async () => {
  mocks.search = new URLSearchParams('discord=channel-select&nonce=n1');
  getConfig = () => Response.json({ config: null });
  await render();
  getConfig = httpError;
  await click('保存する');
  expect(fetchMock.mock.calls.some(([url]) => url === '/api/discord/save-guild-config')).toBe(true);
  expect(mocks.toast.success).toHaveBeenCalledWith('Discord Botを接続しました！');
  expectLoadFailure();
  expect(container.textContent).not.toContain('設定の保存に失敗しました');
});

it.each([
  ['成功すると、招待のクエリだけを URL から消す', () => Response.json({}), '?keep=1'],
  [
    '失敗すると、選び直せるように URL を変えない',
    httpError,
    '?discord=channel-select&nonce=n1&keep=1',
  ],
])('#729: チャンネルの保存に%s', async (_, saveResponse, expected) => {
  const query = '?discord=channel-select&nonce=n1&keep=1';
  window.history.replaceState(null, '', `/integrations/discord${query}`);
  mocks.search = new URLSearchParams(query);
  getConfig = () => Response.json({ config: null });
  await render();
  getConfig = () => Response.json({ config: CONNECTED });
  fetchMock.mockImplementationOnce(async () => saveResponse());
  await click('保存する');
  expect(window.location.pathname + window.location.search).toBe(
    `/integrations/discord${expected}`
  );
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
  // ページには手順の説明にも同じ文言があるので、ボタンだけを見る
  expect([...container.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
    '再読み込み',
  ]);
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
  expect(container.textContent).toContain('Botをサーバーに追加');
  expect(container.textContent).not.toContain('再読み込み');
});

it('回帰: 登録解除の失敗は、idToken の更新で読み直さないので消えない', async () => {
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
  ).toHaveLength(1);
  expect(container.textContent).toContain('解除に失敗しました');
});
