// @vitest-environment node
import { defined } from '../../helpers/defined';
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

const state = vi.hoisted((): { port: unknown; session: Record<string, unknown> | null } => ({
  port: null,
  session: null,
}));
const resolveDiscordActor = vi.hoisted(() => vi.fn());
const registerSchedule = vi.hoisted(() => vi.fn(async () => 'sch_1'));
const deleteSessionUnlessPending = vi.hoisted(() => vi.fn(async () => {}));
/** 提案の書き戻し。代役のセッションに反映する */
const restorePendingProposals = vi.hoisted(() =>
  vi.fn(async (_guildId: string, proposals: unknown, _initiator: unknown) => {
    Object.assign(state.session ?? {}, { pendingProposals: proposals });
    return true;
  })
);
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
vi.mock('@/app/api/discord/interactions/sessionManager', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSession: async () => state.session,
  // 取り出し。読んだ時点のセッションを返し、代役のセッションの提案を空にする
  takePendingProposals: async (_guildId: string, discordUserId: string) => {
    const read = state.session && { ...state.session };
    if (state.session?.initiatorDiscordUserId === discordUserId) {
      state.session = { ...state.session, pendingProposals: undefined };
    }
    return read;
  },
  restorePendingProposals,
  deleteSessionUnlessPending,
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
  deleteSessionUnlessPending.mockClear();
  restorePendingProposals.mockClear();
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
    expect(replies()).toEqual([`✅ タスク「サムネ作成」を登録したよ！（ID: ${item.id}）`]);
    expect(deleteSessionUnlessPending).toHaveBeenCalledWith('g1');
  });

  it('締切 12/20 の task は、実行環境の時刻帯に依らず JST の日の境界の終日で保存される', async () => {
    actor('u_member', 'member');
    propose({ ...TASK, dueDate: '2026-12-20' });
    await confirm();
    const [item] = [...port.items.values()];
    expect(item.allDay).toBe(true);
    expect(defined(item.startAt).toISOString()).toBe('2026-12-19T15:00:00.000Z');
    expect(defined(item.dueAt).toISOString()).toBe('2026-12-20T15:00:00.000Z');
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
    expect(deleteSessionUnlessPending).not.toHaveBeenCalled();
    expect(state.session?.pendingProposals).toEqual([TASK]);
  });

  it('AC-47: 照合できない Discord ユーザー（未登録・所属者でない）が task を確定すると、登録を案内する', async () => {
    resolveDiscordActor.mockResolvedValue({ ok: false, reason: 'unregistered' });
    propose(TASK);
    await confirm();
    expect(port.commits).toEqual([]);
    expect(replies()).toEqual([
      '❌ Discord ユーザー名が登録されていないため、タスクを登録・更新できません。RisukeruGG の個人設定で登録してください。',
    ]);
    expect(deleteSessionUnlessPending).not.toHaveBeenCalled();
    expect(state.session?.pendingProposals).toEqual([TASK]);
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
    expect(deleteSessionUnlessPending).not.toHaveBeenCalled();
    expect(state.session?.pendingProposals).toEqual([SCHEDULE, TASK]);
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

  describe('途中の提案が失敗したとき（IN-020-3）', () => {
    const MISSING = { type: 'task_update', taskId: 'missing', changes: { title: '新' } };
    const RECORDING = { ...SCHEDULE, title: '収録' };
    const DONE = '✅ スケジュール「配信」を登録したよ！（ID: sch_1）';
    const NOT_FOUND = '❌ 更新対象のタスクが見つかりません';
    const rest = (n: number) =>
      `残りの提案 ${n} 件は「登録する」でもう一度登録できるよ。直すなら「修正する」、やめるなら「キャンセル」を押してね。`;
    const lines = (...l: string[]) => [l.join('\n')];

    it('AC-1: 登録できた分・理由・残りの件数を返し、セッションには失敗した提案だけを残す', async () => {
      actor('u_member', 'member');
      propose(SCHEDULE, MISSING);
      await confirm();
      expect(registerSchedule).toHaveBeenCalledTimes(1);
      expect(port.commits).toEqual([]);
      expect(replies()).toEqual(lines(DONE, NOT_FOUND, rest(1)));
      expect(deleteSessionUnlessPending).not.toHaveBeenCalled();
      expect(state.session?.pendingProposals).toEqual([MISSING]);
    });

    it('AC-2: もう一度押すと、登録済みの提案は二重に登録されない', async () => {
      actor('u_member', 'member');
      propose(SCHEDULE, MISSING);
      await confirm();
      fetchMock.mockClear();
      await confirm();
      expect(registerSchedule).toHaveBeenCalledTimes(1);
      expect(replies()).toEqual(lines(NOT_FOUND, rest(1)));
      expect(state.session?.pendingProposals).toEqual([MISSING]);
    });

    it('AC-3: 失敗した提案より後の提案は登録せず、セッションに残す', async () => {
      actor('u_member', 'member');
      propose(SCHEDULE, MISSING, RECORDING);
      await confirm();
      expect(registerSchedule).toHaveBeenCalledTimes(1);
      expect(state.session?.pendingProposals).toEqual([MISSING, RECORDING]);
      expect(replies()).toEqual(lines(DONE, NOT_FOUND, rest(2)));
    });

    it('AC-4: 先頭の提案が失敗すると、完了の行は無く、全件を確認待ちに戻す', async () => {
      actor('u_member', 'member');
      propose(MISSING, SCHEDULE);
      await confirm();
      expect(registerSchedule).not.toHaveBeenCalled();
      expect(replies()).toEqual(lines(NOT_FOUND, rest(2)));
      expect(state.session?.pendingProposals).toEqual([MISSING, SCHEDULE]);
      expect(deleteSessionUnlessPending).not.toHaveBeenCalled();
    });

    it('AC-5: 操作層以外のエラーは「登録中にエラーが発生しました」を返し、ログに残す', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      registerSchedule.mockResolvedValueOnce('sch_1').mockRejectedValueOnce(new Error('boom'));
      propose(SCHEDULE, RECORDING);
      await confirm();
      expect(replies()).toEqual(lines(DONE, '❌ 登録中にエラーが発生しました', rest(1)));
      expect(state.session?.pendingProposals).toEqual([RECORDING]);
      expect(error).toHaveBeenCalledWith('Discord Bot 登録エラー:', expect.any(Error));
      error.mockRestore();
    });
  });

  it('AC-8: 全件成功してセッションの削除に失敗すると、ログに残し、キャンセルを案内する', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    deleteSessionUnlessPending.mockRejectedValueOnce(new Error('firestore down'));
    propose(SCHEDULE);
    await confirm();
    expect(replies()).toEqual([
      [
        '✅ スケジュール「配信」を登録したよ！（ID: sch_1）',
        '⚠️ セッションを消せなかったよ。次の依頼の前に「キャンセル」を押してね。',
      ].join('\n'),
    ]);
    expect(error).toHaveBeenCalledWith('Discord Bot セッション削除エラー:', expect.any(Error));
    error.mockRestore();
  });

  it('AC-11: 無効な提案のときにセッションの削除に失敗すると、返信の後に同じ例外で終わる', async () => {
    const failure = new Error('firestore down');
    deleteSessionUnlessPending.mockRejectedValueOnce(failure);
    propose({ type: 'unknown' });
    await expect(confirm()).rejects.toBe(failure);
    expect(replies()).toEqual(['登録データが無効です。もう一度 AI に依頼してみてください。']);
  });

  describe('提案の取り出しと書き戻し（IN-020-4）', () => {
    const MISSING = { type: 'task_update', taskId: 'missing', changes: { title: '新' } };
    const lost = (n: number) =>
      `⚠️ 残りの提案 ${n} 件は確認待ちに戻せなかったよ。登録するには、AI に依頼し直してね。`;

    it('確認待ちの提案が無いときは、1 件も登録せず、結果の返信を待つ旨を返す', async () => {
      propose();
      await confirm();
      expect(registerSchedule).not.toHaveBeenCalled();
      expect(replies()).toEqual([
        '登録できる提案が無いよ。「登録する」を押したばかりなら、結果の返信を待ってね。返信が無いときは、登録できた分を Web で確かめて、残りを AI に依頼し直してね。',
      ]);
    });

    it('登録を始める前の例外では、全件を戻し、返信せずに同じ例外を投げ直す', async () => {
      const failure = new Error('lookup down');
      loadTaskLookups.mockRejectedValueOnce(failure);
      actor('u_member', 'member');
      propose(SCHEDULE, TASK);
      await expect(confirm()).rejects.toBe(failure);
      expect(state.session?.pendingProposals).toEqual([SCHEDULE, TASK]);
      expect(replies()).toEqual([]);
    });

    const failures: Array<[string, () => void]> = [
      ['例外', () => restorePendingProposals.mockRejectedValueOnce(new Error('firestore down'))],
      ['false', () => restorePendingProposals.mockResolvedValueOnce(false)],
    ];
    describe.each(failures)('書き戻しが%sのとき', (kind, breakRestore) => {
      let error: ReturnType<typeof vi.spyOn>;
      beforeEach(() => {
        error = vi.spyOn(console, 'error').mockImplementation(() => {});
        breakRestore();
      });
      afterEach(() => {
        if (kind === '例外') {
          expect(error).toHaveBeenCalledWith(
            'Discord Bot 提案の書き戻しエラー:',
            expect.any(Error)
          );
        }
        error.mockRestore();
      });

      it('途中の失敗では、もう一度登録できる旨の代わりに案内を返す', async () => {
        actor('u_member', 'member');
        propose(SCHEDULE, MISSING);
        await confirm();
        expect(replies()).toEqual([
          [
            '✅ スケジュール「配信」を登録したよ！（ID: sch_1）',
            '❌ 更新対象のタスクが見つかりません',
            lost(1),
          ].join('\n'),
        ]);
      });

      it('照合の拒否では、末尾に案内を足す', async () => {
        actor('u_staff', 'staff');
        propose(SCHEDULE, TASK);
        await confirm();
        expect(replies()).toEqual([`❌ タスクの登録・更新はメンバーのみ行えます。\n${lost(2)}`]);
      });

      it('登録を始める前の例外では、案内だけを返してから投げ直す', async () => {
        const failure = new Error('lookup down');
        loadTaskLookups.mockRejectedValueOnce(failure);
        actor('u_member', 'member');
        propose(TASK);
        await expect(confirm()).rejects.toBe(failure);
        expect(replies()).toEqual([lost(1)]);
      });
    });
  });
});
