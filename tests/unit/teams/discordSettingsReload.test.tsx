import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/* Discord 連携の設定画面の、設定を読み込む契機と、重なる操作の停止（IN-001-1・IN-001-2） */

const TASK_CREATE = 'タスク作成時に通知';
const SAVE_ERROR = '保存に失敗しました。もう一度お試しください。';
const LOAD_ERROR = '設定の読み込みに失敗しました';
const LIST_ERROR = 'チャンネル一覧の取得に失敗しました';
const CONNECTED_TEXT = 'Discord Bot 接続済み';
const CONNECTED = {
  guildId: 'g1',
  channelId: 'c1',
  channelName: 'お知らせ',
  notifyOnTaskCreate: true,
  notifyOnTaskUpdate: true,
  notifyOnCollabCreate: true,
  notifyOnCollabResponse: true,
  notifyBefore1h: true,
  notifyBefore15min: true,
  briefThreadsEnabled: true,
  digestEnabled: true,
  digestTime: '09:00',
};
const CHANNELS = [
  { id: 'c1', name: 'お知らせ' },
  { id: 'c2', name: '雑談' },
];

const mocks = vi.hoisted(() => {
  const user = (uid: string) => ({ uid, getIdToken: vi.fn(async () => `token-${uid}`) });
  return {
    user,
    // 描画ごとに作り直すと、searchParams・currentUser に依存する effect が回り続ける
    search: new URLSearchParams(),
    toast: { success: vi.fn(), error: vi.fn() },
    save: vi.fn(),
    auth: {
      idToken: null as string | null,
      currentUser: user('u1'),
      currentTeam: { id: 't1' },
      members: [{ userId: 'u1', role: 'member' }],
    },
  };
});

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) => selector(mocks.auth),
}));
vi.mock('@/components/layout/TopBar', () => ({ TopBar: () => null }));
vi.mock('next/navigation', () => ({ useSearchParams: () => mocks.search }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/repositories/teams', () => ({ updateDiscordSettings: mocks.save }));

import DiscordIntegrationPage from '@/app/(protected)/integrations/discord/page';

type Handler = () => Response | Promise<Response>;

let container: HTMLDivElement;
let root: Root;
// API（/api/discord/ より後ろの名前）ごとの応答。テストの途中で差し替える
let api: Partial<Record<string, Handler>>;

const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
  const name = defined(url.split('?')[0]).replace('/api/discord/', '');
  return api[name]?.() ?? Response.json({});
});
const calls = (name: string) =>
  fetchMock.mock.calls.filter(([url]) => url.startsWith(`/api/discord/${name}`));

const httpError = () => Response.json({ error: 'internal' }, { status: 500 });
const configIs = (config: object | null) => () => Response.json({ config });

const render = () => act(async () => root.render(<DiscordIntegrationPage />));
/** ID トークンの更新 */
const refresh = () => {
  mocks.auth.idToken = `${mocks.auth.idToken}+`;
  return render();
};

const text = () => container.textContent;
const findButton = (label: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === label);
const button = (label: string) => defined(findButton(label));
const click = (label: string) => act(async () => button(label).click());
const getSwitch = (label: string) =>
  defined(
    [...container.querySelectorAll('label')]
      .find((l) => l.textContent === label)
      ?.querySelector<HTMLElement>('[role="switch"]')
  );
const toggle = (label: string) => act(async () => getSwitch(label).click());
const checked = (label: string) => getSwitch(label).getAttribute('aria-checked');
const notifySwitches = () =>
  [...container.querySelectorAll('[role="switch"]')].slice(-6) as HTMLElement[];
const selects = () => [...container.querySelectorAll('select')];
const choose = (index: number, value: string) =>
  act(async () => {
    const select = defined(selects()[index]);
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });

/** 応答を保留する */
function hold<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {
    promise,
    resolve: (value: T) => act(async () => resolve(value)),
    reject: () => act(async () => reject(new Error('unavailable'))),
  };
}
function holdSave() {
  const held = hold<void>();
  mocks.save.mockImplementationOnce(() => held.promise);
  return held;
}
function holdApi(name: string) {
  const held = hold<Response>();
  api[name] = () => held.promise;
  return held;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('confirm', () => true);
  fetchMock.mockClear();
  mocks.save.mockReset().mockResolvedValue(undefined);
  mocks.toast.success.mockClear();
  mocks.toast.error.mockClear();
  mocks.search = new URLSearchParams();
  mocks.auth.idToken = 'token';
  mocks.auth.currentUser = mocks.user('u1');
  mocks.auth.currentTeam = { id: 't1' };
  mocks.auth.members = [{ userId: 'u1', role: 'member' }];
  api = {
    'get-config': configIs(CONNECTED),
    'guild-channels': () => Response.json({ channels: CHANNELS }),
    'pending-channels': () => Response.json({ guildId: 'g1', channels: CHANNELS }),
  };
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('AC-1: ID トークンが更新されても、設定を読み直さない', async () => {
  await render();
  const before = text();
  await refresh();
  expect(calls('get-config')).toHaveLength(1);
  expect(text()).toBe(before);
});

it('AC-2: 保存の応答待ちに ID トークンが更新されても、保存した値のまま', async () => {
  await render();
  const save = holdSave();
  await toggle(TASK_CREATE);
  await refresh();
  await save.resolve();
  expect(checked(TASK_CREATE)).toBe('false');
  expect(calls('get-config')).toHaveLength(1);
  expect(mocks.toast.error).not.toHaveBeenCalled();
});

it.each([
  ['null', null],
  ['オンの設定', CONNECTED],
])(
  'AC-3: 保存の応答待ちに ID トークンが更新され（読み直せば %s）、保存に失敗すると元に戻る',
  async (_, next) => {
    api['get-config'] = configIs({ ...CONNECTED, notifyOnTaskCreate: false });
    await render();
    const save = holdSave();
    await toggle(TASK_CREATE);
    api['get-config'] = configIs(next);
    await refresh();
    await save.reject();
    expect(calls('get-config')).toHaveLength(1);
    expect(text()).toContain(CONNECTED_TEXT);
    expect(checked(TASK_CREATE)).toBe('false');
    expect(mocks.toast.error).toHaveBeenCalledExactlyOnceWith(SAVE_ERROR);
  }
);

it('AC-4: Bot 招待後に選んだチャンネルは、ID トークンの更新で先頭に戻らない', async () => {
  mocks.search = new URLSearchParams('discord=channel-select&nonce=n1');
  api['get-config'] = configIs(null);
  await render();
  await choose(0, 'c2');
  await refresh();
  expect(defined(selects()[0]).value).toBe('c2');
  expect(calls('pending-channels')).toHaveLength(1);
});

it.each(['discord=cancelled', 'discord=error&reason=already-linked'])(
  'AC-5: %s の toast は、ID トークンが更新されても 1 回だけ',
  async (query) => {
    mocks.search = new URLSearchParams(query);
    await render();
    await refresh();
    expect(mocks.toast.error).toHaveBeenCalledOnce();
  }
);

it('AC-6: idToken が入る前でも currentUser のトークンで 1 回だけ読み込む', async () => {
  mocks.auth.idToken = null;
  await render();
  mocks.auth.idToken = 'token';
  await render();
  expect(calls('get-config')).toHaveLength(1);
  expect(defined(calls('get-config')[0])[1]).toEqual({
    headers: { Authorization: 'Bearer token-u1' },
  });
  expect(text()).toContain(CONNECTED_TEXT);
});

it.each([
  ['チーム', 't2', 'u1'],
  ['ユーザー', 't1', 'u2'],
])('AC-7: %sが替わると、読み込み中を出して読み直す', async (_, teamId, uid) => {
  await render();
  const next = holdApi('get-config');
  mocks.auth.currentTeam = { id: teamId };
  mocks.auth.currentUser = mocks.user(uid);
  mocks.auth.members = [{ userId: uid, role: 'member' }];
  await render();
  expect(text()).toContain('読み込み中...');
  expect(text()).not.toContain(CONNECTED_TEXT);
  expect(calls('get-config')).toHaveLength(2);
  expect(defined(calls('get-config')[1])).toEqual([
    `/api/discord/get-config?teamId=${teamId}`,
    { headers: { Authorization: `Bearer token-${uid}` } },
  ]);
  await next.resolve(Response.json({ config: CONNECTED }));
});

it('AC-8: スタッフには設定を出さず読み込まない。メンバーになると 1 回読み込む', async () => {
  mocks.auth.members = [{ userId: 'u1', role: 'staff' }];
  await render();
  expect(text()).not.toContain('読み込み中...');
  expect(text()).not.toContain(CONNECTED_TEXT);
  expect(calls('get-config')).toHaveLength(0);

  mocks.auth.members = [{ userId: 'u1', role: 'member' }];
  await render();
  expect(calls('get-config')).toHaveLength(1);
  expect(text()).toContain(CONNECTED_TEXT);
});

it('AC-9: 通知チャンネルの変更は、読み直さずに表示へ反映する', async () => {
  api['get-config'] = configIs({ ...CONNECTED, notifyBefore1h: false });
  await render();
  const toggles = () => notifySwitches().map((s) => s.getAttribute('aria-checked'));
  const before = toggles();
  await click('通知チャンネルを変更する');
  await choose(0, 'c2');
  await click('保存する');
  expect(text()).toContain('通知チャンネル: #雑談');
  expect(calls('get-config')).toHaveLength(1);
  expect(toggles()).toEqual(before);
  await click('通知チャンネルを変更する');
  expect(defined(selects()[0]).value).toBe('c2');
});

it('AC-10: 通知チャンネルの変更の後にトグルの保存が失敗すると、元に戻る', async () => {
  api['get-config'] = configIs({ ...CONNECTED, notifyOnTaskCreate: false });
  await render();
  const save = holdSave();
  await toggle(TASK_CREATE);
  api['get-config'] = configIs(null);
  await click('通知チャンネルを変更する');
  await choose(0, 'c2');
  await click('保存する');
  await save.reject();
  expect(text()).toContain(CONNECTED_TEXT);
  expect(checked(TASK_CREATE)).toBe('false');
  expect(mocks.toast.error).toHaveBeenCalledExactlyOnceWith(SAVE_ERROR);
});

it('AC-11: 通知チャンネルの変更の失敗は文言を出し、名前を変えず、読み直さない', async () => {
  api['update-channel'] = () =>
    Response.json({ error: 'Discord Bot が接続されていません' }, { status: 400 });
  await render();
  await click('通知チャンネルを変更する');
  await choose(0, 'c2');
  await click('保存する');
  expect(text()).toContain('Discord Bot が接続されていません');
  expect(text()).toContain('通知チャンネル: #お知らせ');
  expect(calls('get-config')).toHaveLength(1);
});

it('IN-011-1: スレッドとダイジェストの保存の失敗は文言を出し、「保存しました」を出さない', async () => {
  api['update-brief-settings'] = () =>
    Response.json({ error: 'Discord Bot が接続されていません' }, { status: 400 });
  await render();
  await click('保存する');
  expect(text()).toContain('Discord Bot が接続されていません');
  expect(text()).not.toContain('保存しました');
});

it('AC-12: スレッドとダイジェストの保存の後も「保存しました」と選んだ値が残る', async () => {
  await render();
  await choose(0, 'c2');
  await choose(2, '21:00');
  await click('保存する');
  expect(text()).toContain('保存しました');
  expect(selects().map((s) => s.value)).toEqual(['c2', '', '21:00']);
  expect(calls('get-config')).toHaveLength(1);
});

it('AC-13: 保存していないダイジェストの時刻は、通知チャンネルの変更の後も残る', async () => {
  await render();
  await choose(2, '21:00');
  await click('通知チャンネルを変更する');
  await choose(0, 'c2');
  await click('保存する');
  expect(selects().at(-1)?.value).toBe('21:00');
});

it.each(['成功', '失敗'])(
  'AC-14: トグルの保存中は解除できず、%sの後に解除できる',
  async (result) => {
    await render();
    const save = holdSave();
    await toggle(TASK_CREATE);
    expect(button('登録を解除する').disabled).toBe(true);
    await (result === '成功' ? save.resolve() : save.reject());
    expect(button('登録を解除する').disabled).toBe(false);
  }
);

it.each(['成功', '失敗'])('AC-15: 解除の応答待ちは操作できない（%s）', async (result) => {
  await render();
  const disconnect = holdApi('disconnect-guild');
  await click('登録を解除する');
  expect(notifySwitches().map((s) => s.hasAttribute('data-disabled'))).toEqual(Array(6).fill(true));
  expect(button('通知チャンネルを変更する').disabled).toBe(true);
  expect(button('登録を解除する').disabled).toBe(true);

  await disconnect.resolve(result === '成功' ? Response.json({}) : httpError());
  if (result === '成功') {
    expect([...container.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      '🎮Botをサーバーに追加',
    ]);
  } else {
    expect(text()).toContain(CONNECTED_TEXT);
    expect(text()).toContain('解除に失敗しました');
    expect(notifySwitches().map((s) => s.hasAttribute('data-disabled'))).toEqual(
      Array(6).fill(false)
    );
    expect(button('通知チャンネルを変更する').disabled).toBe(false);
    expect(button('登録を解除する').disabled).toBe(false);
  }
});

it('AC-16: チャンネル一覧の取得中は解除できない', async () => {
  await render();
  const list = holdApi('guild-channels');
  await click('通知チャンネルを変更する');
  expect(button('登録を解除する').disabled).toBe(true);
  await list.resolve(Response.json({ channels: CHANNELS }));
  expect(text()).toContain('通知チャンネルを変更');
  expect(findButton('キャンセル')).toBeTruthy();
});

it('AC-16: 通知チャンネルの変更の保存中は、キャンセルしても解除できない', async () => {
  await render();
  await click('通知チャンネルを変更する');
  const update = holdApi('update-channel');
  await click('保存する');
  await click('キャンセル');
  expect(button('登録を解除する').disabled).toBe(true);
  await update.resolve(Response.json({}));
  expect(button('登録を解除する').disabled).toBe(false);
});

it('AC-17: 解除の後に ID トークンが更新されても、未接続のまま', async () => {
  await render();
  await click('登録を解除する');
  await refresh();
  expect(text()).not.toContain(CONNECTED_TEXT);
  expect(calls('get-config')).toHaveLength(1);
});

it('AC-18: 未接続からの Bot 接続は、読み直した値をトグルに反映する', async () => {
  mocks.search = new URLSearchParams('discord=channel-select&nonce=n1');
  api['get-config'] = configIs(null);
  await render();
  api['get-config'] = configIs({ ...CONNECTED, notifyOnTaskCreate: false });
  await click('保存する');
  expect(calls('get-config')).toHaveLength(2);
  expect(text()).toContain(CONNECTED_TEXT);
  expect(notifySwitches().map((s) => s.getAttribute('aria-checked'))).toEqual([
    'false',
    ...Array(5).fill('true'),
  ]);
  expect(text()).not.toContain(LOAD_ERROR);
});

it('AC-20: getIdToken の失敗は、読み込みの失敗として表示する', async () => {
  mocks.auth.currentUser.getIdToken.mockRejectedValue(new Error('network'));
  await render();
  expect(text()).toContain(LOAD_ERROR);
  expect(text()).not.toContain('読み込み中...');
  expect(findButton('再読み込み')).toBeTruthy();
  expect(findButton('🎮Botをサーバーに追加')).toBeUndefined();
  expect(calls('get-config')).toHaveLength(0);
});

it('IN-031 AC-12: 読み込みに失敗した後は、ID トークンが更新されても読み直さない', async () => {
  api['get-config'] = httpError;
  await render();
  await refresh();
  expect(text()).toContain(LOAD_ERROR);
  expect(findButton('再読み込み')).toBeTruthy();
  expect(calls('get-config')).toHaveLength(1);
});

it('AC-21: チャンネル一覧の取得の getIdToken の失敗は、一覧の失敗として表示する', async () => {
  mocks.search = new URLSearchParams('discord=channel-select&nonce=n1');
  mocks.auth.currentUser.getIdToken
    .mockResolvedValueOnce('token-u1')
    .mockRejectedValueOnce(new Error('network'));
  await render();
  expect(text()).toContain(LIST_ERROR);
  expect(text()).not.toContain(LOAD_ERROR);
  expect(calls('pending-channels')).toHaveLength(0);
});
