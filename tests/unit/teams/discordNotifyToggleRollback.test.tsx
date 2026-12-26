import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/* Discord 連携の「通知タイミング」6 トグルの即時保存（docs/変更仕様/instant-save-rollback.md） */

const TOGGLES = [
  ['タスク作成時に通知', 'notifyOnTaskCreate'],
  ['タスク変更時に通知', 'notifyOnTaskUpdate'],
  ['コラボ調整の作成時に通知', 'notifyOnCollabCreate'],
  ['コラボ調整への回答時に通知', 'notifyOnCollabResponse'],
  ['スケジュール開始1時間前に通知', 'notifyBefore1h'],
  ['スケジュール開始15分前に通知', 'notifyBefore15min'],
] as const;
const [TASK_CREATE, TASK_UPDATE] = TOGGLES.map(([label]) => label);
const ALL_ON = Object.fromEntries(TOGGLES.map(([, key]) => [key, true]));
const CONNECTED = { webhookUrl: '', guildId: 'g1', channelId: 'c1', ...ALL_ON };
const SAVE_ERROR = '保存に失敗しました。もう一度お試しください。';

const mocks = vi.hoisted(() => ({
  // 描画ごとに作り直すと、searchParams に依存する effect が回り続ける
  search: new URLSearchParams(),
  toast: { success: vi.fn(), error: vi.fn() },
  save: vi.fn(),
  auth: { idToken: 'token' },
}));

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) => selector(mocks.auth),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => mocks.search }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/repositories/teams', () => ({ updateDiscordSettings: mocks.save }));
vi.mock('@/components/team/DiscordBriefSettings', () => ({ DiscordBriefSettings: () => null }));

import { DiscordSettingsSection } from '@/components/team/DiscordSettingsSection';

let container: HTMLDivElement;
let root: Root;

const render = async (config: object | null) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ config }))
  );
  await act(async () => root.render(<DiscordSettingsSection teamId="t1" isMember={true} />));
};
const switches = () => [...container.querySelectorAll('[role="switch"]')];
const getSwitch = (label: string) =>
  defined(
    [...container.querySelectorAll('label')]
      .find((l) => l.textContent === label)
      ?.querySelector<HTMLElement>('[role="switch"]')
  );
const checked = (label: string) => getSwitch(label).getAttribute('aria-checked');
const toggle = (label: string) => act(async () => getSwitch(label).click());

/** 応答を保留した保存。返した関数で応答を返す */
function holdSave() {
  let resolve!: () => void;
  let reject!: (err: Error) => void;
  mocks.save.mockImplementationOnce(
    () =>
      new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
      })
  );
  return {
    succeed: () => act(async () => resolve()),
    fail: () => act(async () => reject(new Error('unavailable'))),
  };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  mocks.save.mockReset().mockResolvedValue(undefined);
  mocks.toast.error.mockClear();
  mocks.auth.idToken = 'token';
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('AC-1: 保存に成功すると、切り替えた表示のまま 6 値を 1 回で保存し、エラーを出さない', async () => {
  await render(CONNECTED);
  await toggle(TASK_CREATE);
  expect(checked(TASK_CREATE)).toBe('false');
  expect(mocks.save).toHaveBeenCalledOnce();
  expect(mocks.save).toHaveBeenCalledWith({
    teamId: 't1',
    webhookUrl: '',
    ...ALL_ON,
    notifyOnTaskCreate: false,
  });
  expect(mocks.toast.error).not.toHaveBeenCalled();
});

it.each(TOGGLES)(
  'AC-2: 「%s」の保存に失敗すると、そのトグルだけを戻してエラーを出す',
  async (label, key) => {
    const save = holdSave();
    await render(CONNECTED);
    await toggle(label);
    expect(checked(label)).toBe('false');
    await save.fail();
    expect(TOGGLES.map(([l]) => checked(l))).toEqual(TOGGLES.map(() => 'true'));
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ ...ALL_ON, [key]: false }));
    expect(mocks.toast.error).toHaveBeenCalledOnce();
    expect(mocks.toast.error).toHaveBeenCalledWith(SAVE_ERROR);
  }
);

it('AC-3: 保存の応答を待つ間は 6 トグルすべてを操作できず、応答の後に操作できる', async () => {
  const save = holdSave();
  await render(CONNECTED);
  await toggle(TASK_CREATE);
  expect(checked(TASK_CREATE)).toBe('false');
  expect(switches().map((s) => s.hasAttribute('data-disabled'))).toEqual(TOGGLES.map(() => true));

  await toggle(TASK_UPDATE);
  expect(checked(TASK_UPDATE)).toBe('true');
  expect(mocks.save).toHaveBeenCalledOnce();

  await save.succeed();
  expect(switches().map((s) => s.hasAttribute('data-disabled'))).toEqual(TOGGLES.map(() => false));
});

it('AC-4: 失敗の後、同じトグルをもう一度切り替えて保存できる', async () => {
  mocks.save.mockRejectedValueOnce(new Error('unavailable'));
  await render(CONNECTED);
  await toggle(TASK_CREATE);
  await toggle(TASK_CREATE);
  expect(checked(TASK_CREATE)).toBe('false');
  expect(mocks.save).toHaveBeenCalledTimes(2);
  expect(mocks.save).toHaveBeenLastCalledWith(
    expect.objectContaining({ ...ALL_ON, notifyOnTaskCreate: false })
  );
});

it('AC-5: 失敗の後、別のトグルの保存には戻した値を送る', async () => {
  mocks.save.mockRejectedValueOnce(new Error('unavailable'));
  await render(CONNECTED);
  await toggle(TASK_CREATE);
  await toggle(TASK_UPDATE);
  expect(mocks.save).toHaveBeenCalledTimes(2);
  expect(mocks.save).toHaveBeenLastCalledWith(
    expect.objectContaining({ ...ALL_ON, notifyOnTaskUpdate: false })
  );
});

it('AC-6: オフのトグルをオンにする保存に失敗すると、オフに戻す', async () => {
  const label = 'スケジュール開始1時間前に通知';
  const save = holdSave();
  await render({ ...CONNECTED, notifyBefore1h: false });
  await toggle(label);
  expect(checked(label)).toBe('true');
  await save.fail();
  expect(checked(label)).toBe('false');
});

it('AC-7: 未接続の Webhook フォームのトグルは、切り替えても保存しない', async () => {
  await render(null);
  await toggle(TASK_CREATE);
  expect(checked(TASK_CREATE)).toBe('false');
  expect(mocks.save).not.toHaveBeenCalled();
});

it.each(['解除の前', '解除の応答待ちの間'])(
  '回帰: %sに始めた保存が登録解除の後に失敗しても、解除で戻した初期値を変えない',
  async (timing) => {
    vi.stubGlobal('confirm', () => true);
    const save = holdSave();
    await render({ ...CONNECTED, notifyOnTaskCreate: false });
    let finishDisconnect!: (res: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (finishDisconnect = resolve)))
    );
    const disconnect = () =>
      act(async () =>
        defined(
          [...container.querySelectorAll('button')].find((b) => b.textContent === '登録を解除する')
        ).click()
      );

    if (timing === '解除の前') {
      await toggle(TASK_CREATE);
      await disconnect();
    } else {
      await disconnect();
      await toggle(TASK_CREATE);
    }
    expect(mocks.save).toHaveBeenCalledOnce();
    await act(async () => finishDisconnect(Response.json({})));
    expect(container.textContent).not.toContain('Discord Bot 接続済み');

    await save.fail();
    expect(TOGGLES.map(([l]) => checked(l))).toEqual(TOGGLES.map(() => 'true'));
    expect(mocks.toast.error).toHaveBeenCalledWith(SAVE_ERROR);
  }
);

/** ID トークンの更新で始まる設定の読み直し。返した関数で応答を返す */
async function refetch() {
  let respond!: (res: Response) => void;
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>((resolve) => (respond = resolve)))
  );
  mocks.auth.idToken += '+';
  await act(async () => root.render(<DiscordSettingsSection teamId="t1" isMember={true} />));
  return (config: object | null) => act(async () => respond(Response.json({ config })));
}
const click = (text: string) =>
  act(async () =>
    defined([...container.querySelectorAll('button')].find((b) => b.textContent === text)).click()
  );

it.each([
  ['設定が無くなった', null],
  ['オンが入った', CONNECTED],
])('#785: 保存中の読み直しで%sら、保存に失敗しても読み直した値のままにする', async (_, config) => {
  const save = holdSave();
  await render({ ...CONNECTED, notifyOnTaskCreate: false });
  await toggle(TASK_CREATE);
  const respond = await refetch();
  await respond(config);
  await save.fail();
  expect(TOGGLES.map(([l]) => checked(l))).toEqual(TOGGLES.map(() => 'true'));
  expect(mocks.toast.error).toHaveBeenCalledWith(SAVE_ERROR);
});

it('#785: 保存中の読み直しが失敗したら、保存の失敗で切り替える前の値に戻す', async () => {
  const save = holdSave();
  await render(CONNECTED);
  await toggle(TASK_CREATE);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({}, { status: 500 }))
  );
  mocks.auth.idToken += '+';
  await act(async () => root.render(<DiscordSettingsSection teamId="t1" isMember={true} />));
  await save.fail();
  expect(checked(TASK_CREATE)).toBe('true');
});

it('#785: 保存中に通知チャンネルの変更後の読み直しで設定が無くなったら、保存に失敗しても初期値のままにする', async () => {
  const save = holdSave();
  await render({ ...CONNECTED, notifyOnTaskCreate: false });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json(
        url.startsWith('/api/discord/guild-channels')
          ? { channels: [{ id: 'c2', name: '雑談' }] }
          : { config: null }
      )
    )
  );
  await click('通知チャンネルを変更する');
  await toggle(TASK_CREATE);
  await click('保存する');
  expect(container.textContent).not.toContain('Discord Bot 接続済み');
  await save.fail();
  expect(TOGGLES.map(([l]) => checked(l))).toEqual(TOGGLES.map(() => 'true'));
});

/** 自分が作成時を、別のメンバーが変更時をオフにした後の、保存済みの設定 */
const BOTH_SAVED = { ...CONNECTED, notifyOnTaskCreate: false, notifyOnTaskUpdate: false };

it.each([
  ['保存前の値', CONNECTED],
  ['別のメンバーの変更も入った値', BOTH_SAVED],
])(
  '#784: 保存中の読み直しが%sを返したら、保存に成功した後に読み直した値を表示する',
  async (_, config) => {
    const save = holdSave();
    await render(CONNECTED);
    await toggle(TASK_CREATE);
    const respond = await refetch();
    await respond(config);
    expect(checked(TASK_CREATE)).toBe('false');
    await save.succeed();
    // 読み直しを待つ間も、保存した値を表示する
    expect(checked(TASK_CREATE)).toBe('false');
    await respond(BOTH_SAVED);
    expect([checked(TASK_CREATE), checked(TASK_UPDATE)]).toEqual(['false', 'false']);
  }
);

it.each(['保存の前', '保存中'])(
  '#784: %sに始まった読み直しが保存の成功の後に終わったら、もう一度読み直した値を表示する',
  async (timing) => {
    const save = holdSave();
    await render(CONNECTED);
    let respond!: Awaited<ReturnType<typeof refetch>>;
    if (timing === '保存の前') respond = await refetch();
    await toggle(TASK_CREATE);
    if (timing === '保存中') respond = await refetch();
    await save.succeed();
    await respond(CONNECTED);
    expect(checked(TASK_CREATE)).toBe('false');
    await respond(BOTH_SAVED);
    expect([checked(TASK_CREATE), checked(TASK_UPDATE)]).toEqual(['false', 'false']);
  }
);

it('#784: 保存の後の読み直しが失敗しても、保存の失敗として扱わない', async () => {
  const save = holdSave();
  await render(CONNECTED);
  await toggle(TASK_CREATE);
  const respond = await refetch();
  await respond(CONNECTED);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({}, { status: 500 }))
  );
  await save.succeed();
  expect(checked(TASK_CREATE)).toBe('false');
  expect(container.textContent).toContain('設定の読み込みに失敗しました');
  expect(mocks.toast.error).not.toHaveBeenCalled();
});

it('#784: 読み直しと重ならない保存では、読み直さない', async () => {
  await render(CONNECTED);
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  await toggle(TASK_CREATE);
  expect(checked(TASK_CREATE)).toBe('false');
  expect(fetchMock).not.toHaveBeenCalled();
});

it('#784: 保存の後に始まった読み直しは、取得した値を表示する', async () => {
  await render(CONNECTED);
  await toggle(TASK_CREATE);
  const respond = await refetch();
  await respond({ ...CONNECTED, notifyOnTaskUpdate: false });
  expect(checked(TASK_CREATE)).toBe('true');
  expect(checked(TASK_UPDATE)).toBe('false');
});

it('登録解除の後に保存が成功しても、未接続のフォームの初期値を変えない', async () => {
  vi.stubGlobal('confirm', () => true);
  const save = holdSave();
  await render(CONNECTED);
  await toggle(TASK_CREATE);
  await click('登録を解除する');
  await save.succeed();
  expect(TOGGLES.map(([l]) => checked(l))).toEqual(TOGGLES.map(() => 'true'));
});
