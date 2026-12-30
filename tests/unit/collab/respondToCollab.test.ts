// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { defined } from '../../helpers/defined';

/** コラボの公開回答は、条件に合う回答だけを保存する（CO-033・CO-034） */

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  notifyDiscord: vi.fn(),
}));

vi.mock('../../../functions/src/discord/notifyDiscord', () => ({
  notifyDiscord: mocks.notifyDiscord,
}));
vi.mock('../../../functions/src/lib/admin', () => ({
  db: { doc: () => ({ get: mocks.get, update: mocks.update }) },
}));

import { respondToCollab } from '../../../functions/src/collab/respondToCollab';

const BASE = {
  teamId: 't1',
  sessionId: 's1',
  respondentName: 'ゲスト',
  dates: { '0': 'ok' } as unknown,
  alternativeDates: [] as unknown,
  note: null as unknown,
};

const GENERIC = '入力内容が正しくありません';
const NAME_TOO_LONG = 'お名前は50文字以内で入力してください';
const BAD_DATE = '別の日程の日時が正しくありません';
const OUTDATED = '候補日程が変更されました。ページを開き直して回答してください';

function session(override: Record<string, unknown> = {}) {
  const data = {
    status: 'open',
    title: 'コラボ',
    expiresAt: { toDate: () => new Date(Date.now() + 86_400_000) },
    proposedDates: [1, 2, 3],
    ...override,
  };
  mocks.get.mockResolvedValue({ exists: true, data: () => data });
}

const call = (data: Record<string, unknown>) => respondToCollab.run({ data } as never);

/** undefined を指定した項目は、送らない項目として扱う */
function input(override: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries({ ...BASE, ...override }).filter(([, v]) => v !== undefined)
  );
}

/** update の引数（フィールドと値の並び）を読む */
function written() {
  const [path, dates, ...rest] = defined(mocks.update.mock.calls.at(-1));
  const fields: Record<string, unknown> = {};
  for (let i = 0; i < rest.length; i += 2) fields[rest[i] as string] = rest[i + 1];
  return { path: path as FieldPath, dates, fields };
}

async function expectSaved(override: Record<string, unknown>) {
  await expect(call(input(override))).resolves.toEqual({ success: true });
  expect(mocks.update).toHaveBeenCalledTimes(1);
}

async function expectRejected(override: Record<string, unknown>, message: string) {
  await expect(call(input(override))).rejects.toMatchObject({ code: 'invalid-argument', message });
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.notifyDiscord).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  session();
});

describe('respondToCollab の保存', () => {
  it('AC-1 回答・代替日程・コメントを保存して通知する', async () => {
    const alt = '2026-12-01T10:00:00.000Z';
    const dates = { '0': 'ok', '1': 'ng', '2': 'pending' };
    await expectSaved({ dates, alternativeDates: [alt], note: 'よろしく' });

    const altTimestamp = Timestamp.fromDate(new Date(alt));
    const { path, dates: saved, fields } = written();
    expect(path.isEqual(new FieldPath('participantResponses', 'ゲスト'))).toBe(true);
    expect(saved).toEqual(dates);
    expect(fields.responses).toEqual({
      dates: { '0': 'ok', '1': 'ng' },
      alternativeDates: [altTimestamp],
      respondedAt: FieldValue.serverTimestamp(),
      note: 'よろしく',
    });
    expect(fields.proposedDates).toEqual(FieldValue.arrayUnion(altTimestamp));
    expect(fields.comments).toEqual(
      FieldValue.arrayUnion({
        id: expect.stringMatching(/^resp_/),
        authorId: 'ゲスト',
        authorName: 'ゲスト',
        text: 'よろしく',
        createdAt: expect.any(Timestamp),
      })
    );
    expect(mocks.notifyDiscord).toHaveBeenCalledTimes(1);
  });

  it('AC-2 すべて未選択・代替日程なし・コメントなしを保存する', async () => {
    await expectSaved({ dates: {} });
    const { dates, fields } = written();
    expect(dates).toEqual({});
    expect(fields.responses).toMatchObject({ dates: {}, note: null });
    expect(fields).not.toHaveProperty('proposedDates');
    expect(fields).not.toHaveProperty('comments');
  });

  it.each([
    ['AC-3 名前 50 文字', { respondentName: 'あ'.repeat(50) }],
    ['AC-4 名前が絵文字 25 個', { respondentName: '😀'.repeat(25) }],
    ['AC-5 コメント 200 文字', { note: 'あ'.repeat(200) }],
    ['AC-7 代替日程 1 件', { alternativeDates: ['2026-12-01T10:00:00.000Z'] }],
    ['AC-9 0001 年', { alternativeDates: ['0001-01-01T00:00:00.000Z'] }],
    ['AC-9 9999 年', { alternativeDates: ['9999-12-31T23:59:59.999Z'] }],
    ['AC-10 最後の番号', { dates: { '2': 'ok' } }],
  ])('%s は保存する', async (_, override) => {
    await expectSaved(override);
  });

  it.each([
    ['AC-13', 'a.b#c$d[e]f/g', 'a_b_c_d_e_f_g'],
    ['AC-13', 'a*b~c', 'a*b~c'],
    ['AC-14', '[[名前]]', '__名前__.'],
    ['AC-14', '....', '____.'],
    ['AC-14', 'constructor', 'constructor.'],
    ['AC-14', '___', '___'],
  ])('%s 名前 %s の回答者のキーは %s', async (_, respondentName, key) => {
    await expectSaved({ respondentName, note: 'よろしく' });
    const { path, fields } = written();
    expect(path.isEqual(new FieldPath('participantResponses', key))).toBe(true);
    expect(fields.comments).toEqual(
      FieldValue.arrayUnion(
        expect.objectContaining({ authorId: key, authorName: respondentName }) as never
      )
    );
  });

  it('AC-15 同じ名前の答え直しは、同じキーにその回の回答全体を書く', async () => {
    await call(input({ dates: { '0': 'ok', '1': 'ng' } }));
    const first = written();
    await call(input({ dates: { '2': 'pending' } }));
    const second = written();
    expect(second.path.isEqual(first.path)).toBe(true);
    expect(first.dates).toEqual({ '0': 'ok', '1': 'ng' });
    expect(second.dates).toEqual({ '2': 'pending' });
  });
});

describe('respondToCollab の拒否', () => {
  it.each([
    ['AC-3 名前 51 文字', { respondentName: 'あ'.repeat(51) }, NAME_TOO_LONG],
    ['AC-4 名前が絵文字 26 個', { respondentName: '😀'.repeat(26) }, NAME_TOO_LONG],
    ['AC-5 コメント 201 文字', { note: 'あ'.repeat(201) }, GENERIC],
    ['AC-5 コメントが絵文字 101 個', { note: '😀'.repeat(101) }, GENERIC],
    ['AC-6 名前が空', { respondentName: '' }, GENERIC],
    ['AC-6 名前の前に空白', { respondentName: ' ゲスト' }, GENERIC],
    ['AC-6 名前が数値', { respondentName: 1 }, GENERIC],
    ['AC-6 名前が無い', { respondentName: undefined }, GENERIC],
    ['AC-6 コメントが空', { note: '' }, GENERIC],
    ['AC-6 コメントの後に空白', { note: 'よろしく ' }, GENERIC],
    ['AC-6 コメントが無い', { note: undefined }, GENERIC],
    [
      'AC-7 代替日程 2 件',
      { alternativeDates: ['2026-12-01T10:00:00.000Z', '2026-12-02T10:00:00.000Z'] },
      GENERIC,
    ],
    ['AC-7 代替日程が無い', { alternativeDates: undefined }, GENERIC],
    ['AC-8 日時でない', { alternativeDates: ['abc'] }, BAD_DATE],
    ['AC-8 実在しない日', { alternativeDates: ['2026-02-30T00:00:00.000Z'] }, BAD_DATE],
    ['AC-8 ミリ秒なし', { alternativeDates: ['2026-12-01T10:00:00Z'] }, BAD_DATE],
    ['AC-8 オフセット付き', { alternativeDates: ['2026-12-01T10:00:00.000+09:00'] }, BAD_DATE],
    ['AC-9 0000 年', { alternativeDates: ['0000-12-31T23:59:59.999Z'] }, BAD_DATE],
    ['AC-9 10000 年', { alternativeDates: ['+010000-01-01T00:00:00.000Z'] }, BAD_DATE],
    ['AC-10 範囲外の番号', { dates: { '3': 'ok' } }, OUTDATED],
    ['AC-11 範囲内と範囲外', { dates: { '0': 'ok', '3': 'ng' } }, OUTDATED],
    ['AC-12 番号が 01', { dates: { '01': 'ok' } }, GENERIC],
    ['AC-12 番号が -1', { dates: { '-1': 'ok' } }, GENERIC],
    ['AC-12 番号が 1.5', { dates: { '1.5': 'ok' } }, GENERIC],
    ['AC-12 番号が abc', { dates: { abc: 'ok' } }, GENERIC],
    ['AC-12 値が maybe', { dates: { '0': 'maybe' } }, GENERIC],
    ['AC-12 dates が null', { dates: null }, GENERIC],
    ['AC-12 dates が配列', { dates: ['ok'] }, GENERIC],
    ['AC-12 dates が無い', { dates: undefined }, GENERIC],
  ])('%s', async (_, override, message) => {
    await expectRejected(override, message);
  });

  const badIds = ['', 'a/b', '.', '..', '__a__', 'a'.repeat(1501), 1];
  it.each([
    ...badIds.map((v) => ({ teamId: v })),
    ...badIds.map((v) => ({ sessionId: v })),
    { extra: 'x' },
  ])('AC-16 %j はセッションを読まずに拒否する', async (override) => {
    await expectRejected(override, GENERIC);
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it.each([
    ['無いセッション', null, 'not-found', 'セッションが見つかりません'],
    [
      '確定済み',
      { status: 'confirmed' },
      'failed-precondition',
      'このセッションは受付終了しています',
    ],
    [
      '期限切れ',
      { expiresAt: { toDate: () => new Date(0) } },
      'failed-precondition',
      'このセッションは有効期限切れです',
    ],
  ])('AC-17 %s', async (_, override, code, message) => {
    if (override) session(override);
    else mocks.get.mockResolvedValue({ exists: false, data: () => undefined });
    await expect(call(input({}))).rejects.toMatchObject({ code, message });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.notifyDiscord).not.toHaveBeenCalled();
  });
});
