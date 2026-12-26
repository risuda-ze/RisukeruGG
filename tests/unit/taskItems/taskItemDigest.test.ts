import { defined } from '../../helpers/defined';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * タスクの朝ダイジェストと締切前リマインド（functions/src/taskItems/taskItemDigest.ts・digest.ts）。
 * Firestore は functions/src/lib/admin の db をインメモリの代替に、Discord の REST は記録するだけの関数に差し替える。
 * 対象の絞り込み・本文の組み立て・メンションの解決は実物を通す。今日は 12/10（木）、digestTime は 09:00。
 */

const fake = vi.hoisted(() => {
  type Data = Record<string, unknown>;
  const store = new Map<string, Data>();
  const snap = (path: string) => ({
    id: defined(path.split('/').pop()),
    exists: store.has(path),
    data: () => store.get(path),
    get: (key: string) => store.get(path)?.[key],
    ref: { parent: { parent: { id: path.split('/')[1] } } },
  });
  const doc = (path: string) => ({
    get: async () => snap(path),
    update: async (patch: Data) => {
      store.set(path, { ...store.get(path), ...patch });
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
  const match = (field: string, op: string, value: unknown) => (d: Data) => {
    const v = d[field];
    if (op === 'in') return (value as unknown[]).includes(v);
    if (op === '>=') return (v as Date).getTime() >= (value as Date).getTime();
    if (op === '!=') return v !== undefined && v !== value;
    throw new Error(`unsupported op ${op}`);
  };
  const db = {
    doc,
    collection: (path: string) => ({
      doc: (id: string) => doc(`${path}/${id}`),
      get: async () => ({ docs: docsOf(path, () => true) }),
      where: (field: string, op: string, value: unknown) => ({
        get: async () => ({ docs: docsOf(path, match(field, op, value)) }),
      }),
    }),
    collectionGroup: (name: string) => ({
      where: (field: string, op: string, value: unknown) => ({
        get: async () => ({
          docs: [...store.keys()]
            .filter(
              (p) => p.split('/').at(-2) === name && match(field, op, value)(defined(store.get(p)))
            )
            .map(snap),
        }),
      }),
    }),
  };
  return { store, db };
});

const rest = vi.hoisted(() => ({ sendMessage: vi.fn() }));
const warn = vi.hoisted(() => vi.fn());

vi.mock('../../../functions/src/lib/admin', () => ({ db: fake.db }));
vi.mock('../../../functions/src/discord/rest', () => rest);
vi.mock('../../../functions/node_modules/firebase-functions/lib/esm/v2/index.mjs', () => ({
  logger: { warn, info: vi.fn() },
}));

import { digestRunId } from '../../../functions/src/discord/dates';
import { runTaskItemDigest } from '../../../functions/src/taskItems/taskItemDigest';
import {
  buildTaskItemDigest,
  buildTaskItemReminder,
  type DigestItem,
} from '../../../functions/src/taskItems/digest';

const NOW = new Date('2026-12-10T09:00:00+09:00');
const T = 'teams/t1';
/** Firestore の Timestamp の代わり（JST の日時） */
const ts = (jst: string) => ({ toDate: () => new Date(`${jst}+09:00`) });
/** 終日で、締切の日が day（MM-DD）のタスクの日時 */
const dueAllDay = (day: string) => {
  const start = new Date(`2026-${day}T00:00:00+09:00`);
  return {
    startAt: { toDate: () => start },
    dueAt: { toDate: () => new Date(start.getTime() + 86_400_000) },
    allDay: true,
  };
};

const item = (id: string, data: Record<string, unknown> = {}, team = T) =>
  fake.store.set(`${team}/taskItems/${id}`, {
    title: id,
    columnId: 'todo',
    assigneeId: null,
    startAt: null,
    dueAt: null,
    allDay: false,
    parentId: null,
    ancestorIds: [],
    order: 0,
    playbookId: null,
    discord: null,
    videoRequestId: null,
    thumbnailRequestId: null,
    ...data,
  });
const child = (id: string, parent: string, data: Record<string, unknown> = {}) =>
  item(id, { parentId: parent, ancestorIds: [parent], ...data });
let eventNo = 0;
const event = (data: Record<string, unknown>, at = '2026-12-09T20:00:00') =>
  fake.store.set(`${T}/taskItemEvents/e${eventNo++}`, {
    before: null,
    after: null,
    seq: 0,
    createdAt: new Date(`${at}+09:00`),
    ...data,
  });
const setConfig = (config: Record<string, unknown> | null, team = T) => {
  if (config) fake.store.set(`${team}/discord/config`, config);
  else fake.store.delete(`${team}/discord/config`);
};
const statuses = (team = T) => {
  fake.store.set(`${team}/taskStatuses/todo`, { name: '未着手', order: 0, role: null });
  fake.store.set(`${team}/taskStatuses/doing`, { name: '作業中', order: 1, role: null });
  fake.store.set(`${team}/taskStatuses/done`, { name: '完了', order: 3, role: 'done' });
};

const run = () => runTaskItemDigest(NOW);
/** ダイジェストの処理済みの記録のドキュメントのパス（全チーム） */
const runs = () => [...fake.store.keys()].filter((k) => k.includes('/discordDigestRuns/'));
const RUN_1210 = `${T}/discordDigestRuns/2026-12-10T09`;
type Payload = {
  content: string;
  components?: { components: { label: string; custom_id?: string }[] }[];
  allowed_mentions?: unknown;
};
const posts = () => rest.sendMessage.mock.calls.map(([ch, p]) => ({ ch, ...(p as Payload) }));
const digests = () => posts().filter((p) => p.content.includes('今日のタスク'));
const reminders = () => posts().filter((p) => p.content.startsWith('⏰'));
/** ダイジェストの節（見出し → 行） */
const sections = (content: string) =>
  Object.fromEntries(
    content
      .split('\n\n')
      .slice(1)
      .map((block) => {
        const [title, ...lines] = block.split('\n');
        return [title.replace(/\*\*/g, ''), lines];
      })
  );

beforeEach(() => {
  fake.store.clear();
  warn.mockReset();
  let n = 0;
  rest.sendMessage.mockReset().mockImplementation(async () => `msg${++n}`);
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.test');
  setConfig({
    guildId: 'g1',
    channelId: 'ch_notify',
    digestChannelId: 'ch_digest',
    digestTime: '09:00',
  });
  statuses();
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
  vi.unstubAllEnvs();
});

describe('朝ダイジェスト', () => {
  it('AC-98: 今日が締切・締切を過ぎています（1日超過）・担当が決まっていませんが出て、入力待ちの節は無い', async () => {
    item('a', { title: 'A', assigneeId: 'u_tanaka', ...dueAllDay('12-10') });
    item('b', { title: 'B', assigneeId: 'u_tanaka', ...dueAllDay('12-09') });
    item('c', { title: 'C', assigneeId: 'u_tanaka', ...dueAllDay('12-11') });
    item('d', { title: 'D' });
    await run();

    expect(digests()).toHaveLength(1);
    const [d] = digests();
    expect(d.ch).toBe('ch_digest');
    expect(d.content.split('\n')[0]).toBe('☀️ **今日のタスク**（12/10（木））');
    expect(sections(d.content)).toEqual({
      '📅 今日が締切': ['・A — <@111>'],
      '⚠️ 締切を過ぎています': ['・B — <@111>（1日超過）'],
      '👤 担当が決まっていません': ['・D — 担当未定'],
    });
    expect(d.content).not.toContain('入力待ち');
  });

  it('AC-99: 終日の締切 12/10（dueAt 12/11 0:00）は今日が締切に出て、時刻ありの締切 12/11 0:00 は出ない', async () => {
    item('allday', { title: '終日', assigneeId: 'u_sato', ...dueAllDay('12-10') });
    item('timed', {
      title: '時刻あり',
      assigneeId: 'u_sato',
      startAt: ts('2026-12-10T22:00:00'),
      dueAt: ts('2026-12-11T00:00:00'),
      allDay: false,
    });
    await run();
    expect(sections(digests()[0].content)).toEqual({ '📅 今日が締切': ['・終日 — 佐藤'] });
  });

  it('AC-100: 未完了の子を持つ親は出ず、未完了の子だけが対象。子がすべて完了した親は対象になる', async () => {
    item('p1', { title: '親1', assigneeId: 'u_sato', ...dueAllDay('12-10') });
    child('p1a', 'p1', { title: '未完了の子', assigneeId: 'u_sato', ...dueAllDay('12-10') });
    child('p1b', 'p1', { title: '完了の子', columnId: 'done', ...dueAllDay('12-10') });
    item('p2', { title: '親2', assigneeId: 'u_sato', ...dueAllDay('12-10') });
    child('p2a', 'p2', { title: '完了の子2', columnId: 'done', ...dueAllDay('12-10') });
    await run();
    expect(sections(digests()[0].content)).toEqual({
      '📅 今日が締切': ['・親1 › 未完了の子 — 佐藤', '・親2 — 佐藤'],
    });
  });

  it('AC-100: 最上位が完了の状態でも、未完了の子の行には最上位のタイトルを添える', async () => {
    item('p', { title: '完了した親', columnId: 'done' });
    child('c', 'p', { title: '戻した子', assigneeId: 'u_sato', ...dueAllDay('12-10') });
    await run();
    expect(sections(digests()[0].content)).toEqual({
      '📅 今日が締切': ['・完了した親 › 戻した子 — 佐藤'],
    });
  });

  it('AC-101: 締切 12/10 の単発タスク（担当者 田中）は「タイトル — 担当者」で出る', async () => {
    item('s', { title: '単発', assigneeId: 'u_tanaka', ...dueAllDay('12-10') });
    await run();
    expect(sections(digests()[0].content)['📅 今日が締切']).toEqual(['・単発 — <@111>']);
  });

  it('AC-102: 完了の状態のタスクだけのとき、該当する節が 1 つも無いときは投稿しない', async () => {
    item('x', { columnId: 'done', ...dueAllDay('12-10') });
    await run();
    // 同じ予定時刻の 2 回目として飛ばされないよう、処理済みの記録を消してから呼ぶ
    fake.store.delete(RUN_1210);
    item('y', { title: 'Y', assigneeId: 'u_sato', ...dueAllDay('12-20') });
    await run();
    expect(rest.sendMessage).not.toHaveBeenCalled();
  });

  it('AC-103: 昨日からの変更に、新しい最上位タスク・最上位ごとの完了の件数・担当の変更の件数が出る', async () => {
    item('gen', { title: '動画B', playbookId: 'pb1', assigneeId: 'u_sato' });
    child('g1', 'gen', { title: '撮影', assigneeId: 'u_sato' });
    item('old', { title: '動画A', assigneeId: 'u_sato' });
    child('o1', 'old', { columnId: 'done' });
    child('o2', 'old', { columnId: 'done' });
    child('o3', 'old', { assigneeId: 'u_sato' });
    event({
      type: 'item.created',
      itemId: 'gen',
      rootId: 'gen',
      after: { title: '動画B', playbookId: 'pb1', childCount: 1 },
    });
    for (const id of ['o1', 'o2']) {
      event({
        type: 'item.status_changed',
        itemId: id,
        rootId: 'old',
        before: 'todo',
        after: { columnId: 'done', descendantCount: 0 },
      });
    }
    // 完了以外への変更、子の作成は数えない
    event({
      type: 'item.status_changed',
      itemId: 'o3',
      rootId: 'old',
      before: 'todo',
      after: { columnId: 'doing', descendantCount: 0 },
    });
    event({ type: 'item.created', itemId: 'o3', rootId: 'old', after: { title: 'o3' } });
    event({
      type: 'item.assignee_changed',
      itemId: 'o3',
      rootId: 'old',
      before: null,
      after: 'u_sato',
    });
    // 24 時間より前の記録は数えない
    event({ type: 'item.assignee_changed', itemId: 'o3', rootId: 'old' }, '2026-12-09T08:59:59');
    await run();
    expect(sections(digests()[0].content)['🕘 昨日からの変更']).toEqual([
      '・新しいタスク「動画B」',
      '・「動画A」で 2 件が完了',
      '・担当の変更 1 件',
    ]);
  });

  it('AC-103: 新しい最上位タスクが 6 件以上なら件数だけを出す。削除済みの最上位の完了は行にしない', async () => {
    for (let i = 0; i < 6; i++) {
      event({ type: 'item.created', itemId: `n${i}`, rootId: `n${i}`, after: { title: `N${i}` } });
    }
    event({
      type: 'item.status_changed',
      itemId: 'gone',
      rootId: 'gone',
      after: { columnId: 'done' },
    });
    await run();
    expect(sections(digests()[0].content)).toEqual({
      '🕘 昨日からの変更': ['・新しいタスク 6 件'],
    });
  });

  it('2,000 文字を超える分は切り捨てる', async () => {
    for (let i = 0; i < 60; i++) item(`t${i}`, { title: `長いタイトル${'あ'.repeat(30)}${i}` });
    await run();
    const content = digests()[0].content;
    expect(content.length).toBe(1988);
    expect(content.endsWith('…')).toBe(true);
  });
});

describe('締切前リマインド', () => {
  it('AC-104: 未設定のチームでは、締切 12/11 のタスクに「（明日）」と完了ボタン付きのリマインドが、最上位のスレッドに届く', async () => {
    item('root', {
      title: '動画A',
      playbookId: 'pb1',
      discord: { threadId: 'thread1', summaryMessageId: 'sum1', channelId: 'ch_brief' },
    });
    child('c1', 'root', { title: '編集', assigneeId: 'u_tanaka', ...dueAllDay('12-11') });
    await run();
    expect(reminders()).toEqual([
      {
        ch: 'thread1',
        content:
          '⏰ <@111> **【編集】** の締切は 12/11（明日）です\n🔗 https://app.test/gantt?item=c1',
        components: [
          {
            type: 1,
            components: [{ type: 2, style: 3, label: '完了', custom_id: 'item_done:t1:c1' }],
          },
        ],
        allowed_mentions: { parse: ['users'] },
      },
    ]);
  });

  it('AC-105: [0, 3] のチームでは、12/10 に「（今日）」、12/13 に「（3日後）」が届き、12/11 には届かない', async () => {
    setConfig({
      guildId: 'g1',
      channelId: 'ch_notify',
      digestTime: '09:00',
      taskReminderDays: [0, 3],
    });
    item('d10', { title: '10日', assigneeId: 'u_sato', ...dueAllDay('12-10') });
    item('d11', { title: '11日', assigneeId: 'u_sato', ...dueAllDay('12-11') });
    item('d13', { title: '13日', assigneeId: 'u_sato', ...dueAllDay('12-13') });
    await run();
    expect(reminders().map((r) => [r.ch, r.content.split('\n')[0]])).toEqual([
      ['ch_notify', '⏰ 佐藤 **【10日】** の締切は 12/10（今日）です'],
      ['ch_notify', '⏰ 佐藤 **【13日】** の締切は 12/13（3日後）です'],
    ]);
    expect(sections(digests()[0].content)['📅 今日が締切']).toEqual(['・10日 — 佐藤']);
  });

  it('AC-106: [] のチームにはリマインドを送らず、ダイジェストは送る', async () => {
    setConfig({ guildId: 'g1', channelId: 'ch_notify', digestTime: '09:00', taskReminderDays: [] });
    item('d11', { title: '11日', assigneeId: 'u_sato', ...dueAllDay('12-11') });
    item('none', { title: '担当なし' });
    await run();
    expect(reminders()).toEqual([]);
    expect(digests()).toHaveLength(1);
  });

  it('AC-107: 担当者なしの単発タスクには、ダイジェストの送信先へ「担当未定」のリマインドが届く', async () => {
    setConfig({
      guildId: 'g1',
      channelId: 'ch_notify',
      digestChannelId: 'ch_digest',
      digestTime: '09:00',
      taskReminderDays: [1],
    });
    item('s', { title: '単発', ...dueAllDay('12-11') });
    await run();
    expect(reminders()).toHaveLength(1);
    expect(reminders()[0].ch).toBe('ch_digest');
    expect(reminders()[0].content).toMatch(/^⏰ 担当未定 \*\*【単発】\*\*/);
    expect(reminders()[0].content).not.toContain('<@');
  });

  it('AC-108: 動画依頼のタスクにはリマインドが届くが完了ボタンは付かず、担当が決まっていませんに出ない', async () => {
    item('video', { title: '動画', videoRequestId: 'vr1', ...dueAllDay('12-11') });
    item('thumb', { title: 'サムネ', thumbnailRequestId: 'vr1', ...dueAllDay('12-11') });
    await run();
    expect(reminders().map((r) => r.components)).toEqual([[], []]);
    expect(digests()).toEqual([]);
  });

  it('AC-109: 進め方の工程の reminderDaysBefore（5）は読まず、締切 12/15 の子には 12/10 に届かない', async () => {
    item('root', { title: '親', playbookId: 'pb1' });
    child('c', 'root', {
      title: '子',
      assigneeId: 'u_sato',
      reminderDaysBefore: 5,
      ...dueAllDay('12-15'),
    });
    await run();
    expect(reminders()).toEqual([]);
    await runTaskItemDigest(new Date('2026-12-14T09:00:00+09:00'));
    expect(reminders().map((r) => r.content.split('\n')[0])).toEqual([
      '⏰ 佐藤 **【子】** の締切は 12/15（明日）です',
    ]);
  });

  it('完了の状態が 0 個のチームでは、完了ボタンを付けない', async () => {
    fake.store.set(`${T}/taskStatuses/done`, { name: '完了', order: 3, role: null });
    item('s', { title: '単発', assigneeId: 'u_sato', ...dueAllDay('12-11') });
    await run();
    expect(reminders()[0].components).toEqual([]);
  });
});

describe('対象のチーム', () => {
  it('digestTime の時（JST）と一致したときだけ送る。0 時は 00:00 のチームに送る', async () => {
    setConfig({ guildId: 'g1', channelId: 'ch_notify', digestTime: '00:00' });
    item('a', { title: 'A', ...dueAllDay('12-10') });
    await runTaskItemDigest(new Date('2026-12-10T00:59:00+09:00'));
    await runTaskItemDigest(new Date('2026-12-10T01:00:00+09:00'));
    expect(digests().map((d) => d.ch)).toEqual(['ch_notify']);
  });

  it.each([
    [
      'digestEnabled が false',
      { guildId: 'g1', channelId: 'ch_notify', digestTime: '09:00', digestEnabled: false },
    ],
    ['digestTime が現在の時と違う', { guildId: 'g1', channelId: 'ch_notify', digestTime: '10:00' }],
    ['連携の設定が無い', null],
  ])('AC-110: %s のチームには、ダイジェストもリマインドも届かない', async (_label, config) => {
    setConfig(config);
    item('a', { title: 'A', assigneeId: 'u_sato', ...dueAllDay('12-10') });
    item('b', { title: 'B', assigneeId: 'u_sato', ...dueAllDay('12-11') });
    await run();
    expect(rest.sendMessage).not.toHaveBeenCalled();
  });

  it('AC-111: functions/src/index.ts は旧 briefDigest を export せず、新しいダイジェストを export する', () => {
    const index = readFileSync(resolve(__dirname, '../../../functions/src/index.ts'), 'utf8');
    expect(index).not.toContain("'./briefs/briefDigest'");
    expect(index).toContain("export * from './taskItems/taskItemDigest';");
  });

  it('1 チームの処理が失敗しても、ログに残してほかのチームの処理を続ける', async () => {
    setConfig({ guildId: 'g2', channelId: 'ch_t2', digestTime: '09:00' }, 'teams/t2');
    statuses('teams/t2');
    item('t2a', { title: 'T2', ...dueAllDay('12-10') }, 'teams/t2');
    // t1 のダイジェストの送信だけを例外にする
    rest.sendMessage.mockImplementation(async (ch: string) => {
      if (ch === 'ch_digest') throw new Error('network');
      return 'ok';
    });
    item('a', { title: 'A', ...dueAllDay('12-10') });
    await run();
    expect(warn).toHaveBeenCalledWith(
      'タスクのダイジェストの送信に失敗しました',
      expect.objectContaining({ teamId: 't1' })
    );
    expect(posts().filter((p) => p.ch === 'ch_t2')).toHaveLength(1);
  });

  it('送信が失敗を返しても例外を投げず、タスクは変わらない', async () => {
    rest.sendMessage.mockResolvedValue(null);
    item('a', { title: 'A', assigneeId: 'u_sato', ...dueAllDay('12-11') });
    const before = { ...fake.store.get(`${T}/taskItems/a`) };
    await expect(run()).resolves.toBeUndefined();
    expect(fake.store.get(`${T}/taskItems/a`)).toEqual(before);
  });
});

describe('同じ予定時刻の起動が 2 回届いたとき（IN-027-3）', () => {
  /** 今日が締切のタスク 1 件と、1 日前のリマインド対象 1 件 */
  function targets(team = T) {
    item('a', { title: 'A', assigneeId: 'u_sato', ...dueAllDay('12-10') }, team);
    item('b', { title: 'B', assigneeId: 'u_sato', ...dueAllDay('12-11') }, team);
  }

  it('AC-10・AC-11: 同じ予定時刻の 2 回目は送らず、翌日の予定時刻ではもう一度送る', async () => {
    targets();
    await Promise.all([run(), run()]);
    await run();
    expect(digests()).toHaveLength(1);
    expect(reminders()).toHaveLength(1);
    expect(runs()).toEqual([RUN_1210]);

    await runTaskItemDigest(new Date('2026-12-11T09:00:00+09:00'));
    expect(digests()).toHaveLength(2);
    expect(runs()).toEqual([RUN_1210, `${T}/discordDigestRuns/2026-12-11T09`]);
  });

  it.each<[string, Record<string, unknown>]>([
    ['(a) guildId が無い', { channelId: 'ch_notify', digestTime: '09:00' }],
    [
      '(b) digestEnabled が false',
      { guildId: 'g1', channelId: 'ch_notify', digestTime: '09:00', digestEnabled: false },
    ],
    [
      '(c) digestTime の時が now と違う',
      { guildId: 'g1', channelId: 'ch_notify', digestTime: '10:00' },
    ],
    ['(d) digestChannelId も channelId も無い', { guildId: 'g1', digestTime: '09:00' }],
  ])('AC-12: %s チームには、処理済みの記録を作らず、投稿もしない', async (_label, config) => {
    setConfig(config);
    targets();
    await run();
    expect(runs()).toEqual([]);
    expect(rest.sendMessage).not.toHaveBeenCalled();
  });

  it('AC-13: 片方のチームの処理済みの記録の作成が別の理由で失敗しても、warn に残してもう片方には送る', async () => {
    setConfig({ guildId: 'g2', channelId: 'ch_t2', digestTime: '09:00' }, 'teams/t2');
    statuses('teams/t2');
    targets();
    item('t2a', { title: 'T2', ...dueAllDay('12-10') }, 'teams/t2');
    const failure = Object.assign(new Error('UNAVAILABLE'), { code: 14 });
    const original = fake.db.doc;
    const spy = vi.spyOn(fake.db, 'doc').mockImplementation((path: string) =>
      path.startsWith(`${T}/discordDigestRuns/`)
        ? {
            ...original(path),
            create: async () => {
              throw failure;
            },
          }
        : original(path)
    );
    try {
      await expect(run()).resolves.toBeUndefined();
    } finally {
      spy.mockRestore();
    }
    expect(warn.mock.calls).toEqual([
      ['タスクのダイジェストの送信に失敗しました', { teamId: 't1', err: failure }],
    ]);
    expect(posts().map((p) => p.ch)).toEqual(['ch_t2']);
    expect(runs()).toEqual(['teams/t2/discordDigestRuns/2026-12-10T09']);
  });

  it('AC-18: 未完了の状態が 0 個の対象チームにも、投稿せずに処理済みの記録を作る', async () => {
    for (const id of ['todo', 'doing'])
      fake.store.set(`${T}/taskStatuses/${id}`, { name: id, order: 0, role: 'done' });
    targets();
    await run();
    expect(rest.sendMessage).not.toHaveBeenCalled();
    expect(runs()).toEqual([RUN_1210]);
  });

  it('AC-19: 投稿する内容が無い対象チームにも、投稿せずに処理済みの記録を作る', async () => {
    item('y', { title: 'Y', assigneeId: 'u_sato', ...dueAllDay('12-20') });
    await run();
    expect(rest.sendMessage).not.toHaveBeenCalled();
    expect(runs()).toEqual([RUN_1210]);
  });

  it.each<[string, () => Promise<string | null>]>([
    [
      '例外',
      async () => {
        throw new Error('network');
      },
    ],
    ['失敗（実物の sendMessage と同じ null）', async () => null],
  ])(
    'AC-20: 1 回目の投稿が%sで失敗した後、同じ予定時刻の 2 回目では投稿し直さない',
    async (_label, fail) => {
      targets();
      rest.sendMessage.mockImplementation(fail);
      await expect(run()).resolves.toBeUndefined();
      const calls = rest.sendMessage.mock.calls.length;
      expect(calls).toBeGreaterThan(0);
      expect(digests()).toHaveLength(1);

      rest.sendMessage.mockImplementation(async () => 'ok');
      await expect(run()).resolves.toBeUndefined();
      expect(rest.sendMessage).toHaveBeenCalledTimes(calls);
    }
  );

  it('処理済みの記録の ID は、予定時刻の JST の日付と時（日付をまたぐ UTC でも JST で決める）', () => {
    expect(digestRunId(NOW)).toBe('2026-12-10T09');
    expect(digestRunId(new Date('2026-12-09T15:00:00Z'))).toBe('2026-12-10T00');
    expect(digestRunId(new Date('2026-12-10T14:59:59Z'))).toBe('2026-12-10T23');
  });
});

describe('呼び出し側が守る前提が崩れたとき', () => {
  const child: DigestItem = {
    id: 'c',
    title: '子',
    columnId: 'todo',
    assigneeId: null,
    startAt: null,
    dueAt: null,
    allDay: true,
    parentId: 'r',
    order: 0,
    rootId: 'r',
    videoTask: false,
  };

  it('子の最上位のタイトルが rootTitles に無ければ、「undefined」を本文に出さず例外にする', () => {
    expect(() =>
      buildTaskItemDigest({
        targets: [child],
        events: [],
        rootTitles: new Map(),
        doneStatusIds: new Set(),
        memberLabel: () => '担当未定',
        now: NOW,
      })
    ).toThrow('最上位タスク r のタイトルが rootTitles にありません');
  });

  it('締切のないタスクのリマインドは、日付を作らず例外にする', () => {
    expect(() =>
      buildTaskItemReminder({
        teamId: 't1',
        item: child,
        days: 1,
        assigneeLabel: '担当未定',
        url: 'https://example.com',
        withDoneButton: false,
      })
    ).toThrow('締切のないタスク c のリマインドは作れません');
  });
});
