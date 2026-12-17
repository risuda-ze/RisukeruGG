// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskStatus } from '@/types/entities';
import { MemoryTaskItemsPort } from '../taskItems/memoryPort';

/**
 * `/risukerugg` の提案の「登録する」（handlers/handleButtonClick.ts の confirm）。
 * タスクの登録・更新は実物の操作層をメモリのポートで通し、照合・セッション・スケジュールの登録は代役に差し替える。
 * Firestore の代役は所属者の読み込みだけに答え、旧 `tasks` を含め、ポート以外から書き込まないことを確かめる。
 */

/** 2026 年 12 月 day 日の JST の 00:00（実行環境の時刻帯に依らない） */
const jst = (day: number) => new Date(Date.UTC(2026, 11, day, -9));

const status = (id: string, name: string, order: number): TaskStatus => ({
  id,
  name,
  order,
  color: '#000',
  role: null,
  icon: null,
  createdAt: new Date(0),
});

const state = vi.hoisted(() => ({
  port: null as unknown,
  session: null as Record<string, unknown> | null,
}));
const resolveDiscordActor = vi.hoisted(() => vi.fn());
const registerSchedule = vi.hoisted(() => vi.fn(async () => 'sch_1'));
const deleteSession = vi.hoisted(() => vi.fn(async () => {}));
/** Firestore で読んだコレクションのパス */
const readPaths = vi.hoisted(() => [] as string[]);

vi.mock('@/lib/firebase/admin', () => ({
  getAdminFirestore: () => ({
    collection: (path: string) => ({
      get: async () => {
        readPaths.push(path);
        return { docs: [{ id: 'u_member', data: () => ({ displayName: 'メンバー' }) }] };
      },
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
vi.mock('@/app/api/discord/interactions/sessionManager', () => ({
  getSession: async () => state.session,
  deleteSession,
  clearPendingProposals: async () => {},
}));
vi.mock('@/app/api/discord/interactions/register/registerSchedule', () => ({ registerSchedule }));
vi.mock('@/app/api/discord/interactions/register/registerCollab', () => ({
  registerCollab: async () => 'collab_1',
}));
const loadTaskLookups = vi.hoisted(() =>
  vi.fn(async () => ({
    statuses: [status('col_todo', '未着手', 0), status('col_doing', '作業中', 1)],
    members: [
      { userId: 'u_member', displayName: 'メンバー', role: 'member' },
      { userId: 'u_tanaka', displayName: '田中', role: 'member' },
    ],
    categories: [],
  }))
);
vi.mock('@/app/api/discord/interactions/taskLookups', () => ({ loadTaskLookups }));

import { handleButtonClick } from '@/app/api/discord/interactions/handlers/handleButtonClick';

let port: MemoryTaskItemsPort;
const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));

const TASK = { type: 'task', title: 'サムネ作成' };
const SCHEDULE = {
  type: 'schedule',
  title: '配信',
  startAt: '2026-12-20T20:00:00+09:00',
  endAt: '2026-12-20T22:00:00+09:00',
};

function propose(...pendingProposals: Array<Record<string, unknown>>) {
  state.session = {
    guildId: 'g1',
    teamId: 't1',
    messages: [],
    pendingProposals,
    initiatorDiscordUserId: '42',
  };
}
const confirm = () =>
  handleButtonClick({
    action: 'confirm',
    guildId: 'g1',
    discordUserId: '42',
    discordUsername: 'Taro_01',
    appId: 'app',
    token: 'tok',
  });
const replies = () =>
  fetchMock.mock.calls.map(
    ([, init]) => (JSON.parse(init.body as string) as { content: string }).content
  );
const actor = (uid: string, role: 'member' | 'staff') =>
  resolveDiscordActor.mockResolvedValue({ ok: true, uid, role });

beforeEach(() => {
  port = new MemoryTaskItemsPort();
  state.port = port;
  resolveDiscordActor.mockReset();
  registerSchedule.mockClear();
  deleteSession.mockClear();
  loadTaskLookups.mockClear();
  readPaths.length = 0;
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('/risukerugg の登録', () => {
  it('AC-44: 登録済みのメンバーが task を確定すると、本人の UID・source discord で単発タスクができる', async () => {
    actor('u_member', 'member');
    propose(TASK);
    await confirm();

    expect(resolveDiscordActor).toHaveBeenCalledWith(expect.anything(), 't1', '42', 'Taro_01');
    const [item] = [...port.items.values()];
    expect(item).toMatchObject({
      title: 'サムネ作成',
      parentId: null,
      ancestorIds: [],
      columnId: 'col_todo',
      createdBy: 'u_member',
      updatedBy: 'u_member',
    });
    expect(port.events).toEqual([
      expect.objectContaining({ type: 'item.created', actorId: 'u_member', source: 'discord' }),
    ]);
    expect(replies()).toEqual([`✅ タスク「サムネ作成」を登録したよ！（ID: ${item!.id}）`]);
    expect(deleteSession).toHaveBeenCalledWith('g1');
  });

  it('締切 12/20 の task は、実行環境の時刻帯に依らず JST の日の境界の終日で保存される', async () => {
    actor('u_member', 'member');
    propose({ ...TASK, dueDate: '2026-12-20' });
    await confirm();
    const [item] = [...port.items.values()];
    expect(item!.allDay).toBe(true);
    expect(item!.startAt!.toISOString()).toBe('2026-12-19T15:00:00.000Z');
    expect(item!.dueAt!.toISOString()).toBe('2026-12-20T15:00:00.000Z');
  });

  it('AC-45: task_update で締切と担当者を変えると、1 回の保存で両方が変わり、記録 2 件の opId が同じ', async () => {
    port.put({
      id: 'task',
      title: '編集',
      startAt: jst(10),
      dueAt: jst(16),
      allDay: true,
    });
    actor('u_member', 'member');
    propose({
      type: 'task_update',
      taskId: 'task',
      changes: { dueDate: '2026-12-20', assigneeName: '田中' },
    });
    await confirm();

    expect(port.commits).toHaveLength(1);
    expect(port.items.get('task')).toMatchObject({
      assigneeId: 'u_tanaka',
      dueAt: jst(21),
      updatedBy: 'u_member',
    });
    expect(port.events.map((e) => e.type).sort()).toEqual([
      'item.assignee_changed',
      'item.dates_changed',
    ]);
    expect(new Set(port.events.map((e) => e.opId)).size).toBe(1);
    expect(port.events.every((e) => e.actorId === 'u_member' && e.source === 'discord')).toBe(true);
    expect(replies()).toEqual(['✏️ タスク「編集」を更新したよ！']);
  });

  it('AC-46: 登録済みのスタッフが task を確定すると、タスクはできず、メンバーのみと返る', async () => {
    actor('u_staff', 'staff');
    propose(TASK);
    await confirm();
    expect(port.commits).toEqual([]);
    expect(replies()).toEqual(['❌ タスクの登録・更新はメンバーのみ行えます。']);
    expect(deleteSession).not.toHaveBeenCalled();
  });

  it('AC-47: 照合できない Discord ユーザー（未登録・所属者でない）が task を確定すると、登録を案内する', async () => {
    resolveDiscordActor.mockResolvedValue({ ok: false, reason: 'unregistered' });
    propose(TASK);
    await confirm();
    expect(port.commits).toEqual([]);
    expect(replies()).toEqual([
      '❌ Discord ユーザー名が登録されていないため、タスクを登録・更新できません。RisukeruGG の個人設定で登録してください。',
    ]);
    expect(deleteSession).not.toHaveBeenCalled();
  });

  it('AC-48: 同じ Discord ユーザー名が 2 人に登録されていると、複数の所属者に登録されている旨を返す', async () => {
    resolveDiscordActor.mockResolvedValue({ ok: false, reason: 'ambiguous' });
    propose(TASK);
    await confirm();
    expect(port.commits).toEqual([]);
    expect(replies()).toEqual([
      '❌ 同じ Discord ユーザー名が複数の所属者に登録されているため、操作できません。',
    ]);
  });

  it('AC-49: スタッフがスケジュールとタスクを含む提案を確定すると、どちらも登録されず、セッションは残る', async () => {
    actor('u_staff', 'staff');
    propose(SCHEDULE, TASK);
    await confirm();
    expect(registerSchedule).not.toHaveBeenCalled();
    expect(port.commits).toEqual([]);
    expect(deleteSession).not.toHaveBeenCalled();
  });

  it('AC-50: 未登録の所属者でも、スケジュールだけの提案は照合せずに登録される。状態・カテゴリ・タスクは読まない', async () => {
    resolveDiscordActor.mockResolvedValue({ ok: false, reason: 'unregistered' });
    propose(SCHEDULE);
    await confirm();
    expect(resolveDiscordActor).not.toHaveBeenCalled();
    expect(loadTaskLookups).not.toHaveBeenCalled();
    expect(readPaths).toEqual(['teams/t1/members']);
    expect(port.commits).toEqual([]);
    expect(registerSchedule).toHaveBeenCalledTimes(1);
    expect(replies()).toEqual(['✅ スケジュール「配信」を登録したよ！（ID: sch_1）']);
  });

  it('操作層が失敗したら、その理由を返す。前に登録した提案は取り消さない', async () => {
    actor('u_member', 'member');
    propose(SCHEDULE, { type: 'task_update', taskId: 'missing', changes: { title: '新' } });
    await confirm();
    expect(registerSchedule).toHaveBeenCalledTimes(1);
    expect(port.commits).toEqual([]);
    expect(replies()).toEqual(['❌ 更新対象のタスクが見つかりません']);
  });
});
