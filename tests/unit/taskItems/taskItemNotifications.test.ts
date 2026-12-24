import { defined } from '../../helpers/defined';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * タスクの作成・変更の通知（functions/src/notifications/taskItemNotifications.ts）。
 * Firestore は functions/src/lib/admin の db をインメモリの代替に、Discord への送信は記録するだけの関数に差し替える。
 * 通知の設定の読み方（notifyDiscord）と本文の組み立ては実物を通す。
 */

const fake = vi.hoisted(() => {
  type Data = Record<string, unknown>;
  const store = new Map<string, Data>();
  const snap = (path: string) => ({
    id: defined(path.split('/').pop()),
    exists: store.has(path),
    data: () => store.get(path),
  });
  const db = {
    doc: (path: string) => ({ get: async () => snap(path) }),
    collection: (path: string) => ({
      where: (field: string, _op: '==', value: unknown) => ({
        get: async () => ({
          docs: [...store.keys()]
            .filter((p) => p.startsWith(`${path}/`) && defined(store.get(p))[field] === value)
            .map(snap),
        }),
      }),
    }),
  };
  return { store, db };
});

const send = vi.hoisted(() => vi.fn(async (_channelId: string, _embed: unknown) => {}));
const warn = vi.hoisted(() => vi.fn());

vi.mock('../../../functions/src/lib/admin', () => ({ db: fake.db }));
vi.mock('../../../functions/src/discord/sendBotMessage', () => ({ sendBotChannelMessage: send }));
vi.mock('../../../functions/node_modules/firebase-functions/lib/esm/v2/index.mjs', () => ({
  logger: { warn },
}));

import {
  notifyTaskItemOperation,
  selectTaskItemNotice,
} from '../../../functions/src/notifications/taskItemNotifications';

const T = 'teams/t1';
/** Firestore の Timestamp の代わり（JST の日時） */
const ts = (jst: string) => ({ toMillis: () => new Date(`${jst}+09:00`).getTime() });
const allDay = (start: string, dueNextDay: string) => ({
  startAt: ts(`${start}T00:00:00`),
  dueAt: ts(`${dueNextDay}T00:00:00`),
  allDay: true,
});

let n = 0;
/** 変更の記録を保存して返す */
function record(data: Record<string, unknown>) {
  const e = { rootId: data.itemId, before: null, after: null, source: 'web', seq: 0, ...data };
  fake.store.set(`${T}/taskItemEvents/e${n++}`, e);
  return e;
}
const item = (id: string, data: Record<string, unknown>) =>
  fake.store.set(`${T}/taskItems/${id}`, { columnId: 'todo', assigneeId: null, ...data });

/** 送った Embed を「見出し」と「項目名: 値」にして返す */
const sent = () =>
  send.mock.calls.map(([, embed]) => {
    const e = embed as { title: string; fields: { name: string; value: string }[] };
    return [e.title, ...e.fields.map((f) => `${f.name}: ${f.value}`)];
  });

beforeEach(() => {
  fake.store.clear();
  send.mockReset();
  warn.mockReset();
  fake.store.set(`${T}/discord/config`, { channelId: 'ch1' });
  fake.store.set(`${T}/taskStatuses/todo`, { name: '未着手' });
  fake.store.set(`${T}/taskStatuses/doing`, { name: '作業中' });
  fake.store.set(`${T}/taskStatuses/done`, { name: '完了' });
  fake.store.set(`${T}/members/u1`, { displayName: '田中' });
  fake.store.set(`${T}/members/u2`, { displayName: '佐藤' });
});

describe('作成の通知', () => {
  it('AC-53: 単発タスクの作成で、タイトル・ステータス・担当を 1 通で送る', async () => {
    item('a', { title: '備品購入', assigneeId: 'u1' });
    await notifyTaskItemOperation(
      't1',
      record({ itemId: 'a', type: 'item.created', after: { title: '備品購入' }, opId: 'op1' })
    );
    expect(send).toHaveBeenCalledWith('ch1', expect.anything());
    expect(sent()).toEqual([
      ['📝 タスクが追加されました', 'タイトル: 備品購入', 'ステータス: 未着手', '担当: 田中'],
    ]);
  });

  it('AC-54: 進め方からの生成は、親の 1 通だけで「子タスク 5 件」を出す', async () => {
    item('p', { title: '動画A' });
    await notifyTaskItemOperation(
      't1',
      record({
        itemId: 'p',
        type: 'item.created',
        after: { title: '動画A', playbookId: 'pb', childCount: 5 },
        opId: 'op1',
      })
    );
    expect(sent()).toEqual([
      ['📝 タスクが追加されました', 'タイトル: 動画A', 'ステータス: 未着手', '子タスク: 5 件'],
    ]);
  });

  it('子の作成では最上位タスクのタイトルを出し、広がった親の記録（seq 1）では送らない', async () => {
    item('p', { title: '動画A' });
    item('c', { title: '台本' });
    const created = record({
      itemId: 'c',
      rootId: 'p',
      type: 'item.created',
      after: { title: '台本' },
      opId: 'op1',
    });
    const widened = record({
      itemId: 'p',
      type: 'item.dates_changed',
      before: allDay('2026-12-01', '2026-12-11'),
      after: allDay('2026-12-01', '2026-12-16'),
      opId: 'op1',
      seq: 1,
    });
    await notifyTaskItemOperation('t1', created);
    await notifyTaskItemOperation('t1', widened);
    expect(sent()).toEqual([
      ['📝 タスクが追加されました', 'タイトル: 台本', 'ステータス: 未着手', '親タスク: 動画A'],
    ]);
  });

  it('Discord からの作成は送らない', async () => {
    item('a', { title: '備品購入' });
    await notifyTaskItemOperation(
      't1',
      record({ itemId: 'a', type: 'item.created', after: { title: '備品購入' }, source: 'discord' })
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('AC-7: 通知より先に削除されたタスクの作成は送らない', async () => {
    await expect(
      notifyTaskItemOperation(
        't1',
        record({ itemId: 'gone', type: 'item.created', after: { title: 'a' }, opId: 'op1' })
      )
    ).resolves.toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });

  it('AC-59: notifyOnTaskCreate が false のチーム、連携の設定が無いチームには送らない', async () => {
    item('a', { title: '備品購入' });
    const created = record({ itemId: 'a', type: 'item.created', after: { title: '備品購入' } });
    fake.store.set(`${T}/discord/config`, { channelId: 'ch1', notifyOnTaskCreate: false });
    await notifyTaskItemOperation('t1', created);
    fake.store.delete(`${T}/discord/config`);
    await notifyTaskItemOperation('t1', created);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('変更の通知', () => {
  it('AC-55: 配下に及ぶ状態の変更は 1 通で、配下の件数を添える', async () => {
    item('p', { title: '動画A', columnId: 'done' });
    await notifyTaskItemOperation(
      't1',
      record({
        itemId: 'p',
        type: 'item.status_changed',
        before: 'todo',
        after: { columnId: 'done', descendantCount: 3 },
        opId: 'op1',
      })
    );
    expect(sent()).toEqual([
      [
        '✏️ タスクが更新されました',
        'タスク: 動画A',
        'ステータス: 未着手 → 完了（配下 3 件も同じ状態）',
      ],
    ]);
  });

  it('AC-3: 配下の件数が 1 以上の整数でない記録では、対象の状態の変更に配下の件数を添えない', async () => {
    item('p', { title: '動画A', columnId: 'done' });
    for (const descendantCount of [-1, '3', 0.5])
      await notifyTaskItemOperation(
        't1',
        record({
          itemId: 'p',
          type: 'item.status_changed',
          before: 'todo',
          after: { columnId: 'done', descendantCount },
          opId: `op${n}`,
        })
      );
    const plain = ['✏️ タスクが更新されました', 'タスク: 動画A', 'ステータス: 未着手 → 完了'];
    expect(sent()).toEqual([plain, plain, plain]);
  });

  it('AC-1: 対象の状態が変わらず配下だけが変わる状態の変更は、配下の件数だけを出して送る', async () => {
    item('p', { title: '動画A', columnId: 'done' });
    await notifyTaskItemOperation(
      't1',
      record({
        itemId: 'p',
        type: 'item.status_changed',
        before: 'done',
        after: { columnId: 'done', descendantCount: 3 },
        opId: 'op1',
      })
    );
    expect(sent()).toEqual([
      ['✏️ タスクが更新されました', 'タスク: 動画A', 'ステータス: 配下 3 件を 完了 にそろえた'],
    ]);
  });

  it('AC-2: 同じ操作のタイトルの変更と配下だけの状態の変更は、1 通に両方の行を出す', async () => {
    item('p', { title: '動画B', columnId: 'done' });
    const head = record({
      itemId: 'p',
      type: 'item.title_changed',
      before: '動画A',
      after: '動画B',
      opId: 'op1',
    });
    const below = record({
      itemId: 'p',
      type: 'item.status_changed',
      before: 'done',
      after: { columnId: 'done', descendantCount: 1 },
      opId: 'op1',
      seq: 1,
    });
    await notifyTaskItemOperation('t1', head);
    await notifyTaskItemOperation('t1', below);
    expect(sent()).toEqual([
      [
        '✏️ タスクが更新されました',
        'タスク: 動画B',
        'タイトル: 動画A → 動画B',
        'ステータス: 配下 1 件を 完了 にそろえた',
      ],
    ]);
  });

  it('AC-4: 変更前後の状態が同じで、配下の件数が 1 以上の整数でない状態の変更の記録は送らない', async () => {
    item('a', { title: '備品購入', columnId: 'done' });
    for (const after of [
      { columnId: 'done', descendantCount: 0 },
      { columnId: 'done' },
      { columnId: 'done', descendantCount: -1 },
      { columnId: 'done', descendantCount: '3' },
      { columnId: 'done', descendantCount: 0.5 },
    ])
      await notifyTaskItemOperation(
        't1',
        record({ itemId: 'a', type: 'item.status_changed', before: 'done', after, opId: `op${n}` })
      );
    expect(send).not.toHaveBeenCalled();
  });

  it('AC-5: notifyOnTaskUpdate が false のチームには、配下だけの状態の変更も送らない', async () => {
    item('p', { title: '動画A', columnId: 'done' });
    fake.store.set(`${T}/discord/config`, { channelId: 'ch1', notifyOnTaskUpdate: false });
    await notifyTaskItemOperation(
      't1',
      record({
        itemId: 'p',
        type: 'item.status_changed',
        before: 'done',
        after: { columnId: 'done', descendantCount: 3 },
        opId: 'op1',
      })
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('AC-56: 子の締切の変更で親が広がっても 1 通で、子の締切だけを出す', async () => {
    item('p', { title: '動画A' });
    item('c', { title: '台本' });
    const child = record({
      itemId: 'c',
      rootId: 'p',
      type: 'item.dates_changed',
      before: allDay('2026-12-05', '2026-12-11'),
      after: allDay('2026-12-05', '2026-12-16'),
      opId: 'op1',
    });
    const parent = record({
      itemId: 'p',
      type: 'item.dates_changed',
      before: allDay('2026-12-01', '2026-12-11'),
      after: allDay('2026-12-01', '2026-12-16'),
      opId: 'op1',
      seq: 1,
    });
    await notifyTaskItemOperation('t1', child);
    await notifyTaskItemOperation('t1', parent);
    expect(sent()).toEqual([
      ['✏️ タスクが更新されました', 'タスク: 台本', '締切: 2026/12/10 → 2026/12/15'],
    ]);
  });

  it('AC-57: タイトル・担当者・状態を同時に変えると 1 通で、3 項目の変更前 → 変更後を出す', async () => {
    item('a', { title: '備品を買う', columnId: 'doing', assigneeId: 'u2' });
    const op = { itemId: 'a', opId: 'op1', source: 'ai' };
    const records = [
      record({ ...op, type: 'item.title_changed', before: '備品購入', after: '備品を買う' }),
      record({ ...op, type: 'item.assignee_changed', before: 'u1', after: 'u2', seq: 1 }),
      record({
        ...op,
        type: 'item.status_changed',
        before: 'todo',
        after: { columnId: 'doing', descendantCount: 0 },
        seq: 2,
      }),
    ];
    for (const r of records) await notifyTaskItemOperation('t1', r);
    expect(sent()).toEqual([
      [
        '✏️ タスクが更新されました',
        'タスク: 備品を買う',
        'タイトル: 備品購入 → 備品を買う',
        '担当: 田中 → 佐藤',
        'ステータス: 未着手 → 作業中',
      ],
    ]);
  });

  it('先頭の記録がカテゴリの変更でも、同じ操作の担当者の変更を送る。担当なしは「なし」', async () => {
    item('a', { title: '備品購入' });
    const op = { itemId: 'a', opId: 'op1' };
    const head = record({ ...op, type: 'item.category_changed', before: null, after: 'cat1' });
    record({ ...op, type: 'item.assignee_changed', before: 'u1', after: null, seq: 1 });
    await notifyTaskItemOperation('t1', head);
    expect(sent()).toEqual([
      ['✏️ タスクが更新されました', 'タスク: 備品購入', '担当: 田中 → なし'],
    ]);
  });

  it('時刻つきの締切は時刻まで出し、締切を空にすると「なし」を出す', async () => {
    item('a', { title: '備品購入' });
    const timed = (due: string) => ({
      startAt: ts('2026-12-01T09:00:00'),
      dueAt: ts(due),
      allDay: false,
    });
    await notifyTaskItemOperation(
      't1',
      record({
        itemId: 'a',
        type: 'item.dates_changed',
        before: timed('2026-12-15T10:00:00'),
        after: timed('2026-12-15T18:30:00'),
      })
    );
    await notifyTaskItemOperation(
      't1',
      record({
        itemId: 'a',
        type: 'item.dates_changed',
        before: timed('2026-12-15T18:30:00'),
        after: null,
      })
    );
    expect(sent().map((s) => s[2])).toEqual([
      '締切: 2026/12/15 10:00 → 2026/12/15 18:30',
      '締切: 2026/12/15 18:30 → なし',
    ]);
  });

  it('AC-58: カテゴリだけ・開始だけの変更、親の付け替え、削除は送らない', async () => {
    item('a', { title: '備品購入' });
    const quiet = [
      record({
        itemId: 'a',
        type: 'item.category_changed',
        before: null,
        after: 'cat1',
        opId: 'o1',
      }),
      record({
        itemId: 'a',
        type: 'item.dates_changed',
        before: allDay('2026-12-05', '2026-12-11'),
        after: allDay('2026-12-03', '2026-12-11'),
        opId: 'o2',
      }),
      record({
        itemId: 'a',
        type: 'item.parent_changed',
        before: { parentId: null },
        after: { parentId: 'p', descendantCount: 0 },
        opId: 'o3',
      }),
      record({
        itemId: 'a',
        type: 'item.removed',
        before: { title: '備品購入' },
        after: { descendantCount: 0 },
        opId: 'o4',
      }),
    ];
    for (const r of quiet) await notifyTaskItemOperation('t1', r);
    expect(send).not.toHaveBeenCalled();
  });

  it('opId の無い記録は、その 1 件だけの操作として送る', async () => {
    item('a', { title: '備品を買う' });
    record({ itemId: 'a', type: 'item.assignee_changed', before: null, after: 'u1' });
    await notifyTaskItemOperation(
      't1',
      record({ itemId: 'a', type: 'item.title_changed', before: '備品購入', after: '備品を買う' })
    );
    expect(sent()).toEqual([
      ['✏️ タスクが更新されました', 'タスク: 備品を買う', 'タイトル: 備品購入 → 備品を買う'],
    ]);
  });

  it('AC-6: 通知より先に削除されたタスクの変更は送らない', async () => {
    await expect(
      notifyTaskItemOperation(
        't1',
        record({ itemId: 'gone', type: 'item.title_changed', before: 'a', after: 'b', opId: 'op1' })
      )
    ).resolves.toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });

  it('notifyOnTaskUpdate が false のチームには送らない', async () => {
    item('a', { title: 'b' });
    fake.store.set(`${T}/discord/config`, { channelId: 'ch1', notifyOnTaskUpdate: false });
    await notifyTaskItemOperation(
      't1',
      record({ itemId: 'a', type: 'item.title_changed', before: 'a', after: 'b', opId: 'op1' })
    );
    expect(send).not.toHaveBeenCalled();
  });
});

describe('送信の失敗', () => {
  it('AC-61: 送信が失敗しても例外を投げず、失敗をログに残す', async () => {
    item('a', { title: '備品購入' });
    const err = new Error('Discord 500');
    send.mockRejectedValueOnce(err);
    await expect(
      notifyTaskItemOperation(
        't1',
        record({ itemId: 'a', type: 'item.created', after: { title: '備品購入' }, opId: 'op1' })
      )
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('タスクの Discord 通知に失敗しました', {
      teamId: 't1',
      itemId: 'a',
      err,
    });
  });
});

describe('selectTaskItemNotice', () => {
  it('記録が無ければ送らない', () => {
    expect(selectTaskItemNotice([])).toBeNull();
  });
});
