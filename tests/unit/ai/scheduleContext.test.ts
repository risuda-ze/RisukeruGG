import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseProposalDateTime } from '@/lib/ai/parseProposal';
import { toAiScheduleContext } from '@/lib/ai/scheduleContext';

/** AI とやり取りする日時が、実行環境の時刻帯に依らず JST になること（AI-009-2・AI-014-2） */
const originalTz = process.env.TZ;
afterAll(() => {
  process.env.TZ = originalTz;
});

describe.each(['UTC', 'Asia/Tokyo', 'America/Los_Angeles'])('時刻帯 %s', (tz) => {
  beforeAll(() => {
    process.env.TZ = tz;
  });

  it('時刻指定のスケジュールは、開始・終了を JST の日時で表記する', () => {
    expect(
      toAiScheduleContext({
        title: '配信',
        startAt: new Date(Date.UTC(2026, 11, 14, 20 - 9)),
        endAt: new Date(Date.UTC(2026, 11, 14, 22 - 9)),
        allDay: false,
      })
    ).toEqual({
      title: '配信',
      startAt: '2026/12/14 20:00',
      endAt: '2026/12/14 22:00',
      allDay: false,
    });
  });

  it('終日のスケジュールの終了は、含まれる最終日（JST）にする', () => {
    expect(
      toAiScheduleContext({
        title: '遠征',
        // 終日 JST 12/15〜12/16（終了は排他的に 12/17 00:00）
        startAt: new Date(Date.UTC(2026, 11, 15, -9)),
        endAt: new Date(Date.UTC(2026, 11, 17, -9)),
        allDay: true,
      })
    ).toEqual({
      title: '遠征',
      startAt: '2026/12/15 00:00',
      endAt: '2026/12/16 00:00',
      allDay: true,
    });
  });

  it('allDay が無いスケジュールは、時刻指定として扱う', () => {
    expect(
      toAiScheduleContext({
        title: '配信',
        startAt: new Date(Date.UTC(2026, 11, 14, 15)),
        endAt: new Date(Date.UTC(2026, 11, 14, 16)),
      })
    ).toMatchObject({ startAt: '2026/12/15 00:00', endAt: '2026/12/15 01:00', allDay: false });
  });

  // AI-014-2 の形式（YYYY-MM-DDTHH:mm、任意の秒・小数秒 3 桁、秒まで書いた値には任意の Z か ±HH:mm）の値
  it.each([
    ['2026-12-15T20:00', '2026-12-15T11:00:00.000Z'],
    ['2026-12-15T20:00:00', '2026-12-15T11:00:00.000Z'],
    ['2026-12-15T20:00:00.123', '2026-12-15T11:00:00.123Z'],
    ['2026-12-15T00:00:00', '2026-12-14T15:00:00.000Z'],
    ['2026-12-15T13:00:00Z', '2026-12-15T13:00:00.000Z'],
    ['2026-12-15T20:00:00.500Z', '2026-12-15T20:00:00.500Z'],
    ['2026-12-15T20:00:00+09:00', '2026-12-15T11:00:00.000Z'],
    ['2026-12-15T20:00:00-05:30', '2026-12-16T01:30:00.000Z'],
  ])('形式に当たる %s は %s として読む', (value, expected) => {
    expect(parseProposalDateTime(value).toISOString()).toBe(expected);
  });

  // 時刻帯の指定が無い YYYY-MM-DD・YYYY-MM は、時刻を補わず Invalid Date（登録が止まる）
  it.each(['2026-12-15', '2026-12', '2026-02-30', '2026-13'])(
    '時刻を持たない %s は Invalid Date',
    (value) => {
      expect(Number.isNaN(parseProposalDateTime(value).getTime())).toBe(true);
    }
  );
});
