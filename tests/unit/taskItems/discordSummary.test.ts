import { describe, expect, it } from 'vitest';
import {
  buildChildNotice,
  buildTaskItemSummary,
  doneStatusIdOf,
  dueDayOf,
  type SummaryItem,
  type SummaryStatus,
} from '../../../functions/src/taskItems/summary';

/**
 * 新タスクの Discord 表示の純粋関数（functions/src/taskItems/summary.ts）。
 * 日付は JST の暦日で判定する。終日の dueAt は締切の日の翌日 00:00。
 */

const jst = (s: string) => new Date(`${s}+09:00`);
const now = jst('2026-12-10T09:00:00');

const statuses: SummaryStatus[] = [
  { id: 'todo', name: '未着手', order: 0, done: false },
  { id: 'doing', name: '作業中', order: 1, done: false },
  { id: 'done', name: '完了', order: 3, done: true },
];

function item(overrides: Partial<SummaryItem> & { id: string }): SummaryItem {
  return {
    title: overrides.id,
    columnId: 'todo',
    assigneeId: null,
    startAt: null,
    dueAt: null,
    allDay: false,
    parentId: 'root',
    order: 0,
    ...overrides,
  };
}
/** 終日。start の日から due の日まで */
const allDay = (start: string, dueNextDay: string) => ({
  startAt: jst(`${start}T00:00:00`),
  dueAt: jst(`${dueNextDay}T00:00:00`),
  allDay: true,
});

const root = item({
  id: 'root',
  title: '動画A',
  parentId: null,
  ...allDay('2026-12-01', '2026-12-21'),
});
const memberLabel = (uid: string | null) =>
  uid === null ? '担当未定' : uid === 'u_tanaka' ? '<@111>' : '元メンバー';
const summary = (descendants: SummaryItem[], r: SummaryItem = root) =>
  buildTaskItemSummary({
    root: r,
    descendants,
    statuses,
    memberLabel,
    url: 'https://app.test/gantt?item=root',
    now,
  });

describe('dueDayOf', () => {
  it('終日は dueAt の前日、時刻ありは dueAt の日を締切の日とする', () => {
    expect(dueDayOf({ dueAt: jst('2026-12-11T00:00:00'), allDay: true })).toEqual(
      new Date(jst('2026-12-11T00:00:00').getTime() - 1)
    );
    expect(dueDayOf({ dueAt: jst('2026-12-11T00:00:00'), allDay: false })).toEqual(
      jst('2026-12-11T00:00:00')
    );
    expect(dueDayOf({ dueAt: null, allDay: false })).toBeNull();
  });
});

describe('doneStatusIdOf', () => {
  it('AC-91: 完了の状態が複数あれば order が最小のものを返す', () => {
    expect(
      doneStatusIdOf([
        { id: 'done4', name: '公開済み', order: 4, done: true },
        { id: 'done3', name: '完了', order: 3, done: true },
        { id: 'todo', name: '未着手', order: 0, done: false },
      ])
    ).toBe('done3');
  });

  it('AC-93: 完了の状態が 0 個なら null', () => {
    expect(doneStatusIdOf(statuses.filter((s) => !s.done))).toBeNull();
  });
});

describe('buildTaskItemSummary', () => {
  it('AC-76: タイトル・状態名・締切・進捗 0/3・子 3 行（order 順）・URL を出す', () => {
    const text = summary([
      item({ id: 'c', title: '公開', order: 3000, ...allDay('2026-12-19', '2026-12-21') }),
      item({
        id: 'a',
        title: '撮影',
        order: 1000,
        assigneeId: 'u_tanaka',
        ...allDay('2026-12-12', '2026-12-13'),
      }),
      item({ id: 'b', title: '編集', order: 2000 }),
    ]);
    expect(text.split('\n')).toEqual([
      '📋 **動画A**（未着手）',
      '締切: 12/20（日） ・ 進捗 0/3',
      '',
      '⬜ [未着手] 撮影 — <@111> ・ 12/12（土）',
      '⬜ [未着手] 編集 — 担当未定 ・ 未設定',
      '⬜ [未着手] 公開 — 担当未定 ・ 12/20（日）',
      '',
      '🔗 https://app.test/gantt?item=root',
    ]);
  });

  it('時刻ありの締切は日時で、日時がなければ「未設定」で出す', () => {
    const timed = { ...root, dueAt: jst('2026-12-20T15:00:00'), allDay: false };
    expect(summary([], timed)).toContain('締切: 12/20（日） 15:00 ・ 進捗 0/0');
    expect(summary([], { ...root, startAt: null, dueAt: null, allDay: false })).toContain(
      '締切: 未設定'
    );
  });

  it('未完了で締切を過ぎた子に「N日超過」、当日の子に「今日」を添える。完了の子には添えない', () => {
    const text = summary([
      item({ id: 'a', order: 1, ...allDay('2026-12-08', '2026-12-09') }),
      item({ id: 'b', order: 2, ...allDay('2026-12-10', '2026-12-11') }),
      item({ id: 'c', order: 3, columnId: 'done', ...allDay('2026-12-08', '2026-12-09') }),
      item({
        id: 'd',
        order: 4,
        startAt: jst('2026-12-10T10:00:00'),
        dueAt: jst('2026-12-10T18:00:00'),
      }),
    ]);
    expect(text).toContain('⬜ [未着手] a — 担当未定 ・ 12/8（火） ⚠️2日超過');
    expect(text).toContain('⬜ [未着手] b — 担当未定 ・ 12/10（木） ⚠️今日');
    expect(text).toContain('✅ [完了] c — 担当未定 ・ 12/8（火）\n');
    expect(text).toContain('⬜ [未着手] d — 担当未定 ・ 12/10（木） 18:00 ⚠️今日');
  });

  it('AC-81: 行は直下の子だけ。進捗は配下のうち子を持たないタスクで数える', () => {
    const text = summary([
      item({ id: 'a', order: 1 }),
      item({ id: 'b', order: 2, columnId: 'done' }),
      item({ id: 'a1', parentId: 'a', columnId: 'done' }),
      item({ id: 'a2', parentId: 'a' }),
    ]);
    // 子を持たないのは b・a1・a2 の 3 件で、完了は b・a1
    expect(text).toContain('進捗 2/3');
    expect(text).not.toContain('a1');
    expect(text.split('\n').filter((l) => l.startsWith('⬜') || l.startsWith('✅'))).toHaveLength(
      2
    );
  });

  it('所属者でなくなった担当者は「元メンバー」、存在しない状態は「—」で出す', () => {
    const text = summary([item({ id: 'a', assigneeId: 'u_gone', columnId: 'deleted' })]);
    expect(text).toContain('⬜ [—] a — 元メンバー ・ 未設定');
  });

  it('2,000 文字を超える分は切り捨てる', () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      item({ id: `c${i}`, title: 'あ'.repeat(60), order: i })
    );
    const text = summary(many);
    expect(text.length).toBeLessThanOrEqual(1990);
    expect(text.endsWith('…')).toBe(true);
  });
});

describe('buildChildNotice', () => {
  const notice = (over: Partial<SummaryItem>, assigneeLabel: string, withDoneButton = true) =>
    buildChildNotice({
      teamId: 't1',
      item: item({ id: 'a', title: '撮影', ...over }),
      assigneeLabel,
      url: 'https://app.test/gantt?item=a',
      withDoneButton,
    });

  it('AC-84: 本文は「【タイトル】担当者 開始 M/D 〜 締切 M/D」。ボタンは「完了」と「Web で開く」で「着手」は無い', () => {
    const m = notice(allDay('2026-12-12', '2026-12-16'), '<@111>');
    expect(m.content).toBe('**【撮影】** <@111> 開始 12/12 〜 締切 12/15');
    expect(m.components).toEqual([
      {
        type: 1,
        components: [
          { type: 2, style: 3, label: '完了', custom_id: 'item_done:t1:a' },
          { type: 2, style: 5, label: 'Web で開く', url: 'https://app.test/gantt?item=a' },
        ],
      },
    ]);
  });

  it('AC-84: 未登録の担当者は表示名、担当者なしは「担当未定」。日時がなければ日付を出さない', () => {
    expect(notice({}, '田中').content).toBe('**【撮影】** 田中');
    expect(notice({}, '担当未定').content).toBe('**【撮影】** 担当未定');
    expect(notice({}, '田中').content).not.toContain('登録');
  });

  it('AC-93: 完了の状態が無いチームでは「Web で開く」だけを付ける', () => {
    const buttons = notice({}, '田中', false).components[0]!.components;
    expect(buttons.map((b) => b.label)).toEqual(['Web で開く']);
  });
});
