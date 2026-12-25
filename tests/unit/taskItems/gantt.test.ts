import { describe, expect, it } from 'vitest';
import type { TaskItem } from '@/types/taskItems';
import { addDaysJst } from '@/lib/taskItems/dates';
import {
  barLabel,
  barPosition,
  buildGanttRows,
  bulkDeleteTargetIds,
  dayIndex,
  dedupeDatedUndated,
  extendGanttRange,
  formatDateRange,
  formatItemDates,
  ganttDays,
  ganttRangeAround,
  isSearching,
  type GanttSearch,
} from '@/lib/taskItems/gantt';

/** JST の日時（実行環境の時刻帯に依らない）。月は 1 始まり */
const jst = (y: number, m: number, day: number, h = 0, min = 0) =>
  new Date(Date.UTC(y, m - 1, day, h - 9, min));
const d = (m: number, day: number, h = 0, min = 0) => jst(2026, m, day, h, min);
/** 表示用の日（JST の暦日をローカル 0:00 で表したもの。jstDayOf と同じ表し方） */
const localDay = (m: number, day: number, y = 2026) => new Date(y, m - 1, day);

function item(partial: Partial<TaskItem> & { id: string }): TaskItem {
  return {
    title: partial.id,
    columnId: 'col',
    categoryId: null,
    description: null,
    assigneeId: null,
    startAt: null,
    dueAt: null,
    allDay: false,
    parentId: null,
    ancestorIds: [],
    order: 0,
    playbookId: null,
    playbookVersion: null,
    linkedScheduleId: null,
    discord: null,
    videoRequestId: null,
    thumbnailRequestId: null,
    createdBy: 'u',
    updatedBy: 'u',
    createdAt: d(11, 1),
    updatedAt: d(11, 1),
    ...partial,
  };
}

/** 終日のタスク。due は画面に出る締切日 */
const allDay = (id: string, start: Date, due: Date, rest: Partial<TaskItem> = {}) =>
  item({
    id,
    startAt: start,
    dueAt: addDaysJst(due, 1),
    allDay: true,
    ...rest,
  });

const range = ganttRangeAround(d(12, 5, 14, 30));
const ids = (rows: ReturnType<typeof buildGanttRows>) => rows.map((r) => r.item.id);

describe('表示範囲', () => {
  it('当日の前後 1 か月（AC-34）', () => {
    expect(range).toEqual({ from: localDay(11, 5), to: localDay(1, 5, 2027) });
    const days = ganttDays(range);
    expect(days).toHaveLength(62);
    expect(days[0]).toEqual(localDay(11, 5));
    expect(dayIndex(d(12, 5, 9), range)).toBe(30);
    expect(dayIndex(d(11, 4), range)).toBeNull();
  });

  it('追加読み込みは、その方向にだけ 1 か月広げる（AC-35）', () => {
    expect(extendGanttRange(range, 'past')).toEqual({ from: localDay(10, 5), to: range.to });
    expect(extendGanttRange(range, 'future')).toEqual({
      from: range.from,
      to: localDay(2, 5, 2027),
    });
  });
});

describe('barPosition', () => {
  it('終日は開始日から締切日まで（AC-3）', () => {
    expect(barPosition(allDay('a', d(12, 10), d(12, 12)), range)).toEqual({
      startIndex: 35,
      span: 3,
    });
  });

  it('時刻ありは dueAt の時刻を含まない最後の日まで。同じ値ならその日だけ（AC-54）', () => {
    const timed = item({ id: 'a', startAt: d(12, 10, 10), dueAt: d(12, 13) });
    expect(barPosition(timed, range)).toEqual({ startIndex: 35, span: 3 });
    const point = item({ id: 'b', startAt: d(12, 12, 15), dueAt: d(12, 12, 15) });
    expect(barPosition(point, range)).toEqual({ startIndex: 37, span: 1 });
  });

  it('範囲をはみ出すバーは両端まで伸びる（AC-36）', () => {
    const wide = allDay('a', d(10, 1), jst(2027, 2, 1));
    expect(barPosition(wide, range)).toEqual({ startIndex: 0, span: 62 });
  });

  it('日時がない・範囲と交わらないタスクは null', () => {
    expect(barPosition(item({ id: 'a' }), range)).toBeNull();
    // 範囲の最初の日の前日で終わる終日（dueAt は範囲の最初の日の 00:00）
    expect(barPosition(allDay('b', d(11, 1), d(11, 4)), range)).toBeNull();
    expect(barPosition(allDay('c', jst(2027, 1, 6), jst(2027, 1, 7)), range)).toBeNull();
  });
});

describe('buildGanttRows', () => {
  it('最上位は開始日の早い順、日時なしは末尾。子は親の下に order 順（AC-34）', () => {
    const rows = buildGanttRows([
      item({ id: 'undated' }),
      allDay('late', d(12, 20), d(12, 21)),
      allDay('early', d(12, 1), d(12, 10)),
      allDay('c2', d(12, 2), d(12, 3), { parentId: 'early', ancestorIds: ['early'], order: 2000 }),
      item({ id: 'c1', parentId: 'early', ancestorIds: ['early'], order: 1000 }),
      item({ id: 'g1', parentId: 'c1', ancestorIds: ['early', 'c1'], order: 1000 }),
    ]);
    expect(ids(rows)).toEqual(['early', 'c1', 'g1', 'c2', 'late', 'undated']);
    expect(rows.map((r) => r.depth)).toEqual([0, 1, 2, 1, 0, 0]);
    expect(rows.map((r) => r.hasChildren)).toEqual([true, true, false, false, false, false]);
  });

  it('閉じた親の配下は出さない（AC-38）', () => {
    const items = [
      item({ id: 'p' }),
      item({ id: 'c', parentId: 'p', ancestorIds: ['p'], order: 1000 }),
      item({ id: 'g', parentId: 'c', ancestorIds: ['p', 'c'], order: 1000 }),
    ];
    const rows = buildGanttRows(items, { collapsedIds: new Set(['p']) });
    expect(ids(rows)).toEqual(['p']);
    expect(rows[0].hasChildren).toBe(true);
    expect(ids(buildGanttRows(items))).toEqual(['p', 'c', 'g']);
  });

  it('親が読み込まれていない子は出さない。親が読み込まれると親の下に出る（AC-50）', () => {
    const child = item({ id: 'c', parentId: 'far', ancestorIds: ['far'], order: 1000 });
    const grandchild = item({ id: 'g', parentId: 'c', ancestorIds: ['far', 'c'], order: 1000 });
    expect(buildGanttRows([child, grandchild])).toEqual([]);
    const far = allDay('far', jst(2027, 3, 1), jst(2027, 3, 5));
    expect(ids(buildGanttRows([child, grandchild, far]))).toEqual(['far', 'c', 'g']);
  });

  it('渡した配列を並べ替えない', () => {
    const items = [item({ id: 'b' }), allDay('a', d(12, 1), d(12, 2))];
    buildGanttRows(items);
    expect(items.map((i) => i.id)).toEqual(['b', 'a']);
  });
});

describe('並び替え（最上位だけ。AC-39）', () => {
  // 開始日の順は b, a, c、締切の順は a, c, b。none は日時なし
  const items = [
    allDay('a', d(12, 5), d(12, 6), { title: 'い', columnId: 'done' }),
    allDay('b', d(12, 1), d(12, 20), { title: 'あ', columnId: 'todo' }),
    allDay('c', d(12, 10), d(12, 12), { title: 'う', columnId: 'doing' }),
    item({ id: 'none', title: 'え', columnId: 'doing', createdAt: d(11, 2) }),
    // 子は order 順のまま（開始日は c2 が先）
    allDay('c1', d(12, 3), d(12, 4), { parentId: 'b', ancestorIds: ['b'], order: 1000 }),
    allDay('c2', d(12, 2), d(12, 2), { parentId: 'b', ancestorIds: ['b'], order: 2000 }),
  ];
  const statusOrder = new Map([
    ['todo', 0],
    ['doing', 1],
    ['done', 2],
  ]);
  const sorted = (key: 'title' | 'status' | 'startAt' | 'dueAt', desc: boolean) =>
    ids(buildGanttRows(items, { sort: { key, desc }, statusOrder }));

  it('開始日・締切: 日時なしは昇順・降順とも末尾。子の順は変わらない', () => {
    expect(sorted('startAt', false)).toEqual(['b', 'c1', 'c2', 'a', 'c', 'none']);
    expect(sorted('startAt', true)).toEqual(['c', 'a', 'b', 'c1', 'c2', 'none']);
    expect(sorted('dueAt', false)).toEqual(['a', 'c', 'b', 'c1', 'c2', 'none']);
    expect(sorted('dueAt', true)).toEqual(['b', 'c1', 'c2', 'c', 'a', 'none']);
  });

  it('並び替えを省くと、開始日の早い順（初期の並び。モバイルの列の並び）', () => {
    expect(ids(buildGanttRows(items))).toEqual(sorted('startAt', false));
  });

  it('タイトルの昇順・降順', () => {
    expect(sorted('title', false)).toEqual(['b', 'c1', 'c2', 'a', 'c', 'none']);
    expect(sorted('title', true)).toEqual(['none', 'c', 'a', 'b', 'c1', 'c2']);
  });

  it('状態は TaskStatus.order の順。同じ状態は作成の早い順、見つからない状態は末尾', () => {
    // doing の c と none は、作成の早い c が先（降順でも同じ）
    expect(sorted('status', false)).toEqual(['b', 'c1', 'c2', 'c', 'none', 'a']);
    expect(sorted('status', true)).toEqual(['a', 'c', 'none', 'b', 'c1', 'c2']);
    const withUnknown = [...items, item({ id: 'x', columnId: 'removed' })];
    expect(
      ids(buildGanttRows(withUnknown, { sort: { key: 'status', desc: false }, statusOrder }))
    ).toEqual(['b', 'c1', 'c2', 'c', 'none', 'a', 'x']);
  });
});

describe('検索（AC-40・AC-41）', () => {
  const items = [
    item({ id: 'p1', title: '動画A', assigneeId: 'u1', categoryId: 'cat1' }),
    item({ id: 'p1c1', title: '編集', parentId: 'p1', ancestorIds: ['p1'], order: 1000 }),
    item({ id: 'p1c2', title: 'サムネ', parentId: 'p1', ancestorIds: ['p1'], order: 2000 }),
    item({
      id: 'p1g',
      title: '書き出し',
      parentId: 'p1c1',
      ancestorIds: ['p1', 'p1c1'],
      order: 1000,
      assigneeId: 'u1',
      categoryId: 'cat2',
    }),
    item({
      id: 'p2',
      title: '編集の勉強',
      assigneeId: 'u2',
      categoryId: 'cat1',
      createdAt: d(11, 2),
    }),
    item({ id: 'p3', title: 'Edit Review', createdAt: d(11, 3) }),
  ];
  const search = (s: Partial<GanttSearch>) =>
    ids(buildGanttRows(items, { search: { title: '', assigneeId: '', categoryId: '', ...s } }));

  it('条件がなければ絞らない（空白だけのタイトルも条件なし）', () => {
    expect(search({})).toHaveLength(items.length);
    expect(search({ title: '  ' })).toHaveLength(items.length);
    expect(isSearching(undefined)).toBe(false);
    expect(isSearching({ title: ' ', assigneeId: '', categoryId: '' })).toBe(false);
    expect(isSearching({ title: '', assigneeId: 'u1', categoryId: '' })).toBe(true);
  });

  it('タイトルの部分一致。子だけ一致したら、祖先と一致した子だけ残る', () => {
    // p1c1「編集」が一致: 親 p1 と、p1c1 の配下 p1g が残り、兄弟 p1c2 は消える
    expect(search({ title: '編集' })).toEqual(['p1', 'p1c1', 'p1g', 'p2']);
    // 孫だけ一致: 祖先 2 件と孫だけ
    expect(search({ title: '書き出し' })).toEqual(['p1', 'p1c1', 'p1g']);
  });

  it('親が一致したら配下はすべて残る', () => {
    expect(search({ title: '動画' })).toEqual(['p1', 'p1c1', 'p1g', 'p1c2']);
  });

  it('大文字小文字を区別しない。一致がなければ空', () => {
    expect(search({ title: 'edit' })).toEqual(['p3']);
    expect(search({ title: '該当なし' })).toEqual([]);
  });

  it('担当者・カテゴリは完全一致で、条件同士は AND', () => {
    expect(search({ assigneeId: 'u1' })).toEqual(['p1', 'p1c1', 'p1g', 'p1c2']);
    expect(search({ categoryId: 'cat1' })).toEqual(['p1', 'p1c1', 'p1g', 'p1c2', 'p2']);
    // u1 かつ cat2 は孫だけ。u1 の p1 は cat1 なので一致せず、祖先として残る
    expect(search({ assigneeId: 'u1', categoryId: 'cat2' })).toEqual(['p1', 'p1c1', 'p1g']);
    expect(search({ assigneeId: 'u2', categoryId: 'cat1', title: '編集' })).toEqual(['p2']);
    expect(search({ assigneeId: 'u2', categoryId: 'cat2' })).toEqual([]);
  });

  it('検索で子が消えた親は hasChildren が false。並び替え・開閉と併用できる', () => {
    const rows = buildGanttRows(items, {
      search: { title: '', assigneeId: 'u2', categoryId: '' },
    });
    expect(rows.map((r) => r.hasChildren)).toEqual([false]);
    expect(
      ids(
        buildGanttRows(items, {
          search: { title: '編集', assigneeId: '', categoryId: '' },
          sort: { key: 'title', desc: true },
          collapsedIds: new Set(['p1']),
        })
      )
    ).toEqual(['p2', 'p1']);
  });
});

describe('bulkDeleteTargetIds（gantt-bulk-delete）', () => {
  const p = item({ id: 'p' });
  const c1 = item({ id: 'c1', parentId: 'p', ancestorIds: ['p'] });
  const g = item({ id: 'g', parentId: 'c1', ancestorIds: ['p', 'c1'] });
  const s = item({ id: 's' });

  it('AC-9: 親だけの選択は、親だけが対象', () => {
    expect(bulkDeleteTargetIds([p])).toEqual(['p']);
  });

  it('AC-10: 親と子の選択は、親だけが対象（子は親の削除で消える）', () => {
    expect(bulkDeleteTargetIds([p, c1])).toEqual(['p']);
  });

  it('祖先が選択に無いタスクは対象に残り、並びは渡した順のまま', () => {
    // 孫 g は、直近の親 c1 が選択に無くても、祖先 p が選択にあれば除く
    expect(bulkDeleteTargetIds([s, p, g])).toEqual(['s', 'p']);
    expect(bulkDeleteTargetIds([c1, g, s])).toEqual(['c1', 's']);
    expect(bulkDeleteTargetIds([])).toEqual([]);
  });
});

describe('日時の表示', () => {
  it('終日は日付だけで、締切は dueAt の前日。時刻ありは dueAt をそのまま出す（AC-51）', () => {
    expect(formatItemDates(allDay('a', d(12, 12), d(12, 12)))).toEqual({
      start: '2026/12/12',
      due: '2026/12/12',
    });
    expect(formatItemDates(item({ id: 'b', startAt: d(12, 13), dueAt: d(12, 13) }))).toEqual({
      start: '2026/12/13 00:00',
      due: '2026/12/13 00:00',
    });
    expect(formatItemDates(item({ id: 'c' }))).toBeNull();
  });

  it('範囲の文字列。日時がなければ「未設定」（AC-11）', () => {
    expect(formatDateRange(null)).toBe('未設定');
    expect(formatDateRange({ startAt: d(12, 12), dueAt: d(12, 15), allDay: true })).toBe(
      '2026/12/12〜2026/12/14'
    );
  });

  it('バーの読み上げ名は「タイトル、状態名、開始〜締切」', () => {
    expect(barLabel(allDay('編集', d(12, 10), d(12, 12)), '進行中')).toBe(
      '編集、進行中、2026/12/10〜2026/12/12'
    );
  });
});

describe('dedupeDatedUndated', () => {
  const ids = (r: { dated: TaskItem[]; undated: TaskItem[] }) => ({
    dated: r.dated.map((i) => i.id),
    undated: r.undated.map((i) => i.id),
  });

  it('両方にない id はそのまま残す', () => {
    expect(ids(dedupeDatedUndated([item({ id: 'a' })], [item({ id: 'b' })]))).toEqual({
      dated: ['a'],
      undated: ['b'],
    });
  });

  it('日時ありの方が新しければ日時ありを残す（日時を入れた直後）', () => {
    const r = dedupeDatedUndated(
      [item({ id: 'a', updatedAt: d(12, 2) })],
      [item({ id: 'a', updatedAt: d(12, 1) })]
    );
    expect(ids(r)).toEqual({ dated: ['a'], undated: [] });
  });

  it('日時なしの方が新しければ日時なしを残す（日時を外した直後）', () => {
    const r = dedupeDatedUndated(
      [item({ id: 'a', updatedAt: d(12, 1) })],
      [item({ id: 'a', updatedAt: d(12, 2) })]
    );
    expect(ids(r)).toEqual({ dated: [], undated: ['a'] });
  });

  it('updatedAt が同じなら日時ありを残す', () => {
    const r = dedupeDatedUndated([item({ id: 'a' })], [item({ id: 'a' })]);
    expect(ids(r)).toEqual({ dated: ['a'], undated: [] });
  });
});
