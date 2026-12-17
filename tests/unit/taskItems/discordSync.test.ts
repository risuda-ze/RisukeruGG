import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * タスクのスレッド・要約・子タスクの通知の同期（functions/src/taskItems/discordSync.ts）。
 * Firestore は functions/src/lib/admin の db をインメモリの代替に、Discord の REST は記録するだけの関数に差し替える。
 * 本文の組み立てとメンションの解決は実物を通す。
 */

const fake = vi.hoisted(() => {
  type Data = Record<string, unknown>;
  const store = new Map<string, Data>();
  const snap = (path: string) => ({
    id: path.split('/').pop()!,
    exists: store.has(path),
    data: () => store.get(path),
    get: (key: string) => store.get(path)?.[key],
  });
  const doc = (path: string) => ({
    get: async () => snap(path),
    update: async (patch: Data) => {
      const cur = store.get(path);
      if (!cur) throw new Error(`NOT_FOUND: ${path}`);
      store.set(path, { ...cur, ...patch });
    },
    /** 無いときだけ作る。あれば Firestore と同じく code 6（ALREADY_EXISTS）で失敗する */
    create: async (data: Data) => {
      if (store.has(path)) throw Object.assign(new Error(`ALREADY_EXISTS: ${path}`), { code: 6 });
      store.set(path, data);
    },
  });
  /** コレクション直下のドキュメント（サブコレクションは含めない） */
  const docsOf = (path: string, pred: (d: Data) => boolean) =>
    [...store.keys()]
      .filter((p) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/'))
      .filter((p) => pred(store.get(p)!))
      .map(snap);
  const db = {
    doc,
    collection: (path: string) => ({
      doc: (id: string) => doc(`${path}/${id}`),
      get: async () => ({ docs: docsOf(path, () => true) }),
      where: (field: string, _op: 'array-contains', value: unknown) => ({
        get: async () => ({
          docs: docsOf(path, (d) => ((d[field] as unknown[] | undefined) ?? []).includes(value)),
        }),
      }),
    }),
  };
  return { store, db };
});

const rest = vi.hoisted(() => ({
  createPublicThread: vi.fn(),
  sendMessage: vi.fn(),
  editMessage: vi.fn(),
}));
const warn = vi.hoisted(() => vi.fn());

vi.mock('../../../functions/src/lib/admin', () => ({ db: fake.db }));
vi.mock('../../../functions/src/discord/rest', () => rest);
vi.mock('../../../functions/node_modules/firebase-functions/lib/esm/v2/index.mjs', () => ({
  logger: { warn, info: vi.fn() },
}));

import { syncTaskItemEvent } from '../../../functions/src/taskItems/discordSync';

const T = 'teams/t1';
const UPDATED_AT = { toDate: () => new Date('2026-12-01T00:00:00+09:00') };
/** Firestore の Timestamp の代わり（JST の日時） */
const ts = (jst: string) => ({ toDate: () => new Date(`${jst}+09:00`) });

const item = (id: string, data: Record<string, unknown> = {}) =>
  fake.store.set(`${T}/taskItems/${id}`, {
    title: id,
    columnId: 'todo',
    assigneeId: null,
    parentId: null,
    ancestorIds: [],
    order: 0,
    playbookId: null,
    discord: null,
    updatedAt: UPDATED_AT,
    updatedBy: 'u_me',
    ...data,
  });
const child = (id: string, order: number, data: Record<string, unknown> = {}) =>
  item(id, { parentId: 'root', ancestorIds: ['root'], order, ...data });
const stored = (id: string) => fake.store.get(`${T}/taskItems/${id}`)!;
const LINK = { threadId: 'thread1', summaryMessageId: 'sum1', channelId: 'ch_brief' };

const created = (itemId: string, rootId = itemId) => ({
  type: 'item.created',
  itemId,
  rootId,
  seq: 0,
});
let eventSeq = 0;
/** 変更の記録 1 件の同期。eventId を渡さなければ、毎回別の記録として扱う */
const sync = (record: Record<string, unknown>, eventId = `ev${++eventSeq}`) =>
  syncTaskItemEvent('t1', eventId, record);
/** 処理済みの記録のドキュメントのパス */
const synced = () =>
  [...fake.store.keys()].filter((k) => k.startsWith(`${T}/discordSyncedEvents/`));

/** 投稿した本文（スレッドの ID と本文） */
const sent = () =>
  rest.sendMessage.mock.calls.map(([ch, p]) => [ch, (p as { content: string }).content]);
const edits = () =>
  rest.editMessage.mock.calls.map(([, , p]) => (p as { content: string }).content);

beforeEach(() => {
  fake.store.clear();
  warn.mockReset();
  let n = 0;
  rest.createPublicThread.mockReset().mockResolvedValue('thread1');
  rest.sendMessage.mockReset().mockImplementation(async () => `msg${++n}`);
  rest.editMessage.mockReset().mockResolvedValue(true);
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.test');
  vi.useFakeTimers({ now: new Date('2026-12-10T09:00:00+09:00'), toFake: ['Date'] });
  fake.store.set(`${T}/discord/config`, {
    guildId: 'g1',
    channelId: 'ch_notify',
    briefChannelId: 'ch_brief',
  });
  fake.store.set(`${T}/taskStatuses/todo`, { name: '未着手', order: 0, role: null });
  fake.store.set(`${T}/taskStatuses/doing`, { name: '作業中', order: 1, role: null });
  fake.store.set(`${T}/taskStatuses/done`, { name: '完了', order: 3, role: 'done' });
  fake.store.set(`${T}/members/u_tanaka`, {
    displayName: '田中',
    discordUsername: 'tanaka',
    discordUserId: '111',
  });
  fake.store.set(`${T}/members/u_sato`, {
    displayName: '佐藤',
    discordUsername: null,
    discordUserId: null,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** 進め方（工程 3 件）から生成した親と子 */
function generated() {
  item('root', {
    title: '動画A',
    playbookId: 'pb1',
    startAt: ts('2026-12-12T00:00:00'),
    dueAt: ts('2026-12-21T00:00:00'),
    allDay: true,
  });
  child('c3', 3000, { title: '公開' });
  child('c1', 1000, {
    title: '撮影',
    assigneeId: 'u_tanaka',
    startAt: ts('2026-12-12T00:00:00'),
    dueAt: ts('2026-12-14T00:00:00'),
    allDay: true,
  });
  child('c2', 2000, { title: '編集', assigneeId: 'u_sato' });
}

describe('スレッドの作成', () => {
  it('AC-76: 親チャンネルにスレッドを作り、要約に続けて子タスクの通知を order 順に投稿し、親に discord を記録する', async () => {
    generated();
    await sync(created('root'));

    expect(rest.createPublicThread.mock.calls).toEqual([['ch_brief', '動画A']]);
    expect(sent()).toEqual([
      [
        'thread1',
        [
          '📋 **動画A**（未着手）',
          '締切: 12/20（日） ・ 進捗 0/3',
          '',
          '⬜ [未着手] 撮影 — <@111> ・ 12/13（日）',
          '⬜ [未着手] 編集 — 佐藤 ・ 未設定',
          '⬜ [未着手] 公開 — 担当未定 ・ 未設定',
          '',
          '🔗 https://app.test/gantt?item=root',
        ].join('\n'),
      ],
      ['thread1', '**【撮影】** <@111> 開始 12/12 〜 締切 12/13'],
      ['thread1', '**【編集】** 佐藤'],
      ['thread1', '**【公開】** 担当未定'],
    ]);
    // 要約ではメンションの通知を飛ばさない
    expect(rest.sendMessage.mock.calls[0]![1]).toMatchObject({ allowed_mentions: { parse: [] } });
    expect(stored('root').discord).toEqual({
      threadId: 'thread1',
      summaryMessageId: 'msg1',
      channelId: 'ch_brief',
    });
    // discord の記録は最終更新に数えない
    expect(stored('root').updatedAt).toBe(UPDATED_AT);
    expect(stored('root').updatedBy).toBe('u_me');
  });

  it('AC-84: 通知のボタンは「完了」と「Web で開く」。未登録の担当者に登録の案内は添えない', async () => {
    generated();
    await sync(created('root'));
    const notices = rest.sendMessage.mock.calls.slice(1).map(
      ([, p]) =>
        p as {
          content: string;
          components: { components: { label: string; custom_id?: string; url?: string }[] }[];
        }
    );
    expect(notices[0]!.components[0]!.components).toEqual([
      { type: 2, style: 3, label: '完了', custom_id: 'item_done:t1:c1' },
      { type: 2, style: 5, label: 'Web で開く', url: 'https://app.test/gantt?item=c1' },
    ]);
    expect(notices.map((n) => n.content).join('\n')).not.toMatch(/登録|着手/);
  });

  it('AC-84: Discord ユーザー名が登録済みで ID が未解決の担当者は、サーバー内で検索してメンションにする', async () => {
    generated();
    fake.store.set(`${T}/members/u_sato`, {
      displayName: '佐藤',
      discordUsername: 'sato',
      discordUserId: null,
    });
    vi.stubEnv('DISCORD_BOT_TOKEN', 'token');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json([{ user: { id: '222', username: 'sato' } }]))
    );
    await sync(created('root'));
    expect(sent()[2]).toEqual(['thread1', '**【編集】** <@222>']);
    expect(fake.store.get(`${T}/members/u_sato`)!.discordUserId).toBe('222');
  });

  it('親チャンネルが未設定なら通知チャンネルにスレッドを作る', async () => {
    generated();
    fake.store.set(`${T}/discord/config`, { guildId: 'g1', channelId: 'ch_notify' });
    await sync(created('root'));
    expect(rest.createPublicThread.mock.calls).toEqual([['ch_notify', '動画A']]);
  });

  it('AC-77: 単発タスクの作成、進め方を使わずに作った親への子の追加では、スレッドを作らない', async () => {
    item('single', { videoRequestId: 'vr1' });
    await sync(created('single'));
    item('root');
    child('c1', 1000);
    await sync(created('c1', 'root'));
    expect(rest.createPublicThread).not.toHaveBeenCalled();
    expect(rest.sendMessage).not.toHaveBeenCalled();
    expect(rest.editMessage).not.toHaveBeenCalled();
  });

  it.each([
    [
      'briefThreadsEnabled が false',
      { guildId: 'g1', channelId: 'ch_notify', briefThreadsEnabled: false },
    ],
    ['Bot 未連携（guildId なし）', { channelId: 'ch_notify' }],
    ['連携の設定が無い', null],
  ])('AC-78: %s のチームでは、スレッドを作らず親も変えない', async (_label, config) => {
    generated();
    if (config) fake.store.set(`${T}/discord/config`, config);
    else fake.store.delete(`${T}/discord/config`);
    await sync(created('root'));
    expect(rest.createPublicThread).not.toHaveBeenCalled();
    expect(rest.sendMessage).not.toHaveBeenCalled();
    expect(stored('root').discord).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('AC-93: 完了の状態が 0 個のチームでは、通知に「完了」ボタンを付けない', async () => {
    generated();
    fake.store.set(`${T}/taskStatuses/done`, { name: '完了', order: 3, role: null });
    await sync(created('root'));
    const buttons = rest.sendMessage.mock.calls
      .slice(1)
      .map(([, p]) =>
        (p as { components: { components: { label: string }[] }[] }).components[0]!.components.map(
          (b) => b.label
        )
      );
    expect(buttons).toEqual([['Web で開く'], ['Web で開く'], ['Web で開く']]);
  });

  it('すでに discord を持つ親の作成の記録がもう一度届いても、スレッドを作り直さない', async () => {
    generated();
    item('root', { ...stored('root'), discord: LINK });
    await sync(created('root'));
    expect(rest.createPublicThread).not.toHaveBeenCalled();
  });
});

describe('要約の更新', () => {
  beforeEach(() => {
    generated();
    item('root', { ...stored('root'), discord: LINK });
  });

  it('AC-79: 子の状態・タイトル・担当者・日時の変更のたびに、要約を変更後の内容に書き換える', async () => {
    child('c1', 1000, { title: '撮影（屋外）', columnId: 'done', assigneeId: 'u_sato' });
    for (const type of [
      'item.status_changed',
      'item.title_changed',
      'item.assignee_changed',
      'item.dates_changed',
    ]) {
      await sync({ type, itemId: 'c1', rootId: 'root', seq: 0 });
    }
    expect(rest.editMessage).toHaveBeenCalledTimes(4);
    expect(rest.editMessage.mock.calls[0]!.slice(0, 2)).toEqual(['thread1', 'sum1']);
    expect(edits()[0]).toContain('進捗 1/3');
    expect(edits()[0]).toContain('✅ [完了] 撮影（屋外） — 佐藤 ・ 未設定');
    expect(rest.sendMessage).not.toHaveBeenCalled();
  });

  it('AC-80: 配下に及ぶ状態の変更でも、要約の書き換えは 1 回だけ。seq が 1 以降の記録では動かない', async () => {
    for (const id of ['root', 'c1', 'c2', 'c3']) item(id, { ...stored(id), columnId: 'done' });
    await sync({
      type: 'item.status_changed',
      itemId: 'root',
      rootId: 'root',
      seq: 0,
      opId: 'op1',
    });
    await sync({ type: 'item.dates_changed', itemId: 'root', rootId: 'root', seq: 1, opId: 'op1' });
    expect(rest.editMessage).toHaveBeenCalledTimes(1);
    expect(edits()[0]).toContain('📋 **動画A**（完了）');
    expect(edits()[0]).toContain('進捗 3/3');
  });

  it('opId・seq の無い記録は、その 1 件だけの操作として要約を書き換える', async () => {
    await sync({ type: 'item.title_changed', itemId: 'c1', rootId: 'root' });
    expect(rest.editMessage).toHaveBeenCalledTimes(1);
  });

  it('AC-81: 子を追加すると通知を 1 件投稿して要約に行が増える。孫の追加は通知せず、進捗の件数だけが変わる', async () => {
    child('c4', 4000, { title: '告知' });
    await sync(created('c4', 'root'));
    expect(sent()).toEqual([['thread1', '**【告知】** 担当未定']]);
    expect(edits()[0]).toContain('⬜ [未着手] 告知 — 担当未定');
    expect(edits()[0]).toContain('進捗 0/4');

    item('g1', { title: '孫A', parentId: 'c4', ancestorIds: ['root', 'c4'] });
    item('g2', { title: '孫B', parentId: 'c4', ancestorIds: ['root', 'c4'] });
    await sync(created('g2', 'root'));
    expect(rest.sendMessage).toHaveBeenCalledTimes(1);
    expect(edits()[1]).toContain('進捗 0/5');
    expect(edits()[1]).not.toContain('孫');
  });

  it('AC-82: 子を別の親へ付け替えると、付け替え前の親の要約から行が消え、スレッドを持つ付け替え先の要約に行が増える', async () => {
    item('root2', {
      title: '動画B',
      playbookId: 'pb1',
      discord: { ...LINK, threadId: 'thread2', summaryMessageId: 'sum2' },
    });
    item('c1', { ...stored('c1'), parentId: 'root2', ancestorIds: ['root2'] });
    await sync({
      type: 'item.parent_changed',
      itemId: 'c1',
      rootId: 'root2',
      before: { parentId: 'root' },
      seq: 0,
    });
    const byThread = Object.fromEntries(
      rest.editMessage.mock.calls.map(([thread, , p]) => [
        thread,
        (p as { content: string }).content,
      ])
    );
    expect(byThread.thread2).toContain('撮影');
    expect(byThread.thread1).not.toContain('撮影');
    expect(byThread.thread1).toContain('進捗 0/2');
    // 付け替えでは通知を投稿しない
    expect(rest.sendMessage).not.toHaveBeenCalled();
  });

  it('AC-82: 同じ最上位の中での付け替え、スレッドを持たない付け替え先では、付け替え前の要約だけを 1 回書き換える', async () => {
    item('c1', { ...stored('c1'), parentId: 'c2', ancestorIds: ['root', 'c2'] });
    await sync({
      type: 'item.parent_changed',
      itemId: 'c1',
      rootId: 'root',
      before: { parentId: 'root' },
      seq: 0,
    });
    expect(rest.editMessage).toHaveBeenCalledTimes(1);

    item('plain');
    item('c3', { ...stored('c3'), parentId: 'plain', ancestorIds: ['plain'] });
    await sync({
      type: 'item.parent_changed',
      itemId: 'c3',
      rootId: 'plain',
      before: { parentId: 'c2' },
      seq: 0,
    });
    expect(rest.editMessage).toHaveBeenCalledTimes(2);
    expect(edits()[1]).not.toContain('公開');
  });

  it('AC-83: スレッドを持つ親を削除しても、スレッド・要約・通知を削除も書き換えもしない', async () => {
    for (const id of ['root', 'c1', 'c2', 'c3']) fake.store.delete(`${T}/taskItems/${id}`);
    await sync({ type: 'item.removed', itemId: 'root', rootId: 'root', seq: 0 });
    expect(rest.editMessage).not.toHaveBeenCalled();
    expect(rest.sendMessage).not.toHaveBeenCalled();
  });
});

describe('AC-94: Discord への送信が失敗する', () => {
  it('スレッドを作れなければ、例外を投げず、親も変えない', async () => {
    generated();
    rest.createPublicThread.mockResolvedValue(null);
    await expect(sync(created('root'))).resolves.toBeUndefined();
    expect(rest.sendMessage).not.toHaveBeenCalled();
    expect(stored('root')).toMatchObject({ title: '動画A', discord: null });
  });

  it('要約の書き換えが失敗を返しても、例外を投げず、タスクは変わらない', async () => {
    generated();
    item('root', { ...stored('root'), discord: LINK });
    rest.editMessage.mockResolvedValue(false);
    const before = { ...stored('c1') };
    await expect(
      sync({ type: 'item.title_changed', itemId: 'c1', rootId: 'root', seq: 0 })
    ).resolves.toBeUndefined();
    expect(stored('c1')).toEqual(before);
  });

  it('送信が例外を投げたら、ログに残して例外を投げない', async () => {
    generated();
    item('root', { ...stored('root'), discord: LINK });
    rest.editMessage.mockRejectedValue(new Error('network'));
    await expect(
      sync({ type: 'item.title_changed', itemId: 'c1', rootId: 'root', seq: 0 })
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      'タスクの Discord 同期に失敗しました',
      expect.objectContaining({ teamId: 't1', itemId: 'c1', rootId: 'root' })
    );
  });
});

describe('AC-136: 要約の投稿だけが失敗する', () => {
  const RETRY_LOG = '要約の投稿に失敗しました。次の同期で投稿し直します';
  const titleChanged = { type: 'item.title_changed', itemId: 'c1', rootId: 'root', seq: 0 };

  it('スレッドの作成時に要約の投稿が失敗したら、summaryMessageId を null で記録してログに残し、子タスクの通知は投稿する', async () => {
    generated();
    rest.sendMessage.mockResolvedValueOnce(null);
    await sync(created('root'));

    expect(stored('root').discord).toEqual({
      threadId: 'thread1',
      summaryMessageId: null,
      channelId: 'ch_brief',
    });
    expect(warn).toHaveBeenCalledWith(
      RETRY_LOG,
      expect.objectContaining({ teamId: 't1', rootId: 'root', threadId: 'thread1' })
    );
    expect(sent().slice(1)).toEqual([
      ['thread1', '**【撮影】** <@111> 開始 12/12 〜 締切 12/13'],
      ['thread1', '**【編集】** 佐藤'],
      ['thread1', '**【公開】** 担当未定'],
    ]);
  });

  it('summaryMessageId が null の親は、次の同期で要約をスレッドへ投稿し直して ID を記録する。その次からは書き換える', async () => {
    generated();
    item('root', { ...stored('root'), discord: { ...LINK, summaryMessageId: null } });
    await sync(titleChanged);

    expect(rest.editMessage).not.toHaveBeenCalled();
    expect(sent()).toHaveLength(1);
    expect(sent()[0]![0]).toBe('thread1');
    expect(sent()[0]![1]).toContain('📋 **動画A**（未着手）');
    expect(rest.sendMessage.mock.calls[0]![1]).toMatchObject({ allowed_mentions: { parse: [] } });
    expect(stored('root').discord).toEqual({ ...LINK, summaryMessageId: 'msg1' });
    expect(stored('root').updatedAt).toBe(UPDATED_AT);
    expect(warn).not.toHaveBeenCalled();

    await sync(titleChanged);
    expect(rest.sendMessage).toHaveBeenCalledTimes(1);
    expect(rest.editMessage.mock.calls[0]!.slice(0, 2)).toEqual(['thread1', 'msg1']);
  });

  it('投稿し直しも失敗したら、null のままログに残し、次の同期でまた試す', async () => {
    generated();
    const link = { ...LINK, summaryMessageId: null };
    item('root', { ...stored('root'), discord: link });
    rest.sendMessage.mockResolvedValue(null);
    await sync(titleChanged);
    await sync(titleChanged);

    expect(rest.sendMessage).toHaveBeenCalledTimes(2);
    expect(rest.editMessage).not.toHaveBeenCalled();
    expect(stored('root').discord).toEqual(link);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(
      RETRY_LOG,
      expect.objectContaining({ teamId: 't1', rootId: 'root', threadId: 'thread1' })
    );
  });
});

describe('同じ変更の記録が 2 回届いたとき（IN-024-6）', () => {
  it('AC-1: 親の作成の記録が 2 回届いても、スレッド・要約・子の通知は 1 組だけ', async () => {
    generated();
    const record = created('root');
    await Promise.all([sync(record, 'e1'), sync(record, 'e1')]);
    expect(rest.createPublicThread).toHaveBeenCalledTimes(1);
    expect(rest.sendMessage).toHaveBeenCalledTimes(4);
    expect(stored('root').discord).toEqual({
      threadId: 'thread1',
      summaryMessageId: 'msg1',
      channelId: 'ch_brief',
    });
    expect(synced()).toEqual([`${T}/discordSyncedEvents/e1`]);
  });

  it('AC-2: 直下の子の作成の記録が 2 回届いても、子タスクの通知は 1 件だけ', async () => {
    generated();
    item('root', { ...stored('root'), discord: LINK });
    child('c4', 4000, { title: '告知' });
    await sync(created('c4', 'root'), 'e2');
    await sync(created('c4', 'root'), 'e2');
    expect(sent()).toEqual([['thread1', '**【告知】** 担当未定']]);
  });

  it('AC-3: summaryMessageId が null の親についての同じ記録が 2 回届いても、要約の投稿は 1 件だけ', async () => {
    generated();
    item('root', { ...stored('root'), discord: { ...LINK, summaryMessageId: null } });
    const record = { type: 'item.title_changed', itemId: 'c1', rootId: 'root', seq: 0 };
    await Promise.all([sync(record, 'e3'), sync(record, 'e3')]);
    expect(rest.sendMessage).toHaveBeenCalledTimes(1);
    expect(stored('root').discord).toEqual({ ...LINK, summaryMessageId: 'msg1' });
  });

  it('AC-4: 要約の書き換えだけの記録では、処理済みの記録を作らない', async () => {
    generated();
    item('root', { ...stored('root'), discord: LINK });
    await sync({ type: 'item.title_changed', itemId: 'c1', rootId: 'root', seq: 0 }, 'e4');
    await sync({ type: 'item.title_changed', itemId: 'c1', rootId: 'root', seq: 0 }, 'e4');
    expect(rest.editMessage).toHaveBeenCalledTimes(2);
    expect(synced()).toEqual([]);
  });

  it('AC-5: スレッドを持たない最上位の記録では、処理済みの記録を作らない', async () => {
    item('solo');
    await sync(created('solo'), 'e5');
    expect(synced()).toEqual([]);
    expect(rest.createPublicThread).not.toHaveBeenCalled();
  });

  it('AC-6: 処理済みの記録の作成が別の理由で失敗したら、投稿せずにログに残し、例外を投げない', async () => {
    generated();
    const create = vi.fn(async () => {
      throw Object.assign(new Error('UNAVAILABLE'), { code: 14 });
    });
    const original = fake.db.doc;
    const docSpy = vi
      .spyOn(fake.db, 'doc')
      .mockImplementation((path: string) =>
        path.includes('/discordSyncedEvents/') ? { ...original(path), create } : original(path)
      );
    await expect(sync(created('root'), 'e6')).resolves.toBeUndefined();
    docSpy.mockRestore();
    expect(create).toHaveBeenCalledTimes(1);
    expect(rest.createPublicThread).not.toHaveBeenCalled();
    expect(rest.sendMessage).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      'タスクの Discord 同期に失敗しました',
      expect.objectContaining({ teamId: 't1', rootId: 'root' })
    );
  });

  it('付け替えの記録が 2 回届いても、付け替え前後の最上位への要約の投稿し直しは 1 回ずつ（処理済みの記録は共有する）', async () => {
    generated();
    item('root', { ...stored('root'), discord: { ...LINK, summaryMessageId: null } });
    item('root2', {
      title: '動画B',
      playbookId: 'pb1',
      discord: { ...LINK, threadId: 'thread2', summaryMessageId: null },
    });
    item('c1', { ...stored('c1'), parentId: 'root2', ancestorIds: ['root2'] });
    const record = {
      type: 'item.parent_changed',
      itemId: 'c1',
      rootId: 'root2',
      before: { parentId: 'root' },
      seq: 0,
    };
    await sync(record, 'e8');
    await sync(record, 'e8');
    expect(sent().map(([thread]) => thread)).toEqual(['thread2', 'thread1']);
    expect(synced()).toEqual([`${T}/discordSyncedEvents/e8`]);
  });

  it('AC-7: スレッドの作成で子が 3 件あっても、処理済みの記録は 1 件だけ作る', async () => {
    generated();
    await sync(created('root'), 'e7');
    expect(rest.sendMessage).toHaveBeenCalledTimes(4);
    expect(synced()).toEqual([`${T}/discordSyncedEvents/e7`]);
  });
});

describe('AC-95: 旧ブリーフのトリガーの停止', () => {
  it('functions/src/index.ts は旧ブリーフのトリガーを export せず、タスクのトリガーを export する', () => {
    const index = readFileSync(resolve(__dirname, '../../../functions/src/index.ts'), 'utf8');
    expect(index).not.toContain("'./briefs/discordTriggers'");
    expect(index).toContain("export * from './taskItems/discordTriggers';");
  });
});
