import {
  diffCalendarDaysJst,
  formatDateJst,
  formatMonthDayJst,
  formatTimeJst,
} from '../discord/dates';
import type { DiscordActionRow } from '../discord/rest';

/**
 * タスクの Discord 表示（純粋関数。I/O なし・ユニットテスト対象）。
 *
 * - 要約メッセージ: 進め方から生成した親タスクのスレッドの先頭に置き、操作のたびに書き換える
 * - 子タスクの通知: スレッドを持つ最上位の直下の子 1 件ごとに投稿し、完了ボタンを持つ
 */

/** 要約・通知に使うタスクの項目（Firestore の taskItems から必要な分だけ） */
export interface SummaryItem {
  id: string;
  title: string;
  columnId: string;
  assigneeId: string | null;
  startAt: Date | null;
  /** 終日なら締切の日の翌日 00:00 */
  dueAt: Date | null;
  allDay: boolean;
  parentId: string | null;
  order: number;
}

export interface SummaryStatus {
  id: string;
  name: string;
  order: number;
  /** 完了の状態（role: 'done'）か */
  done: boolean;
}

/** 締切の日を表す時刻。終日なら dueAt の直前（前日）、時刻ありなら dueAt */
export function dueDayOf(item: Pick<SummaryItem, 'dueAt' | 'allDay'>): Date | null {
  if (!item.dueAt) return null;
  return item.allDay ? new Date(item.dueAt.getTime() - 1) : item.dueAt;
}

/** 完了ボタンで移す状態。完了の状態のうち order が最小のもの。無ければ null */
export function doneStatusIdOf(statuses: readonly SummaryStatus[]): string | null {
  const done = statuses.filter((s) => s.done).sort((a, b) => a.order - b.order)[0] as
    | SummaryStatus
    | undefined;
  return done?.id ?? null;
}

export function taskItemUrl(baseUrl: string, itemId: string): string {
  return `${baseUrl}/gantt?item=${itemId}`;
}

/** 締切の表示。終日なら日付、時刻ありなら日時、日時がなければ「未設定」 */
function formatDue(item: Pick<SummaryItem, 'dueAt' | 'allDay'>): string {
  const day = dueDayOf(item);
  if (!day) return '未設定';
  return item.allDay ? formatDateJst(day) : `${formatDateJst(day)} ${formatTimeJst(day)}`;
}

export interface TaskItemSummaryInput {
  root: SummaryItem;
  /** 最上位の配下すべて（最上位自身は含めない） */
  descendants: readonly SummaryItem[];
  statuses: readonly SummaryStatus[];
  /** 担当者の UID → メンションまたは表示名 */
  memberLabel: (uid: string | null) => string;
  /** Web の URL（/gantt?item={最上位の ID}） */
  url: string;
  now: Date;
}

/** 要約メッセージの本文（Discord の 2,000 文字制限内に収める） */
export function buildTaskItemSummary(input: TaskItemSummaryInput): string {
  const { root, descendants, statuses, memberLabel, url, now } = input;
  const statusOf = (id: string) => statuses.find((s) => s.id === id);
  const isDone = (item: SummaryItem) => statusOf(item.columnId)?.done === true;
  const statusName = (item: SummaryItem) => statusOf(item.columnId)?.name ?? '—';

  // 進捗は、配下のうち子を持たないタスクで数える
  const parentIds = new Set(descendants.map((d) => d.parentId));
  const leaves = descendants.filter((d) => !parentIds.has(d.id));

  const lines: string[] = [];
  lines.push(`📋 **${root.title}**（${statusName(root)}）`);
  lines.push(`締切: ${formatDue(root)} ・ 進捗 ${leaves.filter(isDone).length}/${leaves.length}`);
  lines.push('');
  const children = descendants
    .filter((d) => d.parentId === root.id)
    .sort((a, b) => a.order - b.order);
  for (const c of children) {
    const done = isDone(c);
    lines.push(
      `${done ? '✅' : '⬜'} [${statusName(c)}] ${c.title} — ${memberLabel(c.assigneeId)} ・ ${formatDue(c)}${dueNote(c, done, now)}`
    );
  }
  lines.push('');
  lines.push(`🔗 ${url}`);
  const text = lines.join('\n');
  return text.length > 1990 ? `${text.slice(0, 1987)}…` : text;
}

/** 未完了で締切を過ぎていれば「N日超過」、当日なら「今日」 */
function dueNote(item: SummaryItem, done: boolean, now: Date): string {
  const day = dueDayOf(item);
  if (!day || done) return '';
  const days = diffCalendarDaysJst(now, day);
  if (days < 0) return ` ⚠️${-days}日超過`;
  if (days === 0) return ' ⚠️今日';
  return '';
}

export interface ChildNoticeMessage {
  content: string;
  components: DiscordActionRow[];
}

/** 子タスクの通知。完了の状態が無いチームでは完了ボタンを付けない */
export function buildChildNotice(args: {
  teamId: string;
  item: SummaryItem;
  /** メンション、表示名、「担当未定」、「元メンバー」のいずれか */
  assigneeLabel: string;
  url: string;
  withDoneButton: boolean;
}): ChildNoticeMessage {
  const { teamId, item, assigneeLabel, url, withDoneButton } = args;
  const day = dueDayOf(item);
  const dates =
    item.startAt && day
      ? ` 開始 ${formatMonthDayJst(item.startAt)} 〜 締切 ${formatMonthDayJst(day)}`
      : '';
  const buttons: DiscordActionRow['components'] = [];
  if (withDoneButton) {
    buttons.push({
      type: 2,
      style: 3,
      label: '完了',
      custom_id: `item_done:${teamId}:${item.id}`,
    });
  }
  buttons.push({ type: 2, style: 5, label: 'Web で開く', url });
  return {
    content: `**【${item.title}】** ${assigneeLabel}${dates}`,
    components: [{ type: 1, components: buttons }],
  };
}
