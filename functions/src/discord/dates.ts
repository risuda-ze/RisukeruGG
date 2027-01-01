/**
 * Discord の本文に使う日付の関数（純粋関数。I/O なし・ユニットテスト対象）。
 * 日付は JST の暦日で扱う（NFR-010）。
 */

function jstParts(d: Date, options: Intl.DateTimeFormatOptions): (type: string) => string {
  const parts = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    ...options,
  }).formatToParts(d);
  return (type) => parts.find((p) => p.type === type)?.value ?? '';
}

/** JST の日付表示（M/D（曜））。null は「未設定」 */
export function formatDateJst(d: Date | null): string {
  if (!d) return '未設定';
  const get = jstParts(d, { month: 'numeric', day: 'numeric', weekday: 'short' });
  return `${get('month')}/${get('day')}（${get('weekday')}）`;
}

/** JST の日付表示（M/D） */
export function formatMonthDayJst(d: Date): string {
  const get = jstParts(d, { month: 'numeric', day: 'numeric' });
  return `${get('month')}/${get('day')}`;
}

/** JST の時刻表示（HH:mm） */
export function formatTimeJst(d: Date): string {
  const get = jstParts(d, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return `${get('hour')}:${get('minute')}`;
}

/** JST の現在時（0〜23） */
export function jstHour(d: Date): number {
  // format() は ja-JP で「9時」を返すため、時の部分だけを取り出す
  return Number(jstParts(d, { hour: '2-digit', hourCycle: 'h23' })('hour'));
}

/** ダイジェストの時刻 'HH:mm' の時（不正・未設定は既定の 9。IN-023） */
export function digestHourOf(time: string | undefined): number {
  const m = /^(\d{1,2}):/.exec(time ?? '');
  const h = m ? Number(m[1]) : 9;
  return Number.isInteger(h) && h >= 0 && h <= 23 ? h : 9;
}

/** ダイジェストの処理済みの記録の ID。起動の予定時刻を JST の yyyy-MM-ddTHH にする（IN-027-3） */
export function digestRunId(d: Date): string {
  return new Date(d.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 13);
}

/** 開始前リマインダーの種類。通知設定のトグル名と同じ */
export type ReminderFlag = 'notifyBefore1h' | 'notifyBefore15min';

/** 開始前リマインダーの処理済みの記録の ID。開始日時は JST の yyyy-MM-ddTHH:mm にする（IN-003-3） */
export function reminderRecordId(scheduleId: string, startAt: Date, flag: ReminderFlag): string {
  const jst = new Date(startAt.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 16);
  return `${scheduleId}_${jst}_${flag}`;
}

/** JST の暦日で日数差（b − a） */
export function diffCalendarDaysJst(a: Date, b: Date): number {
  const toJstDay = (d: Date) => Math.floor((d.getTime() + 9 * 60 * 60 * 1000) / 86_400_000);
  return toJstDay(b) - toJstDay(a);
}
