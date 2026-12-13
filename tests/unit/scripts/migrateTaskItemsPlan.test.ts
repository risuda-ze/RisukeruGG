// 移行スクリプトの計画（scripts/migrate-task-items/plan.mjs）。変更仕様 task-items-migration の受入条件「移行（PR A）」のユニットの分
import { afterEach, describe, expect, it } from 'vitest';
import { planRollback, planTeam } from '../../../scripts/migrate-task-items/plan.mjs';

type Doc = { id: string; data: Record<string, unknown> };
type Brief = Doc & { steps: Doc[] };

const ts = (iso: string) => ({ toDate: () => new Date(iso) });
const jst = (s: string) => new Date(`${s}+09:00`);
const NOW = ts('2026-12-13T00:00:00Z');
const CREATED = ts('2026-11-01T10:00:00Z');
const STATUSES: Doc[] = [
  { id: 'doing', data: { order: 1, role: null } },
  { id: 'todo', data: { order: 0, role: null } },
  { id: 'done_late', data: { order: 5, role: 'done' } },
  { id: 'done_first', data: { order: 3, role: 'done' } },
];
const MEMBERS: Doc[] = [
  { id: 'u1', data: { displayName: '山田' } },
  { id: 'u2', data: { displayName: '佐藤' } },
];

function plan(input: { tasks?: Doc[]; briefs?: Brief[]; statuses?: Doc[] }) {
  return planTeam({
    teamId: 't1',
    tasks: input.tasks ?? [],
    briefs: input.briefs ?? [],
    statuses: input.statuses ?? STATUSES,
    categoryIds: ['cat1'],
    members: MEMBERS,
    updatedAt: NOW,
  });
}
const item = (r: ReturnType<typeof plan>, id: string) => r.items.find((i) => i.id === id)!.data;
const task = (id: string, data: Record<string, unknown>): Doc => ({
  id,
  data: { title: id, columnId: 'todo', createdBy: 'u1', createdAt: CREATED, ...data },
});
const step = (id: string, data: Record<string, unknown>): Doc => ({
  id,
  data: { title: id, key: id, status: 'waiting', order: 0, createdAt: CREATED, ...data },
});
const brief = (id: string, data: Record<string, unknown>, steps: Doc[] = []): Brief => ({
  id,
  data: { title: id, status: 'planning', createdBy: 'u1', createdAt: CREATED, ...data },
  steps,
});

const tz = process.env.TZ;
afterEach(() => {
  process.env.TZ = tz;
});
/** 端末の時刻帯を変えて同じ計算をする */
function inZones<T>(fn: () => T): T[] {
  return ['UTC', 'Asia/Tokyo', 'America/Los_Angeles'].map((zone) => {
    process.env.TZ = zone;
    return fn();
  });
}

describe('旧タスク → 単発タスク', () => {
  it('全項目を写し、移さない項目を持たない', () => {
    const r = plan({
      tasks: [
        task('t1', {
          categoryId: 'cat1',
          description: '説明',
          assigneeId: 'u2',
          linkedScheduleId: 's1',
          videoRequestId: 'vr1',
          comments: [{ body: 'x' }],
          dueDateAllDay: true,
          updatedBy: 'u2',
          updatedAt: CREATED,
        }),
      ],
    });
    expect(item(r, 't1')).toEqual({
      title: 't1',
      columnId: 'todo',
      categoryId: 'cat1',
      description: '説明',
      assigneeId: 'u2',
      startAt: null,
      dueAt: null,
      allDay: false,
      parentId: null,
      ancestorIds: [],
      order: 0,
      playbookId: null,
      playbookVersion: null,
      linkedScheduleId: 's1',
      discord: null,
      videoRequestId: 'vr1',
      thumbnailRequestId: null,
      createdBy: 'u1',
      createdAt: CREATED,
      updatedBy: 'system',
      updatedAt: NOW,
    });
    expect(r.review).toEqual([]);
  });

  it('AC-3: dueDateAllDay 未設定は JST の日の終日。端末の時刻帯に依らない', () => {
    const results = inZones(() =>
      item(plan({ tasks: [task('t1', { dueDate: ts('2026-12-20T15:00:00+09:00') })] }), 't1')
    );
    for (const d of results) {
      expect(d.startAt).toEqual(jst('2026-12-20T00:00:00'));
      expect(d.dueAt).toEqual(jst('2026-12-21T00:00:00'));
      expect(d.allDay).toBe(true);
    }
  });

  it('AC-4: dueDateAllDay が false は締切のミリ秒だけを切り捨て、開始は同じ日の 00:00', () => {
    const d = item(
      plan({
        tasks: [task('t1', { dueDateAllDay: false, dueDate: ts('2026-12-20T18:30:45.123+09:00') })],
      }),
      't1'
    );
    expect(d.dueAt).toEqual(jst('2026-12-20T18:30:45'));
    expect(d.startAt).toEqual(jst('2026-12-20T00:00:00'));
    expect(d.allDay).toBe(false);
  });

  it('AC-5: dueDate が無い旧タスク・工程は日時なし', () => {
    const r = plan({ tasks: [task('t1', {})], briefs: [brief('b1', {}, [step('s1', {})])] });
    for (const id of ['t1', 's1'])
      expect(item(r, id)).toMatchObject({ startAt: null, dueAt: null, allDay: false });
  });

  it('AC-12: 所属者でない担当者・無い状態・無いカテゴリ・文字列の dueDate は空にして「要確認」に出す', () => {
    const r = plan({
      tasks: [
        task('t1', { assigneeId: 'gone', columnId: 'nope', categoryId: 'oldcat' }),
        task('t2', { dueDate: '2026-12-20' }),
      ],
      briefs: [brief('b1', { title: 'あ'.repeat(120) }, [step('s1', { assigneeId: 'gone' })])],
    });
    expect(item(r, 't1')).toMatchObject({ assigneeId: null, columnId: 'todo', categoryId: null });
    expect(item(r, 't2')).toMatchObject({ startAt: null, dueAt: null, allDay: false });
    expect(item(r, 's1').assigneeId).toBeNull();
    expect(item(r, 'b1').title).toBe('あ'.repeat(120));
    const reviewed = (path: string) => r.review.filter((x) => x.path === path).map((x) => x.reason);
    expect(reviewed('teams/t1/tasks/t1')).toEqual([
      expect.stringContaining('状態'),
      expect.stringContaining('カテゴリ'),
      expect.stringContaining('担当者'),
    ]);
    expect(reviewed('teams/t1/tasks/t2')).toEqual([expect.stringContaining('dueDate')]);
    expect(reviewed('teams/t1/briefs/b1/steps/s1')).toEqual([expect.stringContaining('担当者')]);
    expect(reviewed('teams/t1/briefs/b1')).toEqual([expect.stringContaining('タイトル')]);
  });

  it('AC-12-2: 項目の欠けたサムネのタスクは null で移し、空文字の summaryMessageId は null', () => {
    const r = plan({
      tasks: [
        {
          id: 'th1',
          data: {
            title: 'サムネ',
            columnId: 'todo',
            dueDate: ts('2026-12-20T00:00:00+09:00'),
            thumbnailRequestId: 'vr1',
            createdBy: 'u1',
            createdAt: CREATED,
          },
        },
      ],
      briefs: [brief('b1', { discord: { threadId: 'th', summaryMessageId: '', channelId: 'ch' } })],
    });
    expect(item(r, 'th1')).toMatchObject({
      categoryId: null,
      description: null,
      assigneeId: null,
      linkedScheduleId: null,
      thumbnailRequestId: 'vr1',
    });
    expect(item(r, 'b1').discord).toEqual({
      threadId: 'th',
      summaryMessageId: null,
      channelId: 'ch',
    });
  });
});

describe('ブリーフ → 親タスク、工程 → 子タスク', () => {
  it('AC-6: done・skipped は order が最小の完了の状態、ほかは order が最小の状態', () => {
    const statuses = ['done', 'skipped', 'waiting', 'ready', 'in_progress'];
    const r = plan({
      briefs: [
        brief(
          'b1',
          {},
          statuses.map((s, i) => step(s, { status: s, order: i }))
        ),
      ],
    });
    expect(statuses.map((s) => item(r, s).columnId)).toEqual([
      'done_first',
      'done_first',
      'todo',
      'todo',
      'todo',
    ]);
  });

  it('AC-7: 親は公開予定日の終日を子の範囲まで広げ、子は工程の順に並ぶ', () => {
    const r = plan({
      briefs: [
        brief(
          'b1',
          {
            publishAt: ts('2026-12-20T00:00:00+09:00'),
            playbookId: 'pb1',
            playbookVersion: 3,
            linkedScheduleId: 'sch1',
            discord: { threadId: 'th', summaryMessageId: 'sm', channelId: 'ch' },
          },
          [
            step('s2', { order: 2, dueDate: ts('2026-12-18T00:00:00+09:00') }),
            step('s3', { order: 3 }),
            step('s1', { order: 1, dueDate: ts('2026-12-10T00:00:00+09:00') }),
          ]
        ),
      ],
    });
    expect(r.items.map((i) => i.id)).toEqual(['b1', 's1', 's2', 's3']);
    expect(item(r, 'b1')).toMatchObject({
      playbookId: 'pb1',
      playbookVersion: 3,
      linkedScheduleId: 'sch1',
      discord: { threadId: 'th', summaryMessageId: 'sm', channelId: 'ch' },
      categoryId: null,
      assigneeId: null,
      parentId: null,
      startAt: jst('2026-12-10T00:00:00'),
      dueAt: jst('2026-12-21T00:00:00'),
      allDay: true,
    });
    expect(['s1', 's2', 's3'].map((id) => item(r, id))).toEqual([
      expect.objectContaining({ parentId: 'b1', ancestorIds: ['b1'], order: 1000 }),
      expect.objectContaining({ parentId: 'b1', ancestorIds: ['b1'], order: 2000 }),
      expect.objectContaining({ parentId: 'b1', ancestorIds: ['b1'], order: 3000 }),
    ]);
    expect(item(r, 's1')).toMatchObject({
      startAt: jst('2026-12-10T00:00:00'),
      dueAt: jst('2026-12-11T00:00:00'),
      allDay: true,
    });
    expect(item(r, 's3')).toMatchObject({ startAt: null, dueAt: null, allDay: false });
  });

  it('AC-8: 公開予定日も工程の締切も無い親は日時なし', () => {
    const r = plan({ briefs: [brief('b1', {}, [step('s1', {})])] });
    expect(item(r, 'b1')).toMatchObject({ startAt: null, dueAt: null, allDay: false });
  });

  it('AC-9: すべて done・skipped の親だけ完了の状態', () => {
    const r = plan({
      briefs: [
        brief('b1', {}, [step('s1', { status: 'done' }), step('s2', { status: 'skipped' })]),
        brief('b2', {}, [step('s3', { status: 'done' }), step('s4', { status: 'in_progress' })]),
        brief('b3', {}),
      ],
    });
    expect(['b1', 'b2', 'b3'].map((id) => item(r, id).columnId)).toEqual([
      'done_first',
      'todo',
      'todo',
    ]);
  });

  it('AC-10: 親の説明に公開予定日・状態・出演者・値のある見出し項目を書く', () => {
    const r = plan({
      briefs: [
        brief('b1', {
          publishAt: ts('2026-12-20T00:00:00+09:00'),
          status: 'published',
          performerIds: ['u1', 'gone'],
          headerFields: [
            { key: 'summary', label: '概要', type: 'text' },
            { key: 'url', label: '参考', type: 'url' },
          ],
          fields: { summary: '新衣装のお披露目', url: '' },
        }),
      ],
    });
    expect(item(r, 'b1').description).toBe(
      [
        '【移行前の項目】',
        '公開予定日: 2026/12/20',
        'ブリーフの状態: 公開済み',
        '出演者: 山田、元メンバー',
        '概要: 新衣装のお披露目',
      ].join('\n')
    );
  });

  it('AC-11: 子の説明に先行工程・必要情報・定義に無いキー・旧状態を書く。端末の時刻帯に依らない', () => {
    const run = () =>
      plan({
        briefs: [
          brief('b1', {}, [
            step('a', { title: '台本', order: 1 }),
            step('b', { title: '撮影', order: 2 }),
            step('c', {
              order: 3,
              status: 'skipped',
              dependsOn: ['a', 'b'],
              requiredFields: [
                { key: 'd1', label: '素材日', type: 'date' },
                { key: 'd2', label: '確認日', type: 'date' },
                { key: 'd3', label: 'メモ欄', type: 'text' },
              ],
              fields: { d1: '2026-12-05', d2: ts('2026-12-06T00:00:00+09:00'), memo: 'あり' },
            }),
          ]),
        ],
      });
    for (const r of inZones(run)) {
      expect(item(r, 'c').description).toBe(
        [
          '【移行前の項目】',
          '先行工程: 台本、撮影',
          '素材日: 2026/12/05',
          '確認日: 2026/12/06',
          'memo: あり',
          '旧状態: スキップ',
        ].join('\n')
      );
      expect(item(r, 'a').description).toBeNull();
    }
  });

  it('AC-13: 完了の状態が無いチームの done の工程は先頭の状態で、旧状態を書き「要確認」に出す', () => {
    const r = plan({
      statuses: [{ id: 'todo', data: { order: 0, role: null } }],
      briefs: [brief('b1', {}, [step('s1', { status: 'done' })])],
    });
    expect(item(r, 's1')).toMatchObject({
      columnId: 'todo',
      description: '【移行前の項目】\n旧状態: 完了',
    });
    expect(item(r, 'b1').columnId).toBe('todo');
    expect(r.review).toEqual([
      { path: 'teams/t1/briefs/b1/steps/s1', reason: expect.stringContaining('完了の状態') },
    ]);
  });

  it('工程 201 件・ID の重なり・状態 0 個のチームは移さない', () => {
    const many = Array.from({ length: 201 }, (_, i) => step(`s${i}`, {}));
    expect(plan({ briefs: [brief('b1', {}, many)] }).skipReasons).toEqual([
      expect.stringContaining('200 件'),
    ]);
    expect(plan({ tasks: [task('x', {})], briefs: [brief('x', {})] }).skipReasons).toEqual([
      expect.stringContaining('ID の重なり'),
    ]);
    expect(plan({ tasks: [task('x', {})], statuses: [] }).skipReasons).toEqual(['状態が 0 個']);
  });

  it('工程 200 件ちょうどのブリーフは移す', () => {
    const many = Array.from({ length: 200 }, (_, i) => step(`s${i}`, {}));
    const r = plan({ briefs: [brief('b1', {}, many)] });
    expect(r.skipReasons).toEqual([]);
    expect(r.items).toHaveLength(201);
  });

  it('タイトルの無い旧タスク・ブリーフ・工程があるチームは移さない', () => {
    const r = plan({
      tasks: [task('t1', { title: undefined })],
      briefs: [brief('b1', { title: '' }, [step('s1', { title: null })])],
    });
    expect(r.skipReasons).toEqual([
      'タイトルが無い: teams/t1/tasks/t1',
      'タイトルが無い: teams/t1/briefs/b1',
      'タイトルが無い: teams/t1/briefs/b1/steps/s1',
    ]);
    expect(r.items).toEqual([]);
  });

  it('公開予定日の無い親は、日時を持つ子の範囲を合わせたものになる', () => {
    const r = plan({
      briefs: [
        brief('b1', {}, [
          step('s1', { order: 1, dueDate: ts('2026-12-18T00:00:00+09:00') }),
          step('s2', { order: 2, dueDate: ts('2026-12-05T12:00:00+09:00') }),
          step('s3', { order: 3 }),
        ]),
      ],
    });
    expect(item(r, 'b1')).toMatchObject({
      startAt: jst('2026-12-05T00:00:00'),
      dueAt: jst('2026-12-19T00:00:00'),
      allDay: true,
    });
  });

  it('5 つの値以外の状態の工程は完了でないものとして移し、「要確認」に出す', () => {
    const r = plan({
      briefs: [
        brief('b1', {}, [
          step('s1', { status: 'done' }),
          step('s2', { status: 'blocked' }),
          step('s3', { status: undefined }),
        ]),
      ],
    });
    expect(item(r, 's2').columnId).toBe('todo');
    expect(item(r, 's3').columnId).toBe('todo');
    expect(item(r, 'b1').columnId).toBe('todo');
    expect(r.review).toEqual([
      { path: 'teams/t1/briefs/b1/steps/s2', reason: expect.stringContaining('"blocked"') },
      { path: 'teams/t1/briefs/b1/steps/s3', reason: expect.stringContaining('null') },
    ]);
  });

  it('4 つの値以外の状態のブリーフは、説明に「不明」と書き、「要確認」に出す', () => {
    const r = plan({ briefs: [brief('b1', { status: undefined }), brief('b2', { status: 'x' })] });
    for (const id of ['b1', 'b2'])
      expect(item(r, id).description).toBe('【移行前の項目】\nブリーフの状態: 不明');
    expect(r.review.map((x) => x.path)).toEqual(['teams/t1/briefs/b1', 'teams/t1/briefs/b2']);
  });

  it('threadId か channelId の無い discord は引き継がず、「要確認」に出す', () => {
    const r = plan({
      briefs: [brief('b1', { discord: { summaryMessageId: 'sm', channelId: 'ch' } })],
    });
    expect(item(r, 'b1').discord).toBeNull();
    expect(r.review).toEqual([
      { path: 'teams/t1/briefs/b1', reason: expect.stringContaining('threadId') },
    ]);
  });
});

describe('戻しの処理の計画', () => {
  const items = [
    { id: 'm1', data: { videoRequestId: 'vr1', thumbnailRequestId: null, ancestorIds: [] } },
    { id: 'm2', data: { videoRequestId: null, thumbnailRequestId: 'vr1', ancestorIds: [] } },
    { id: 'm3', data: { ancestorIds: [] } },
    { id: 'u1', data: { videoRequestId: 'vr2', ancestorIds: ['m3'] } },
    { id: 'u2', data: { thumbnailRequestId: 'vr3', ancestorIds: ['m3'] } },
    { id: 'top', data: { ancestorIds: [] } },
  ];
  const base = { teamId: 't1', record: null, oldIds: ['m1', 'm2', 'm3'], items };
  const path = (id: string) => `teams/t1/taskItems/${id}`;

  it('AC-24: 2 項目を null にする更新が、削除より前の別の書き込みにある。利用者の配下は更新しない', () => {
    const r = planRollback({ ...base, withDescendants: true });
    const kinds = r.writes.map((ops) => new Set(ops.map((o) => o.op)));
    for (const k of kinds) expect(k.size).toBe(1);
    const firstDelete = kinds.findIndex((k) => k.has('delete'));
    const lastUpdate = kinds.map((k) => k.has('update')).lastIndexOf(true);
    expect(lastUpdate).toBeLessThan(firstDelete);
    const updates = r.writes.flat().filter((o) => o.op === 'update');
    expect(updates).toEqual([
      { op: 'update', path: path('m1'), data: { videoRequestId: null, thumbnailRequestId: null } },
      { op: 'update', path: path('m2'), data: { videoRequestId: null, thumbnailRequestId: null } },
    ]);
    expect(
      r.writes
        .flat()
        .filter((o) => o.op === 'delete')
        .map((o) => o.path)
    ).toEqual(['m1', 'm2', 'm3', 'u1', 'u2'].map(path));
    expect(r.deletedRequestPaths).toEqual(['teams/t1/videoRequests/vr2']);
    expect(r.detachedRequestPaths).toEqual(['teams/t1/videoRequests/vr3']);
  });

  it('利用者の配下があり --with-descendants が無ければ止めて、何も書かない', () => {
    const r = planRollback({ ...base, withDescendants: false });
    expect(r.blocked).toBe(true);
    expect(r.writes).toEqual([]);
    expect(r.descendantPaths).toEqual([path('u1'), path('u2')]);
    expect(r.updatedAfterMigration).toBeNull();
  });

  it('移行の記録があれば、appliedAt より後に更新された移行のタスクを数え、記録も消す', () => {
    const applied = ts('2026-12-13T00:00:00Z');
    const r = planRollback({
      teamId: 't1',
      record: { appliedAt: applied },
      oldIds: ['m1', 'm2'],
      items: [
        { id: 'm1', data: { updatedAt: applied, ancestorIds: [] } },
        { id: 'm2', data: { updatedAt: ts('2026-12-13T01:00:00Z'), ancestorIds: [] } },
      ],
      withDescendants: false,
    });
    expect(r.updatedAfterMigration).toBe(1);
    expect(r.writes.flat().map((o) => o.path)).toEqual([
      path('m1'),
      path('m2'),
      'teams/t1/migrations/taskItems',
    ]);
  });
});
