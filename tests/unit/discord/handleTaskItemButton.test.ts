// @vitest-environment node
import { defined } from '../../helpers/defined';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryTaskItemsPort } from '../taskItems/memoryPort';

/**
 * タスクの完了ボタンの受け口（handlers/handleTaskItemButton.ts）。
 * 操作層は実物をメモリのポートで通し、権限の判定を画面と同じにする。
 * 連携の設定・状態の読み込みと、操作者の照合は代役に差し替える。
 */

type Status = { id: string; order: number; role: 'done' | null };

const state = vi.hoisted(
  (): { port: unknown; config: { guildId: string } | null; statuses: Status[] } => ({
    port: null,
    config: { guildId: 'g1' },
    statuses: [],
  })
);
const resolveDiscordActor = vi.hoisted(() => vi.fn());

vi.mock('@/lib/firebase/admin', () => ({
  getAdminFirestore: () => ({
    doc: () => ({
      get: async () => ({ exists: state.config !== null, data: () => state.config ?? undefined }),
    }),
    collection: () => ({
      get: async () => ({
        docs: state.statuses.map((s) => ({ id: s.id, get: (key: keyof Status) => s[key] })),
      }),
    }),
  }),
}));
vi.mock('@/lib/repositories/taskItemsAdmin', () => ({
  AdminTaskItemsPort: class {
    constructor() {
      return state.port as object;
    }
  },
}));
vi.mock('@/lib/discord/resolveActor', () => ({ resolveDiscordActor }));

import { handleTaskItemButton } from '@/app/api/discord/interactions/handlers/handleTaskItemButton';

let port: MemoryTaskItemsPort;
const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));

const press = (over: Partial<Parameters<typeof handleTaskItemButton>[0]> = {}) =>
  handleTaskItemButton({
    teamId: 't1',
    itemId: 'task',
    guildId: 'g1',
    discordUserId: '42',
    discordUsername: 'Taro_01',
    appId: 'app',
    token: 'tok',
    ...over,
  });

/** Discord へ送った内容。follow-up（POST）と元メッセージの書き換え（PATCH）に分ける */
function discordCalls() {
  const calls = fetchMock.mock.calls.map(([url, init]) => ({
    url,
    method: init.method,
    body: JSON.parse(init.body as string) as { content: string; components?: unknown[] },
  }));
  return {
    replies: calls.filter((c) => c.method === 'POST').map((c) => c.body.content),
    edits: calls.filter((c) => c.method === 'PATCH').map((c) => c.body),
  };
}
const actor = (uid: string, role: 'member' | 'staff') =>
  resolveDiscordActor.mockResolvedValue({ ok: true, uid, role });

beforeEach(() => {
  port = new MemoryTaskItemsPort();
  state.port = port;
  state.config = { guildId: 'g1' };
  state.statuses = [
    { id: 'col_todo', order: 0, role: null },
    { id: 'col_done', order: 3, role: 'done' },
  ];
  resolveDiscordActor.mockReset();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  port.put({ id: 'task', title: '撮影', assigneeId: 'u_staff' });
});
afterEach(() => vi.unstubAllGlobals());

const PERMISSION = '❌ 完了にできるのは、メンバーと、このタスクを担当しているスタッフだけです。';

describe('完了ボタン', () => {
  it('AC-85: 登録済みのメンバーが押すと、完了にして記録を残し、元のメッセージを「完了しました」に書き換えてボタンを外す', async () => {
    actor('u_member', 'member');
    await press();

    expect(resolveDiscordActor).toHaveBeenCalledWith(expect.anything(), 't1', '42', 'Taro_01');
    expect(port.items.get('task')).toMatchObject({ columnId: 'col_done', updatedBy: 'u_member' });
    expect(port.events).toHaveLength(1);
    expect(port.events[0]).toMatchObject({
      type: 'item.status_changed',
      itemId: 'task',
      actorId: 'u_member',
      source: 'discord',
      seq: 0,
    });
    const { replies, edits } = discordCalls();
    expect(replies).toEqual([]);
    expect(edits).toEqual([{ content: '✅ **【撮影】** 完了しました', components: [] }]);
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://discord.com/api/v10/webhooks/app/tok/messages/@original'
    );
  });

  it('AC-85: メンバーが子を持つタスクを完了にすると、配下も完了になる', async () => {
    port.put({ id: 'kid', parentId: 'task', ancestorIds: ['task'] });
    actor('u_member', 'member');
    await press();
    expect(defined(port.items.get('kid')).columnId).toBe('col_done');
    expect(port.events).toHaveLength(1);
  });

  it('付け替えで discord を外した元の最上位の子でも、通知の完了ボタンで完了になる（IN-024-7 の AC-5）', async () => {
    // A は元の最上位。別のタスク B の下へ付け替え、discord は null になった
    port.put({ id: 'B' });
    port.put({ id: 'A', parentId: 'B', ancestorIds: ['B'], discord: null });
    port.put({ id: 'task', title: '撮影', parentId: 'A', ancestorIds: ['B', 'A'] });
    actor('u_member', 'member');
    await press();
    expect(defined(port.items.get('task')).columnId).toBe('col_done');
    expect(discordCalls().edits).toEqual([
      { content: '✅ **【撮影】** 完了しました', components: [] },
    ]);
  });

  it('AC-86: 担当スタッフが、子を持たない担当タスクを押すと、AC-85 と同じ結果になる', async () => {
    actor('u_staff', 'staff');
    await press();
    expect(port.items.get('task')).toMatchObject({ columnId: 'col_done', updatedBy: 'u_staff' });
    expect(port.events[0]).toMatchObject({ actorId: 'u_staff', source: 'discord' });
    expect(discordCalls().edits).toEqual([
      { content: '✅ **【撮影】** 完了しました', components: [] },
    ]);
  });

  it('AC-87: 担当者でないスタッフが押しても変わらず、理由を返して元のメッセージは書き換えない', async () => {
    actor('u_other_staff', 'staff');
    await press();
    expect(defined(port.items.get('task')).columnId).toBe('col_todo');
    expect(port.events).toEqual([]);
    expect(discordCalls()).toEqual({ replies: [PERMISSION], edits: [] });
  });

  it('AC-123: 担当スタッフが、子を 1 件持つ担当タスクを押しても、タスクと子は変わらない', async () => {
    port.put({ id: 'kid', parentId: 'task', ancestorIds: ['task'] });
    actor('u_staff', 'staff');
    await press();
    expect(defined(port.items.get('task')).columnId).toBe('col_todo');
    expect(defined(port.items.get('kid')).columnId).toBe('col_todo');
    expect(discordCalls()).toEqual({ replies: [PERMISSION], edits: [] });
  });

  it('AC-88: Discord ユーザー名を登録していない人が押すと、登録を案内して何も変えない', async () => {
    resolveDiscordActor.mockResolvedValue({ ok: false, reason: 'unregistered' });
    await press();
    expect(port.commits).toEqual([]);
    expect(discordCalls()).toEqual({
      replies: [
        '❌ Discord ユーザー名が登録されていないため、操作できません。RisukeruGG の個人設定で登録してください。',
      ],
      edits: [],
    });
  });

  it('AC-89: 同じ Discord ユーザー名が複数の所属者に登録されていると、その旨を返して何も変えない', async () => {
    resolveDiscordActor.mockResolvedValue({ ok: false, reason: 'ambiguous' });
    await press();
    expect(port.commits).toEqual([]);
    expect(discordCalls()).toEqual({
      replies: ['❌ 同じ Discord ユーザー名が複数の所属者に登録されているため、操作できません。'],
      edits: [],
    });
  });

  it.each([
    ['メンバー', { ok: true, uid: 'u_member', role: 'member' }],
    ['登録していない所属者', { ok: false, reason: 'unregistered' }],
  ])(
    'AC-90: すでに完了のタスクのボタンを%sが押しても、書き換えも返信もしない',
    async (_who, result) => {
      port.put({ id: 'task', title: '撮影', columnId: 'col_done' });
      resolveDiscordActor.mockResolvedValue(result);
      await press();
      expect(port.commits).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it('AC-90: 完了の状態が複数あるとき、order が最小でない完了の状態のタスクにも反応しない', async () => {
    state.statuses.push({ id: 'col_published', order: 4, role: 'done' });
    port.put({ id: 'task', columnId: 'col_published' });
    actor('u_member', 'member');
    await press();
    expect(port.commits).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('AC-91: 完了の状態が 2 つ（order 3 と 4）あるチームでは、order が 3 の状態にする', async () => {
    state.statuses = [
      { id: 'col_published', order: 4, role: 'done' },
      { id: 'col_todo', order: 0, role: null },
      { id: 'col_done', order: 3, role: 'done' },
    ];
    actor('u_member', 'member');
    await press();
    expect(defined(port.items.get('task')).columnId).toBe('col_done');
  });

  it.each([
    ['別のサーバー', { guildId: 'g_other' }],
    ['連携の設定が無いチーム', null],
  ])('AC-92: %sからの操作は、照合せずに拒否して何も変えない', async (_label, config) => {
    state.config = config;
    actor('u_member', 'member');
    await press();
    expect(port.commits).toEqual([]);
    expect(resolveDiscordActor).not.toHaveBeenCalled();
    expect(discordCalls()).toEqual({
      replies: ['❌ このサーバーはチームに連携されていません。'],
      edits: [],
    });
  });

  it('AC-83: 削除済みのタスクのボタンを押すと「タスクが見つかりません」と返る', async () => {
    actor('u_member', 'member');
    await press({ itemId: 'deleted' });
    expect(discordCalls()).toEqual({ replies: ['❌ タスクが見つかりません。'], edits: [] });
  });

  it('完了の状態が 0 個のチームでは「完了の状態が設定されていません」と返る', async () => {
    state.statuses = [{ id: 'col_todo', order: 0, role: null }];
    actor('u_member', 'member');
    await press();
    expect(port.commits).toEqual([]);
    expect(discordCalls()).toEqual({ replies: ['❌ 完了の状態が設定されていません。'], edits: [] });
  });

  it('保存が失敗したら、失敗を返して元のメッセージは書き換えない', async () => {
    actor('u_member', 'member');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(port, 'commit').mockRejectedValue(new Error('unavailable'));
    await press();
    expect(discordCalls()).toEqual({
      replies: ['❌ 操作に失敗しました。時間をおいて再度お試しください。'],
      edits: [],
    });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('タスクの読み込みが失敗したら、ログに残して失敗を返し、何も変えない', async () => {
    actor('u_member', 'member');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(port, 'getItem').mockRejectedValue(new Error('unavailable'));
    await press();
    expect(port.commits).toEqual([]);
    expect(discordCalls()).toEqual({
      replies: ['❌ 操作に失敗しました。時間をおいて再度お試しください。'],
      edits: [],
    });
    expect(error).toHaveBeenCalledWith('完了ボタンの処理に失敗しました:', expect.any(Error));
    error.mockRestore();
  });
});
