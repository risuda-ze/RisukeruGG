import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aiToday } from '@/lib/ai/today';

/** AI に渡す「今日」が、実行環境の時刻帯に依らず JST の日付になること */
const originalTz = process.env.TZ;
afterAll(() => {
  process.env.TZ = originalTz;
});

describe.each(['UTC', 'Asia/Tokyo', 'America/Los_Angeles'])('時刻帯 %s', (tz) => {
  beforeAll(() => {
    process.env.TZ = tz;
  });

  it('JST 12/14 03:00 は 12/14', () => {
    // JST 2026-12-14 03:00 = UTC 2026-12-13 18:00
    expect(aiToday(new Date(Date.UTC(2026, 11, 13, 18)))).toEqual({
      today: '2026年12月14日月曜日',
      todayISO: '2026-12-14',
    });
  });

  it('JST 12/14 23:59 は 12/14', () => {
    expect(aiToday(new Date(Date.UTC(2026, 11, 14, 14, 59))).todayISO).toBe('2026-12-14');
  });
});
