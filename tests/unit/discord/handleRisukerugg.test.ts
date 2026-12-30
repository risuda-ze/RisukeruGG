// @vitest-environment node
import { defined } from '../../helpers/defined';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryTaskItemsPort } from '../taskItems/memoryPort';

/**
 * `/risukerugg` の AI 会話（handlers/handleRisukerugg.ts）が AI に渡すタスク一覧と、提案メッセージの差分。
 * Firestore は使っている読み方（where の == / in、orderBy、limit、collectionGroup）だけの代役にし、AI の呼び出しは差し替える。
 */

type Data = Record<string, unknown>;
const ts = (date: Date) => ({ toDate: () => date });

const state = vi.hoisted(
  (): {
    collections: Record<string, Array<{ id: string; data: Record<string, unknown> }>>;
    port: unknown;
    aiReply: string;
  } => ({ collections: {}, port: null, aiReply: '' })
);
const generateText = vi.hoisted(() =>
  vi.fn(async (_args: { system: string }) => ({ text: state.aiReply }))
);

function query(
  path: string,
  filters: Array<(d: Data) => boolean> = [],
  order?: string,
  max = Infinity
) {
  return {
    where: (field: string, op: '==' | 'in', value: unknown) =>
      query(
        path,
        [
          ...filters,
          (d) => (op === 'in' ? (value as unknown[]).includes(d[field]) : d[field] === value),
        ],
        order,
        max
      ),
    orderBy: (field: string) => query(path, filters, field, max),
    limit: (n: number) => query(path, filters, order, n),
    get: async () => {
      const rows = (state.collections[path] ?? [])
        .filter((r) => filters.every((f) => f(r.data)))
        .sort((a, b) => (order ? (a.data[order] as number) - (b.data[order] as number) : 0))
        .slice(0, max);
      const docs = rows.map((r) => ({
        id: r.id,
        data: () => r.data,
        get: (k: string) => r.data[k],
      }));
      return { docs, empty: docs.length === 0 };
    },
  };
}

vi.mock('@/lib/firebase/admin', () => ({
  getAdminFirestore: () => ({
    // サーバー g1 はチーム t1 に連携済み
    collectionGroup: () => ({
      where: () => ({
        limit: () => ({
          get: async () => ({
            empty: false,
            docs: [{ ref: { parent: { parent: { id: 't1' } } } }],
          }),
        }),
      }),
    }),
    doc: () => ({ get: async () => ({ data: () => undefined }) }),
    collection: (path: string) => query(path),
  }),
}));
vi.mock('@/lib/repositories/taskItemsAdmin', () => ({
  AdminTaskItemsPort: class {
    constructor() {
      return state.port as object;
    }
  },
}));
vi.mock('ai', () => ({ generateText }));
vi.mock('@ai-sdk/anthropic', () => ({ anthropic: () => 'model' }));
vi.mock('@/app/api/discord/interactions/sessionManager', () => ({
  getSession: async () => null,
  upsertSession: async () => {},
  deleteSession: async () => {},
  isSessionExpired: () => false,
}));

import { handleAiConversation } from '@/app/api/discord/interactions/handlers/handleRisukerugg';

const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));
let port: MemoryTaskItemsPort;

/** タスクの代役。Firestore には Timestamp で入る */
function item(id: string, data: Data) {
  const dated = { createdAt: ts(new Date(0)), updatedAt: ts(new Date(0)) };
  const row: Data = {
    title: id,
    columnId: 'col_todo',
    ancestorIds: [],
    parentId: null,
    ...dated,
    ...data,
  };
  const toTs = (v: unknown) => (v instanceof Date ? ts(v) : v);
  return { id, data: { ...row, startAt: toTs(row.startAt), dueAt: toTs(row.dueAt) } };
}

beforeEach(() => {
  vi.stubEnv('ANTHROPIC_API_KEY', 'test');
  port = new MemoryTaskItemsPort();
  state.port = port;
  state.aiReply = 'はい';
  state.collections = {
    'teams/t1/taskStatuses': [
      {
        id: 'col_done',
        data: { name: '完了', order: 2, role: 'done', color: '#000', createdAt: ts(new Date(0)) },
      },
      {
        id: 'col_todo',
        data: { name: '未着手', order: 0, role: null, color: '#000', createdAt: ts(new Date(0)) },
      },
    ],
    'teams/t1/members': [
      { id: 'u_tanaka', data: { displayName: '田中', role: 'member' } },
      { id: 'u_sato', data: { displayName: '佐藤', role: 'member' } },
    ],
    'teams/t1/categories': [],
    'teams/t1/schedules': [],
    'teams/t1/collabSessions': [],
    'teams/t1/taskItems': [
      item('open_task', {
        title: '動画編集',
        assigneeId: 'u_tanaka',
        // JST の日の境界（実行環境の時刻帯に依らない）
        startAt: new Date(Date.UTC(2026, 11, 10, -9)),
        dueAt: new Date(Date.UTC(2026, 11, 16, -9)),
        allDay: true,
      }),
      item('kid', { title: '素材集め', parentId: 'root_done', ancestorIds: ['root_done'] }),
      item('done_task', { title: '完了したタスク', columnId: 'col_done' }),
    ],
  };
  // 子の最上位タスクは完了のため一覧に無く、ID で読む
  port.put({ id: 'root_done', title: '企画A', columnId: 'col_done' });
  generateText.mockClear();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const run = (message: string) => handleAiConversation('g1', message, '42', 'app', 'tok');

describe('/risukerugg のコンテキスト', () => {
  it('AC-51: AI に渡すタスク一覧に、未完了のタスクだけが入り、子には最上位タスクのタイトルが添えられる', async () => {
    await run('今のタスクを教えて');
    const system = generateText.mock.calls[0][0].system;
    expect(system).toContain(
      '- 動画編集（ID: open_task、ステータス: 未着手、担当: 田中、期限: 2026/12/15、カテゴリ: なし）'
    );
    expect(system).toContain('- 素材集め（ID: kid、親: 企画A、ステータス: 未着手');
    expect(system).not.toContain('完了したタスク');
  });

  it('AC-45: task_update の提案メッセージに、変更前 → 変更後がタスクの値で出る', async () => {
    state.aiReply =
      '%%PROPOSAL%%{"type":"task_update","taskId":"open_task","changes":{"dueDate":"2026-12-20","assigneeName":"佐藤"}}%%/PROPOSAL%%';
    await run('動画編集の締切を20日にして佐藤さんに');
    const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body as string));
    const embed = defined(bodies.find((b) => b.embeds)).embeds[0];
    expect(embed.fields[0].value).toContain('**動画編集**');
    expect(embed.fields[0].value).toContain('期限: 2026-12-15 → **2026-12-20**');
    expect(embed.fields[0].value).toContain('担当: 田中 → **佐藤**');
    expect(embed.footer.text).toBe('登録できるのは、提案を出した本人です（タスクはメンバーのみ）');
  });
});

describe('/risukerugg の日時（サーバーが UTC で動いても JST）', () => {
  const originalTz = process.env.TZ;
  beforeEach(() => {
    process.env.TZ = 'UTC';
    vi.useFakeTimers({ toFake: ['Date'] });
    // JST 2026-12-14 03:00
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 13, 18)));
  });
  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = originalTz;
  });

  it('今日とスケジュールの日時が JST で AI に渡る', async () => {
    state.collections['teams/t1/schedules'] = [
      {
        id: 's1',
        data: {
          title: '配信',
          startAt: ts(new Date(Date.UTC(2026, 11, 14, 20 - 9))),
          endAt: ts(new Date(Date.UTC(2026, 11, 14, 22 - 9))),
          allDay: false,
        },
      },
      {
        id: 's2',
        data: {
          title: '遠征',
          // 終日 JST 12/15〜12/16（終了は排他的に 12/17 00:00）
          startAt: ts(new Date(Date.UTC(2026, 11, 15, -9))),
          endAt: ts(new Date(Date.UTC(2026, 11, 17, -9))),
          allDay: true,
        },
      },
    ];
    await run('明日の予定を入れて');
    const system = generateText.mock.calls[0][0].system;
    expect(system).toContain('今日: 2026年12月14日月曜日（ISO: 2026-12-14）');
    expect(system).toContain('- 配信（2026/12/14 20:00 ～ 2026/12/14 22:00）');
    expect(system).toContain('- 遠征（2026/12/15 ～ 2026/12/16 終日）');
  });
});
