import { defined } from '../../helpers/defined';
import { describe, expect, it } from 'vitest';
import { normalizeDates, planWiden, widenToFit, InvalidDatesError } from '@/lib/taskItems/dates';

/** 2026 年 12 月 day 日の JST の日時（実行環境の時刻帯に依らない） */
const d = (day: number, h = 0, m = 0, s = 0, ms = 0) =>
  new Date(Date.UTC(2026, 11, day, h - 9, m, s, ms));

describe('normalizeDates', () => {
  it('締切 12/20 の終日は、実行環境の時刻帯に依らず JST の日の境界で保存する', () => {
    const r = defined(normalizeDates({ startAt: null, dueAt: d(20, 23), allDay: true }));
    expect(r.startAt.toISOString()).toBe('2026-12-19T15:00:00.000Z');
    expect(r.dueAt.toISOString()).toBe('2026-12-20T15:00:00.000Z');
  });

  it('AC-3: 終日 12/10〜12/12 は 12/10 00:00 〜 12/13 00:00', () => {
    expect(normalizeDates({ startAt: d(10, 9), dueAt: d(12, 18), allDay: true })).toEqual({
      startAt: d(10),
      dueAt: d(13),
      allDay: true,
    });
  });

  it('AC-4: 時刻ありで締切だけなら、開始はその日の 00:00', () => {
    expect(normalizeDates({ startAt: null, dueAt: d(12, 15), allDay: false })).toEqual({
      startAt: d(12),
      dueAt: d(12, 15),
      allDay: false,
    });
  });

  it('AC-54: 開始だけなら、時刻ありは同じ日時、終日は同じ日', () => {
    expect(normalizeDates({ startAt: d(12, 15), dueAt: null, allDay: false })).toEqual({
      startAt: d(12, 15),
      dueAt: d(12, 15),
      allDay: false,
    });
    expect(normalizeDates({ startAt: d(12), dueAt: null, allDay: true })).toEqual({
      startAt: d(12),
      dueAt: d(13),
      allDay: true,
    });
  });

  it('AC-5: 開始が締切より後なら保存しない（終日・時刻あり）', () => {
    expect(() => normalizeDates({ startAt: d(12), dueAt: d(10), allDay: true })).toThrow(
      InvalidDatesError
    );
    expect(() => normalizeDates({ startAt: d(12, 10), dueAt: d(12, 9), allDay: false })).toThrow(
      InvalidDatesError
    );
  });

  it('AC-6: 秒未満を 0 に切り捨てる（秒は残す）', () => {
    expect(
      defined(normalizeDates({ startAt: null, dueAt: d(12, 15, 0, 30, 500), allDay: false })).dueAt
    ).toEqual(d(12, 15, 0, 30));
  });

  it('AC-51: 終日の締切 12/12 と時刻ありの 12/13 00:00 は同じ dueAt で、allDay で区別する', () => {
    const a = defined(normalizeDates({ startAt: null, dueAt: d(12), allDay: true }));
    const b = defined(normalizeDates({ startAt: null, dueAt: d(13), allDay: false }));
    expect(a.dueAt).toEqual(d(13));
    expect(b.dueAt).toEqual(d(13));
    expect([a.allDay, b.allDay]).toEqual([true, false]);
  });

  it('AC-53: 時刻ありから終日にすると日の境界まで広がる。終日を外すと保存値はそのまま', () => {
    const allDay = defined(normalizeDates({ startAt: d(10, 10), dueAt: d(12, 15), allDay: true }));
    expect(allDay).toEqual({ startAt: d(10), dueAt: d(13), allDay: true });
    expect(normalizeDates({ ...allDay, allDay: false })).toEqual({
      startAt: d(10),
      dueAt: d(13),
      allDay: false,
    });
  });

  it('両方空なら日時なし', () => {
    expect(normalizeDates({ startAt: null, dueAt: null, allDay: true })).toBeNull();
  });
});

describe('widenToFit / planWiden', () => {
  const parent = { startAt: d(10), dueAt: d(21), allDay: true };

  it('子が収まれば変えない', () => {
    expect(widenToFit(parent, { startAt: d(12), dueAt: d(19), allDay: true })).toBeNull();
  });

  it('はみ出した側だけ広げる', () => {
    expect(widenToFit(parent, { startAt: d(18), dueAt: d(23), allDay: true })).toEqual({
      startAt: d(10),
      dueAt: d(23),
      allDay: true,
    });
  });

  it('親が日時を持たなければ子と同じ範囲', () => {
    expect(widenToFit(null, { startAt: d(12), dueAt: d(15), allDay: true })).toEqual({
      startAt: d(12),
      dueAt: d(15),
      allDay: true,
    });
  });

  it('AC-52: 時刻ありの親に終日の子がはみ出すと、親を終日にして日の境界まで広げる', () => {
    expect(
      widenToFit(
        { startAt: d(10, 10), dueAt: d(20, 18), allDay: false },
        { startAt: d(18), dueAt: d(23), allDay: true }
      )
    ).toEqual({ startAt: d(10), dueAt: d(23), allDay: true });
  });

  it('両方とも時刻ありなら、はみ出した側に子の値を入れる', () => {
    expect(
      widenToFit(
        { startAt: d(10, 10), dueAt: d(20, 18), allDay: false },
        { startAt: d(11), dueAt: d(22, 9), allDay: false }
      )
    ).toEqual({ startAt: d(10, 10), dueAt: d(22, 9), allDay: false });
  });

  it('祖先を最上位まで広げ、変わらない祖先で止める', () => {
    const changes = planWiden(
      [
        { id: 'p', startAt: d(10), dueAt: d(21), allDay: true },
        { id: 'gp', startAt: null, dueAt: null, allDay: false },
        { id: 'root', startAt: d(1), dueAt: d(31), allDay: true },
      ],
      { startAt: d(18), dueAt: d(23), allDay: true }
    );
    expect(changes.map((c) => c.id)).toEqual(['p', 'gp']);
    expect(changes[1].before).toBeNull();
    expect(changes[1].after).toEqual({ startAt: d(10), dueAt: d(23), allDay: true });
  });
});

describe('時刻ありの子の最後の日', () => {
  it('締切ちょうど 00:00 の日は含めない（カレンダーと同じ）', () => {
    expect(
      widenToFit(
        { startAt: d(10), dueAt: d(12), allDay: true },
        { startAt: d(11, 10), dueAt: d(13), allDay: false }
      )
    ).toEqual({ startAt: d(10), dueAt: d(13), allDay: true });
  });
  it('開始と締切が同じ値なら開始の日だけ', () => {
    expect(
      widenToFit(
        { startAt: d(10), dueAt: d(11), allDay: true },
        { startAt: d(12), dueAt: d(12), allDay: false }
      )
    ).toEqual({ startAt: d(10), dueAt: d(13), allDay: true });
  });
});
