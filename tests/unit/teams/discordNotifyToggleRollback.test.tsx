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

/* 保存・設定の読み直し・登録解除の順序の組み合わせ（#784 #785）。 */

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
const START_READ = {
  トークンの更新: async () => {
    mocks.auth.idToken += '+';
    await act(async () => root.render(<DiscordSettingsSection teamId="t1" isMember={true} />));
  },
  通知チャンネルの変更: async () => {
    await click('通知チャンネルを変更する');
    await click('保存する');
  },
  スレッド設定の保存: () => act(async () => mocks.briefSaved()),
};
const READS = Object.keys(START_READ) as (keyof typeof START_READ)[];
/** 操作の後の読み直し。6 トグルは変えない */
const RELOADS = ['通知チャンネルの変更', 'スレッド設定の保存'] as const;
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
const SAVED = { ...CONNECTED, notifyOnTaskCreate: false };
const OTHER = { ...CONNECTED, notifyOnTaskUpdate: false };

/** 作成時のトグルの保存をまたいで読み直し、最初の応答を返したところまで進める */
async function readAcrossSave(source: keyof typeof START_READ, first: Config) {
  const save = holdSave();
  await render(CONNECTED);
  const reads = holdReads();
  await START_READ[source]();
  await toggle(TASK_CREATE);
  await save.succeed();
  await defined(reads[0])(first);
  return reads;
}

/** 作成時のトグルの保存中に、読み直しが終わったところまで進める */
async function readDuringSave(config: Config) {
  const save = holdSave();
  await render(CONNECTED);
  const reads = holdReads();
  await toggle(TASK_CREATE);
  await START_READ['トークンの更新']();
  await defined(reads[0])(config);
  return { save, reads };
}

it('保存の後の読み直しを待つ間に登録を解除したら、解除前の設定が届いても未接続のままにする', async () => {
  const { save, reads } = await readDuringSave(CONNECTED);
  await save.succeed();
  await click('登録を解除する');
  await defined(reads[1])(SAVED);
  expect(connected()).toBe(false);
});

it.each(READS)(
  '%sの読み直しが保存をまたいだ後に登録を解除したら、解除前の設定が届いても未接続のままにする',
  async (source) => {
    const reads = await readAcrossSave(source, CONNECTED);
    await click('登録を解除する');
    await defined(reads[1])(SAVED);
    expect(connected()).toBe(false);
  }
);

it.each(['自分', '別のメンバー'])(
  '保存中に%sが登録を解除したら、保存に成功しても Webhook フォームの入力を消さない',
  async (who) => {
    const { save, reads } = await readDuringSave(who === '自分' ? CONNECTED : null);
    if (who === '自分') await click('登録を解除する');
    await typeUrl();
    await save.succeed();
    await reads[1]?.(null);
    expect(urlInput().value).toBe('https://x');
  }
);

it('保存の後の読み直しを待つ間に登録を解除したら、読み直しが Webhook フォームの入力を消さない', async () => {
  const reads = await readAcrossSave('トークンの更新', CONNECTED);
  await click('登録を解除する');
  await typeUrl();
  await defined(reads[1])(null);
  expect(urlInput().value).toBe('https://x');
});

it('トークンの更新の読み直しが保存をまたいで別のメンバーの変更を返したら、すぐに表示し、次の保存でも残す', async () => {
  const reads = await readAcrossSave('トークンの更新', OTHER);
  expect([checked(TASK_CREATE), checked(TASK_UPDATE)]).toEqual(['false', 'false']);
  await toggle('コラボ調整の作成時に通知');
  expect(mocks.save).toHaveBeenLastCalledWith(
    expect.objectContaining({
      notifyOnTaskCreate: false,
      notifyOnTaskUpdate: false,
      notifyOnCollabCreate: false,
    })
  );
  await defined(reads[1])('error');
  expect([checked(TASK_CREATE), checked(TASK_UPDATE)]).toEqual(['false', 'false']);
});

it.each(RELOADS)(
  '%sの読み直しが保存をまたいだら、別のメンバーの変更を、続く読み直しで表示する',
  async (source) => {
    const reads = await readAcrossSave(source, OTHER);
    expect([checked(TASK_CREATE), checked(TASK_UPDATE)]).toEqual(['false', 'true']);
    await defined(reads[1])(BOTH_SAVED);
    expect([checked(TASK_CREATE), checked(TASK_UPDATE)]).toEqual(['false', 'false']);
  }
);

describe.each(RELOADS)('%sの読み直しが、トークンの更新の読み直しより遅く届いたとき', (source) => {
  it.each(['先', '後'])(
    '%sに始まっていても、別のメンバーの変更を残し、トグル以外は読み直した値にする',
    async (order) => {
      await render({ ...CONNECTED, channelName: '総合' });
      const reads = holdReads();
      const sources = [source, 'トークンの更新'] as const;
      for (const s of order === '先' ? sources : sources.toReversed()) await START_READ[s]();
      const [reload, refresh] = order === '先' ? [reads[0], reads[1]] : [reads[1], reads[0]];
      await defined(refresh)({ ...OTHER, channelName: '総合' });
      await defined(reload)({ ...CONNECTED, channelName: '雑談' });
      expect(checked(TASK_UPDATE)).toBe('false');
      expect(container.textContent).toContain('#雑談');
      await toggle(TASK_CREATE);
      expect(mocks.save).toHaveBeenLastCalledWith(
        expect.objectContaining({ notifyOnTaskCreate: false, notifyOnTaskUpdate: false })
      );
    }
  );
});

it('読み直しが保存をまたいで別のメンバーの解除を返したら、すぐに未接続にする', async () => {
  const reads = await readAcrossSave('トークンの更新', null);
  expect(connected()).toBe(false);
  await defined(reads[1])('error');
  expect(connected()).toBe(false);
});

it('通知チャンネルの変更後の読み直しが保存をまたいでも、新しいチャンネル名をすぐに表示する', async () => {
  const reads = await readAcrossSave('通知チャンネルの変更', { ...CONNECTED, channelName: '雑談' });
  expect(container.textContent).toContain('#雑談');
  await defined(reads[1])('error');
  expect(container.textContent).toContain('#雑談');
});

it('保存の後の読み直しが通知チャンネルの変更より後に届いても、古いチャンネル名に戻さない', async () => {
  const { save, reads } = await readDuringSave({ ...CONNECTED, channelName: '総合' });
  await save.succeed();
  await START_READ['通知チャンネルの変更']();
  await defined(reads[2])({ ...SAVED, channelName: '雑談' });
  await defined(reads[1])({ ...SAVED, channelName: '総合' });
  expect(container.textContent).toContain('#雑談');
});

it.each(READS)(
  '%sの読み直しに続く読み直しが、後から始まった読み直しより遅く届いても、古い値に戻さない',
  async (source) => {
    const reads = await readAcrossSave(source, CONNECTED);
    await START_READ['トークンの更新']();
    await defined(reads[2])(BOTH_SAVED);
    await defined(reads[1])(SAVED);
    expect([checked(TASK_CREATE), checked(TASK_UPDATE)]).toEqual(['false', 'false']);
  }
);

describe.each(RELOADS)('保存の後の読み直しが、%sの読み直しより遅く届いたとき', (source) => {
  it('別のメンバーが戻した値を表示し、次の保存でも残す', async () => {
    const reads = await readAcrossSave('トークンの更新', CONNECTED);
    await START_READ[source]();
    await defined(reads[2])(CONNECTED);
    await defined(reads[1])(CONNECTED);
    expect(checked(TASK_CREATE)).toBe('true');
    await toggle(TASK_UPDATE);
    expect(mocks.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ notifyOnTaskCreate: true, notifyOnTaskUpdate: false })
    );
  });

  it('待つ間に次の保存が成功していても、続く読み直しの値を表示する', async () => {
    const reads = await readAcrossSave('トークンの更新', CONNECTED);
    await toggle(TASK_UPDATE);
    await defined(reads[1])(SAVED);
    await START_READ[source]();
    await defined(reads[3])(OTHER);
    await defined(reads[2])(OTHER);
    expect([checked(TASK_CREATE), checked(TASK_UPDATE)]).toEqual(['true', 'false']);
  });
});

it('保存の後の読み直しが、後から始まった読み直しに追い越されたら、もう一度読み直した値を表示する', async () => {
  const reads = await readAcrossSave('トークンの更新', CONNECTED);
  await START_READ['トークンの更新']();
  await defined(reads[2])(SAVED);
  // 先に始まった読み直しのほうが、サーバーでは後に読まれていることがある
  await defined(reads[1])(CONNECTED);
  expect(checked(TASK_CREATE)).toBe('false');
  await defined(reads[3])(CONNECTED);
  expect(checked(TASK_CREATE)).toBe('true');
});

it('取り消された読み直しが先に届き、最後の読み直しが失敗しても、保存の後の読み直しの値を表示する', async () => {
  const reads = await readAcrossSave('トークンの更新', CONNECTED);
  await START_READ['トークンの更新']();
  await START_READ['トークンの更新']();
  await defined(reads[2])(CONNECTED);
  await defined(reads[1])(CONNECTED);
  await defined(reads[3])('error');
  expect(checked(TASK_CREATE)).toBe('true');
});

it('通知チャンネルの変更後の読み直しを待つ間に登録を解除したら、読み直しが Webhook フォームの入力を消さない', async () => {
  await render(CONNECTED);
  const reads = holdReads();
  await START_READ['通知チャンネルの変更']();
  await click('登録を解除する');
  await typeUrl();
  await defined(reads[0])(null);
  expect(urlInput().value).toBe('https://x');
});

it('Bot の接続から戻ったときは、設定を 1 回だけ読み込む', async () => {
  mocks.search = new URLSearchParams('discord=connected');
  const reads = holdReads();
  await act(async () => root.render(<DiscordSettingsSection teamId="t1" isMember={true} />));
  expect(reads).toHaveLength(1);
  await defined(reads[0])(CONNECTED);
  expect(connected()).toBe(true);
});

it('スレッド設定の保存後の読み直しで未接続になったら、Webhook フォームに保存済みの値を表示する', async () => {
  await render(CONNECTED);
  const reads = holdReads();
  await START_READ['スレッド設定の保存']();
  await defined(reads[0])({ webhookUrl: 'https://saved', ...ALL_ON, notifyOnTaskCreate: false });
  expect(connected()).toBe(false);
  expect(urlInput().value).toBe('https://saved');
  expect(checked(TASK_CREATE)).toBe('false');
});
