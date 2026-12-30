import { defined } from '../../helpers/defined';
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
    id: defined(path.split('/').pop()),
    exists: store.has(path),
    data: () => store.get(path),
    get: (key: string) => store.get(path)?.[key],
  });
  const doc = (path: string) => ({
    get: async () => snap(path),
    update: async (patch: Data) => {
      const cur = store.get(path);
      if (!cur) throw new Error(`NOT_FOUND: ${path}`);
      const next = { ...cur };
      // 'discord.summaryMessageId' のようなフィールドパスは、Firestore と同じく入れ子の 1 項目だけを書く
      for (const [key, value] of Object.entries(patch)) {
        const [head, sub] = key.split('.');
        next[head] = sub ? { ...(next[head] as Data | null), [sub]: value } : value;
      }
      store.set(path, next);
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
      .filter((p) => pred(defined(store.get(p))))
      .map(snap);
  type Ref = ReturnType<typeof doc>;
  const db = {
    doc,
    /** 読み取りは今の内容を返し、書き込みはコールバックが終わった後にまとめて行う */
    runTransaction: async <R>(
      fn: (tx: {
        get: (ref: Ref) => ReturnType<Ref['get']>;
        update: (ref: Ref, patch: Data) => void;
      }) => Promise<R>
    ): Promise<R> => {
      const writes: (() => Promise<void>)[] = [];
      const result = await fn({
        get: (ref) => ref.get(),
        update: (ref, patch) => void writes.push(() => ref.update(patch)),
      });
      for (const write of writes) await write();
      return result;
    },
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
const stored = (id: string) => defined(fake.store.get(`${T}/taskItems/${id}`));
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
    expect(rest.sendMessage.mock.calls[0][1]).toMatchObject({ allowed_mentions: { parse: [] } });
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
    expect(notices[0].components[0].components).toEqual([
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
    expect(defined(fake.store.get(`${T}/members/u_sato`)).discordUserId).toBe('222');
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
        (p as { components: { components: { label: string }[] }[] }).components[0].components.map(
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
    expect(rest.editMessage.mock.calls[0].slice(0, 2)).toEqual(['thread1', 'sum1']);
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
    expect(sent()[0][0]).toBe('thread1');
    expect(sent()[0][1]).toContain('📋 **動画A**（未着手）');
    expect(rest.sendMessage.mock.calls[0][1]).toMatchObject({ allowed_mentions: { parse: [] } });
    expect(stored('root').discord).toEqual({ ...LINK, summaryMessageId: 'msg1' });
    expect(stored('root').updatedAt).toBe(UPDATED_AT);
    expect(warn).not.toHaveBeenCalled();

    await sync(titleChanged);
    expect(rest.sendMessage).toHaveBeenCalledTimes(1);
    expect(rest.editMessage.mock.calls[0].slice(0, 2)).toEqual(['thread1', 'msg1']);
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

describe('IN-024-5: 要約を投稿し直した後の記録（変更仕様 discord-notify-dedupe）', () => {
  const NO_SUMMARY = { ...LINK, summaryMessageId: null };
  /** summaryMessageId が null の最上位 root と、その直下に足した子 c4 */
  function setup() {
    generated();
    item('root', { ...stored('root'), discord: NO_SUMMARY });
    child('c4', 4000, { title: '告知' });
  }
  /** 要約の投稿（1 件目の sendMessage）の間に change を行う */
  function duringSummaryPost(change: () => void) {
    rest.sendMessage.mockImplementationOnce(async () => {
      change();
      return 'sumNew';
    });
  }
  const summaryOnly = () => {
    expect(sent()).toHaveLength(1);
    expect(sent()[0][1]).toContain('📋 **動画A**');
  };

  it('AC-14: 投稿の間に discord が null になったら、discord を戻さず、子タスクの通知も投稿しない', async () => {
    setup();
    duringSummaryPost(() => item('root', { ...stored('root'), discord: null }));
    await expect(sync(created('c4', 'root'))).resolves.toBeUndefined();
    expect(stored('root').discord).toBeNull();
    summaryOnly();
    expect(warn).not.toHaveBeenCalled();
  });

  it('AC-15: 競合が無ければ summaryMessageId だけを書き、threadId・channelId・updatedAt・updatedBy は変えない', async () => {
    setup();
    const update = vi.fn();
    const collectionOf = fake.db.collection;
    const spy = vi.spyOn(fake.db, 'collection').mockImplementation((path: string) => {
      const col = collectionOf(path);
      return {
        ...col,
        doc: (id: string) => {
          const ref = col.doc(id);
          return {
            ...ref,
            update: async (patch: Record<string, unknown>) => {
              update(`${path}/${id}`, patch);
              await ref.update(patch);
            },
          };
        },
      };
    });
    try {
      await sync({ type: 'item.title_changed', itemId: 'c1', rootId: 'root', seq: 0 });
    } finally {
      spy.mockRestore();
    }
    // 書いたのは discord.summaryMessageId の 1 項目だけ
    expect(update.mock.calls).toEqual([
      [`${T}/taskItems/root`, { 'discord.summaryMessageId': 'msg1' }],
    ]);
    expect(stored('root').discord).toEqual({ ...LINK, summaryMessageId: 'msg1' });
    expect(stored('root').updatedAt).toBe(UPDATED_AT);
    expect(stored('root').updatedBy).toBe('u_me');
  });

  it('AC-16: 投稿の間に別の summaryMessageId が記録されたら上書きせず、子タスクの通知は 1 件投稿する', async () => {
    setup();
    duringSummaryPost(() =>
      item('root', { ...stored('root'), discord: { ...LINK, summaryMessageId: 'sumX' } })
    );
    await sync(created('c4', 'root'));
    expect(stored('root').discord).toEqual({ ...LINK, summaryMessageId: 'sumX' });
    expect(sent().slice(1)).toEqual([['thread1', '**【告知】** 担当未定']]);
  });

  it('AC-21: 投稿の間に threadId が変わったら、discord を変えず、子タスクの通知も投稿しない', async () => {
    setup();
    const moved = { ...NO_SUMMARY, threadId: 'thX' };
    duringSummaryPost(() => item('root', { ...stored('root'), discord: moved }));
    await expect(sync(created('c4', 'root'))).resolves.toBeUndefined();
    expect(stored('root').discord).toEqual(moved);
    summaryOnly();
    expect(warn).not.toHaveBeenCalled();
  });

  it('AC-22: 投稿の間にタスクが削除されたら、作り直さず、子タスクの通知も投稿しない', async () => {
    setup();
    duringSummaryPost(() => fake.store.delete(`${T}/taskItems/root`));
    await expect(sync(created('c4', 'root'))).resolves.toBeUndefined();
    expect(fake.store.has(`${T}/taskItems/root`)).toBe(false);
    summaryOnly();
    expect(warn).not.toHaveBeenCalled();
  });

  it('トランザクションが失敗したら warn に残し、例外を投げない', async () => {
    setup();
    const spy = vi.spyOn(fake.db, 'runTransaction').mockRejectedValue(new Error('ABORTED'));
    try {
      await expect(sync(created('c4', 'root'))).resolves.toBeUndefined();
    } finally {
      spy.mockRestore();
    }
    expect(warn).toHaveBeenCalledWith(
      'タスクの Discord 同期に失敗しました',
      expect.objectContaining({ teamId: 't1', rootId: 'root' })
    );
    expect(stored('root').discord).toEqual(NO_SUMMARY);
  });

  it('AC-8: 通知の処理済みの記録（discordNotifiedEvents）があっても、同期はスレッドを作って要約を投稿する', async () => {
    generated();
    fake.store.set(`${T}/discordNotifiedEvents/e9`, { createdAt: 'x' });
    await sync(created('root'), 'e9');
    expect(rest.createPublicThread).toHaveBeenCalledTimes(1);
    expect(sent()[0][1]).toContain('📋 **動画A**');
    expect(synced()).toEqual([`${T}/discordSyncedEvents/e9`]);
  });
});

describe('IN-024-7: スレッドを持つ最上位を別の親の下へ付け替える', () => {
  /** A（スレッドを持つ最上位）と子 a1、スレッドを持つ別の最上位 B */
  function setup() {
    item('A', { title: '動画A', playbookId: 'pb1', discord: LINK });
    item('a1', { title: '撮影', parentId: 'A', ancestorIds: ['A'], order: 1000 });
    item('B', {
      title: '動画B',
      playbookId: 'pb1',
      discord: { ...LINK, threadId: 'thread2', summaryMessageId: 'sum2' },
    });
  }
  /** A を B の子へ付け替えた後の状態にする（操作層が書く分） */
  function moveAUnderB() {
    item('A', { ...stored('A'), parentId: 'B', ancestorIds: ['B'] });
    item('a1', { ...stored('a1'), ancestorIds: ['B', 'A'] });
  }
  const reparented = {
    type: 'item.parent_changed',
    itemId: 'A',
    rootId: 'B',
    before: { parentId: null },
    seq: 0,
  };

  it('AC-1・AC-2: A の discord を null にし、最終更新は進めない。A のスレッドへは何もせず、B の要約に A が載る', async () => {
    setup();
    moveAUnderB();
    await sync(reparented);

    expect(stored('A').discord).toBeNull();
    expect(stored('A').updatedAt).toBe(UPDATED_AT);
    expect(stored('A').updatedBy).toBe('u_me');
    expect(rest.createPublicThread).not.toHaveBeenCalled();
    expect(rest.sendMessage).not.toHaveBeenCalled();
    expect(rest.editMessage.mock.calls.map(([thread]) => thread)).toEqual(['thread2']);
    expect(edits()[0]).toContain('動画A');
  });

  it('AC-3・AC-4: 付け替え後に A の子を変えても、A を最上位へ戻しても、A の元のスレッドへは何もしない', async () => {
    setup();
    moveAUnderB();
    await sync(reparented);
    rest.editMessage.mockClear();

    // A の子のタイトルを変える・A の下へ子を足す（最上位は B）
    item('a1', { ...stored('a1'), title: '撮り直し' });
    await sync({ type: 'item.updated', itemId: 'a1', rootId: 'B', seq: 0 });
    item('a2', { parentId: 'A', ancestorIds: ['B', 'A'], order: 2000 });
    await sync(created('a2', 'B'));
    expect(rest.editMessage.mock.calls.map(([thread]) => thread)).toEqual(['thread2', 'thread2']);
    expect(rest.sendMessage).not.toHaveBeenCalled();

    // A を最上位へ戻す
    rest.editMessage.mockClear();
    item('A', { ...stored('A'), parentId: null, ancestorIds: [] });
    await sync({
      type: 'item.parent_changed',
      itemId: 'A',
      rootId: 'A',
      before: { parentId: 'B' },
      seq: 0,
    });
    expect(stored('A').discord).toBeNull();
    expect(rest.createPublicThread).not.toHaveBeenCalled();
    expect(rest.sendMessage).not.toHaveBeenCalled();
    // 付け替え前の最上位 B の要約だけを書き換える
    expect(rest.editMessage.mock.calls.map(([thread]) => thread)).toEqual(['thread2']);
  });

  it('同期より先に最上位へ戻されていても、記録で判定して discord を null にする', async () => {
    setup();
    await sync(reparented);
    expect(stored('A').discord).toBeNull();
  });

  it('AC-6: discord を持たない最上位の付け替えでは、付け替えたタスクへ書き込まない', async () => {
    setup();
    item('A', { ...stored('A'), discord: null });
    moveAUnderB();
    const before = stored('A');
    await sync(reparented);
    expect(stored('A')).toBe(before);
    expect(rest.editMessage.mock.calls.map(([thread]) => thread)).toEqual(['thread2']);
  });

  it('AC-7: 最上位でないタスクの付け替えでは、discord を書かず、付け替え前・後の最上位の要約を同期する', async () => {
    setup();
    // 最上位でないタスクに discord が残っていても、記録が最上位の付け替えでなければ触らない
    item('a1', { ...stored('a1'), parentId: 'B', ancestorIds: ['B'], discord: LINK });
    const before = stored('a1');
    await sync({
      type: 'item.parent_changed',
      itemId: 'a1',
      rootId: 'B',
      before: { parentId: 'A' },
      seq: 0,
    });
    expect(stored('a1')).toBe(before);
    expect(rest.editMessage.mock.calls.map(([thread]) => thread)).toEqual(['thread2', 'thread1']);
  });

  it('AC-8: 同じ記録が 2 回届いても 2 回目は A へ書き込まず、処理済みの記録も作らない', async () => {
    setup();
    moveAUnderB();
    await sync(reparented, 'e1');
    const after = stored('A');
    await sync(reparented, 'e1');
    expect(stored('A')).toBe(after);
    expect(synced()).toEqual([]);
  });

  it('AC-9: A が削除済みなら書き込まず、例外を投げない。B の要約は同期する', async () => {
    setup();
    fake.store.delete(`${T}/taskItems/A`);
    await expect(sync(reparented)).resolves.toBeUndefined();
    expect(fake.store.has(`${T}/taskItems/A`)).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    expect(rest.editMessage.mock.calls.map(([thread]) => thread)).toEqual(['thread2']);
  });

  it('AC-10: A の discord の更新が失敗したら warn に残し、例外を投げず、B の要約は同期する', async () => {
    setup();
    moveAUnderB();
    const collectionOf = fake.db.collection;
    const spy = vi.spyOn(fake.db, 'collection').mockImplementation((path: string) => {
      const col = collectionOf(path);
      return {
        ...col,
        doc: (id: string) => {
          const ref = col.doc(id);
          if (`${path}/${id}` !== `${T}/taskItems/A`) return ref;
          return {
            ...ref,
            update: async () => {
              throw new Error('UNAVAILABLE');
            },
          };
        },
      };
    });
    try {
      await expect(sync(reparented)).resolves.toBeUndefined();
    } finally {
      spy.mockRestore();
    }
    expect(warn).toHaveBeenCalledWith(
      '付け替えたタスクの Discord スレッドの結び付きを外せませんでした',
      expect.objectContaining({ teamId: 't1', itemId: 'A' })
    );
    expect(stored('A').discord).toEqual(LINK);
    expect(rest.editMessage.mock.calls.map(([thread]) => thread)).toEqual(['thread2']);
  });
});

describe('AC-95: 旧ブリーフのトリガーの停止', () => {
  it('functions/src/index.ts は旧ブリーフのトリガーを export せず、タスクのトリガーを export する', () => {
    const index = readFileSync(resolve(__dirname, '../../../functions/src/index.ts'), 'utf8');
    expect(index).not.toContain("'./briefs/discordTriggers'");
    expect(index).toContain("export * from './taskItems/discordTriggers';");
  });
});
