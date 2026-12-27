import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  briefSaved: () => {},
}));

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) => selector(mocks.auth),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => mocks.search }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/repositories/teams', () => ({ updateDiscordSettings: mocks.save }));
vi.mock('@/components/team/DiscordBriefSettings', () => ({
  DiscordBriefSettings: ({ onSaved }: { onSaved: () => void }) => {
    mocks.briefSaved = onSaved;
    return null;
  },
}));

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
  mocks.search = new URLSearchParams();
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

const click = (text: string) =>
  act(async () =>
    defined([...container.querySelectorAll('button')].find((b) => b.textContent === text)).click()
  );

it('登録解除の後に保存が成功しても、未接続のフォームの初期値を変えない', async () => {
  vi.stubGlobal('confirm', () => true);
  const save = holdSave();
  await render(CONNECTED);
  await toggle(TASK_CREATE);
  await click('登録を解除する');
  await save.succeed();
  expect(TOGGLES.map(([l]) => checked(l))).toEqual(TOGGLES.map(() => 'true'));
});

/* 設定の読み込みと、保存・登録解除・idToken の更新の順序（#784 #785） */

type Config = object | null;

/** 設定の取得を始まった順に溜める。reads[i] に設定を渡すと応答し、'error' を渡すと失敗する */
function holdReads() {
  const reads: ((config: Config | 'error') => Promise<void>)[] = [];
  vi.stubGlobal('confirm', () => true);
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      if (url.startsWith('/api/discord/guild-channels')) {
        return Promise.resolve(Response.json({ channels: [{ id: 'c2', name: '雑談' }] }));
      }
      if (!url.startsWith('/api/discord/get-config')) return Promise.resolve(Response.json({}));
      return new Promise<Response>((resolve) => {
        reads.push((config) =>
          act(async () =>
            resolve(
              config === 'error' ? Response.json({}, { status: 500 }) : Response.json({ config })
            )
          )
        );
      });
    })
  );
  return reads;
}
const refreshToken = async () => {
  mocks.auth.idToken += '+';
  await act(async () => root.render(<DiscordSettingsSection teamId="t1" isMember={true} />));
};
/** 操作の後の読み直しを始める */
const RELOAD = {
  通知チャンネルの変更: async () => {
    await click('通知チャンネルを変更する');
    await click('保存する');
  },
  スレッド設定の保存: () => act(async () => mocks.briefSaved()),
};
const RELOADS = Object.keys(RELOAD) as (keyof typeof RELOAD)[];
const connected = () => container.textContent.includes('Discord Bot 接続済み');
const urlInput = () => defined(container.querySelector<HTMLInputElement>('input[type="url"]'));
const typeUrl = () =>
  act(async () => {
    const input = urlInput();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
      input,
      'https://x'
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const LOAD_ERROR = '設定の読み込みに失敗しました';

describe('idToken が更新されたとき（AC-10・AC-11）', () => {
  it.each(['成功', '失敗'])(
    '保存中に更新されても設定を読み直さず、保存の%sに合わせて表示する',
    async (result) => {
      const save = holdSave();
      await render(CONNECTED);
      const reads = holdReads();
      await toggle(TASK_CREATE);
      await refreshToken();
      expect(reads).toHaveLength(0);
      await (result === '成功' ? save.succeed() : save.fail());
      expect(checked(TASK_CREATE)).toBe(result === '成功' ? 'false' : 'true');
      expect(checked(TASK_UPDATE)).toBe('true');
    }
  );

  it('未接続の Webhook フォームの入力を消さない', async () => {
    await render(null);
    await typeUrl();
    const reads = holdReads();
    await refreshToken();
    expect(reads).toHaveLength(0);
    expect(urlInput().value).toBe('https://x');
  });

  it('最初の読み込みの途中なら、新しい idToken で読み直した設定を表示する', async () => {
    const reads = holdReads();
    await refreshToken();
    await refreshToken();
    expect(reads).toHaveLength(2);
    await defined(reads[0])('error');
    expect(container.textContent).toContain('読み込み中...');
    await defined(reads[1])(CONNECTED);
    expect(connected()).toBe(true);
    expect(container.textContent).not.toContain(LOAD_ERROR);
  });

  it('最初の読み込みに失敗していたら読み直し、成功した後は読み直さない', async () => {
    const reads = holdReads();
    await refreshToken();
    await defined(reads[0])('error');
    expect(container.textContent).toContain(LOAD_ERROR);
    await refreshToken();
    await defined(reads[1])({ ...CONNECTED, notifyOnTaskUpdate: false });
    expect(container.textContent).not.toContain(LOAD_ERROR);
    expect([checked(TASK_CREATE), checked(TASK_UPDATE)]).toEqual(['true', 'false']);
    await refreshToken();
    expect(reads).toHaveLength(2);
  });
});

describe.each(RELOADS)('%sの後の読み直し（AC-11・AC-12）', (source) => {
  it.each([
    ['保存の前', '保存中'],
    ['保存の前', '保存の後'],
    ['保存中', '保存中'],
    ['保存中', '保存の後'],
  ])('%sに始まり%sに届いても、保存した値を残し、次の保存でも送る', async (start, end) => {
    const save = holdSave();
    await render({ ...CONNECTED, channelName: '総合' });
    const reads = holdReads();
    if (start === '保存の前') await RELOAD[source]();
    await toggle(TASK_CREATE);
    if (start === '保存中') await RELOAD[source]();
    const respond = () => defined(reads[0])({ ...CONNECTED, channelName: '雑談' });
    if (end === '保存中') await respond();
    await save.succeed();
    if (end === '保存の後') await respond();
    expect(checked(TASK_CREATE)).toBe('false');
    expect(container.textContent).toContain('#雑談');
    await toggle(TASK_UPDATE);
    expect(mocks.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ notifyOnTaskCreate: false, notifyOnTaskUpdate: false })
    );
  });

  it('保存中に届き、その後に保存が失敗したら、切り替える前の値に戻す', async () => {
    const save = holdSave();
    await render(CONNECTED);
    const reads = holdReads();
    await toggle(TASK_CREATE);
    await RELOAD[source]();
    await defined(reads[0])({ ...CONNECTED, notifyOnTaskCreate: false });
    await save.fail();
    expect(checked(TASK_CREATE)).toBe('true');
  });

  it('失敗したら次の idToken の更新で読み直し、その間に保存した値を残す', async () => {
    const save = holdSave();
    await render({ ...CONNECTED, channelName: '総合' });
    const reads = holdReads();
    await RELOAD[source]();
    await defined(reads[0])('error');
    expect(container.textContent).toContain(LOAD_ERROR);
    await refreshToken();
    await toggle(TASK_CREATE);
    await save.succeed();
    await defined(reads[1])({ ...CONNECTED, channelName: '雑談' });
    expect(container.textContent).not.toContain(LOAD_ERROR);
    expect(container.textContent).toContain('#雑談');
    expect(checked(TASK_CREATE)).toBe('false');
  });

  it.each([
    ['解除前の設定', CONNECTED],
    ['設定なし', null],
  ])(
    '待つ間に登録を解除したら、%sが届いても未接続のまま Webhook フォームの入力も消さない',
    async (_, config) => {
      await render(CONNECTED);
      const reads = holdReads();
      await RELOAD[source]();
      await click('登録を解除する');
      await typeUrl();
      await defined(reads[0])(config);
      expect(connected()).toBe(false);
      expect(urlInput().value).toBe('https://x');
    }
  );

  it('失敗した後の読み直しを待つ間に登録を解除したら、未接続のまま Webhook フォームの入力も消さない', async () => {
    await render(CONNECTED);
    const reads = holdReads();
    await RELOAD[source]();
    await defined(reads[0])('error');
    await refreshToken();
    await click('登録を解除する');
    await typeUrl();
    await defined(reads[1])(CONNECTED);
    expect(connected()).toBe(false);
    expect(urlInput().value).toBe('https://x');
  });
});

it.each(['先', '後'])(
  '読み直しが 2 つ重なり、先に始まったほうが%sに失敗しても、後のほうが成功したらエラーを残さない',
  async (order) => {
    await render({ ...CONNECTED, channelName: '総合' });
    const reads = holdReads();
    await RELOAD['スレッド設定の保存']();
    await RELOAD['通知チャンネルの変更']();
    if (order === '先') await defined(reads[0])('error');
    await defined(reads[1])({ ...CONNECTED, channelName: '雑談' });
    if (order === '後') await defined(reads[0])('error');
    expect(container.textContent).not.toContain(LOAD_ERROR);
    expect(container.textContent).toContain('#雑談');
  }
);

it('先に始まった読み直しが後から届いても、変更した通知チャンネル名を古い名前に戻さない', async () => {
  await render({ ...CONNECTED, channelName: '総合' });
  const reads = holdReads();
  await RELOAD['スレッド設定の保存']();
  await RELOAD['通知チャンネルの変更']();
  await defined(reads[1])({ ...CONNECTED, channelName: '雑談' });
  await defined(reads[0])({ ...CONNECTED, channelName: '総合' });
  expect(container.textContent).toContain('#雑談');
});

it.each(['応答待ち', '完了後'])(
  '登録解除の%sに読み直しが失敗しても、未接続の画面に読み込みのエラーを残さない',
  async (timing) => {
    await render(CONNECTED);
    const reads = holdReads();
    await RELOAD['スレッド設定の保存']();
    let finishDisconnect!: (res: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => (finishDisconnect = resolve)))
    );
    await click('登録を解除する');
    if (timing === '応答待ち') await defined(reads[0])('error');
    await act(async () => finishDisconnect(Response.json({})));
    if (timing === '完了後') await defined(reads[0])('error');
    expect(connected()).toBe(false);
    expect(container.textContent).not.toContain(LOAD_ERROR);
  }
);

it.each(RELOADS)(
  '%sの応答待ちに登録を解除したら、その後の読み直しが Webhook フォームの入力を消さない',
  async (source) => {
    await render(CONNECTED);
    const reads = holdReads();
    let finishSave!: () => void;
    if (source === '通知チャンネルの変更') {
      await click('通知チャンネルを変更する');
      const respond = fetch;
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string) =>
          url === '/api/discord/update-channel'
            ? new Promise<Response>((resolve) => (finishSave = () => resolve(Response.json({}))))
            : respond(url)
        )
      );
      await click('保存する');
    } else {
      finishSave = mocks.briefSaved;
    }
    await click(source === '通知チャンネルの変更' ? 'キャンセル' : '登録を解除する');
    if (source === '通知チャンネルの変更') await click('登録を解除する');
    await typeUrl();
    await act(async () => finishSave());
    await reads[0]?.(null);
    expect(connected()).toBe(false);
    expect(urlInput().value).toBe('https://x');
  }
);

it('失敗の後の読み直しを待つ間に始めた読み直しも失敗したら、エラーを残し、次の idToken の更新で新しい値にする', async () => {
  await render({ ...CONNECTED, channelName: '総合' });
  const reads = holdReads();
  await RELOAD['スレッド設定の保存']();
  await defined(reads[0])('error');
  await refreshToken();
  await RELOAD['通知チャンネルの変更']();
  await defined(reads[2])('error');
  await defined(reads[1])({ ...CONNECTED, channelName: '総合' });
  expect(container.textContent).toContain(LOAD_ERROR);
  await refreshToken();
  await defined(reads[3])({ ...CONNECTED, channelName: '雑談' });
  expect(container.textContent).not.toContain(LOAD_ERROR);
  expect(container.textContent).toContain('#雑談');
});

it('後に始まった読み直しだけが失敗したら、先に始まった読み直しの値を表示し、エラーを残して次の idToken の更新で読み直す', async () => {
  await render({ ...CONNECTED, channelName: '総合' });
  const reads = holdReads();
  await RELOAD['通知チャンネルの変更']();
  await RELOAD['スレッド設定の保存']();
  await defined(reads[1])('error');
  await defined(reads[0])({ ...CONNECTED, channelName: '雑談' });
  expect(container.textContent).toContain('#雑談');
  expect(container.textContent).toContain(LOAD_ERROR);
  await refreshToken();
  expect(reads).toHaveLength(3);
});

it('#785: 保存中に通知チャンネルの変更後の読み直しで設定が無くなったら、保存に失敗しても初期値のままにする', async () => {
  const save = holdSave();
  await render({ ...CONNECTED, notifyOnTaskCreate: false });
  const reads = holdReads();
  await toggle(TASK_CREATE);
  await RELOAD['通知チャンネルの変更']();
  await defined(reads[0])(null);
  expect(connected()).toBe(false);
  await save.fail();
  expect(TOGGLES.map(([l]) => checked(l))).toEqual(TOGGLES.map(() => 'true'));
});

it('スレッド設定の保存後の読み直しで未接続になったら、Webhook フォームに保存済みの値を表示する', async () => {
  await render(CONNECTED);
  const reads = holdReads();
  await RELOAD['スレッド設定の保存']();
  await defined(reads[0])({ webhookUrl: 'https://saved', ...ALL_ON, notifyOnTaskCreate: false });
  expect(connected()).toBe(false);
  expect(urlInput().value).toBe('https://saved');
  expect(checked(TASK_CREATE)).toBe('false');
});

it('Bot の接続から戻ったときは、設定を 1 回だけ読み込む', async () => {
  mocks.search = new URLSearchParams('discord=connected');
  const reads = holdReads();
  await act(async () => root.render(<DiscordSettingsSection teamId="t1" isMember={true} />));
  expect(reads).toHaveLength(1);
  await defined(reads[0])(CONNECTED);
  expect(connected()).toBe(true);
});
