import { toJstDateString } from '@/lib/googleCalendar/export';

/**
 * AI に渡す「今日」。実行環境の時刻帯に依らず JST の日付で作る（サーバーは UTC で動くため）
 * today: 日本語形式（例: 2026年12月14日月曜日）、todayISO: yyyy-MM-dd
 */
export function aiToday(now: Date): { today: string; todayISO: string } {
  return {
    today: now.toLocaleDateString('ja-JP', {
      timeZone: 'Asia/Tokyo',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'long',
    }),
    todayISO: toJstDateString(now),
  };
}
