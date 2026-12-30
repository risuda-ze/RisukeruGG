import { diffCalendarDaysJst, formatDateJst, formatMonthDayJst } from '../discord/dates';
import type { DiscordActionRow } from '../discord/rest';
import { dueDayOf, type SummaryItem } from './summary';

/**
 * タスクの朝ダイジェストと締切前リマインドの本文（純粋関数。I/O なし・ユニットテスト対象。IN-027 / IN-028）。
 */

/** ダイジェスト・リマインドに使う未完了のタスク */
export interface DigestItem extends SummaryItem {
  /** 最上位タスクの ID（最上位自身なら自分の ID） */
  rootId: string;
  /** 動画依頼のタスク（videoRequestId か thumbnailRequestId を持つ） */
  videoTask: boolean;
}

/** 変更の記録（taskItemEvents）のうち、ダイジェストに使う項目 */
export interface DigestEvent {
  type: string;
  itemId: string;
  rootId: string;
  after: unknown;
}

/** 未完了のタスクのうち、未完了の子を持たないもの（単発タスクと、子がすべて完了した親を含む） */
export function selectDigestTargets(openItems: readonly DigestItem[]): DigestItem[] {
  const parents = new Set(openItems.map((i) => i.parentId));
  return openItems.filter((i) => !parents.has(i.id));
}

/** 今日から締切の日までの日数（JST の暦日）。日時がなければ null */
function daysUntilDue(item: DigestItem, now: Date): number | null {
  const day = dueDayOf(item);
  return day ? diffCalendarDaysJst(now, day) : null;
}

export interface TaskItemDigestInput {
  targets: readonly DigestItem[];
  /** 直近 24 時間の変更の記録 */
  events: readonly DigestEvent[];
  /** 最上位タスクの ID → タイトル。対象の最上位すべてと、記録の最上位のうち存在するもの */
  rootTitles: ReadonlyMap<string, string>;
  /** 完了の状態（role: 'done'）の ID */
  doneStatusIds: ReadonlySet<string>;
  /** 担当者の UID → メンション・表示名・「担当未定」・「元メンバー」 */
  memberLabel: (uid: string | null) => string;
  now: Date;
}

/** ダイジェスト本文。該当なしの節は省き、すべて該当なしなら null（投稿しない） */
export function buildTaskItemDigest(input: TaskItemDigestInput): string | null {
  const { targets, rootTitles, memberLabel, now } = input;
  const line = (i: DigestItem, extra = '') => {
    // 子の最上位は、呼び出し側が rootTitles に必ず入れる（子があれば最上位も存在する）
    let title = i.title;
    if (i.rootId !== i.id) {
      const rootTitle = rootTitles.get(i.rootId);
      if (rootTitle === undefined) {
        throw new Error(`最上位タスク ${i.rootId} のタイトルが rootTitles にありません`);
      }
      title = `${rootTitle} › ${i.title}`;
    }
    return `・${title} — ${memberLabel(i.assigneeId)}${extra}`;
  };

  const today = targets.filter((i) => daysUntilDue(i, now) === 0);
  const overdue = targets
    .flatMap((item) => {
      const dueDay = dueDayOf(item);
      const days = daysUntilDue(item, now);
      return dueDay && days !== null && days < 0 ? [{ item, dueDay, days }] : [];
    })
    .sort((a, b) => a.dueDay.getTime() - b.dueDay.getTime());
  // 動画依頼のタスクは担当者が空のまま運用するため出さない
  const unassigned = targets.filter((i) => !i.assigneeId && !i.videoTask);

  const sections: Array<{ title: string; lines: string[] }> = [];
  if (today.length > 0) sections.push({ title: '📅 今日が締切', lines: today.map((i) => line(i)) });
  if (overdue.length > 0) {
    sections.push({
      title: '⚠️ 締切を過ぎています',
      lines: overdue.map((o) => line(o.item, `（${-o.days}日超過）`)),
    });
  }
  if (unassigned.length > 0) {
    sections.push({ title: '👤 担当が決まっていません', lines: unassigned.map((i) => line(i)) });
  }
  const changes = summarizeTaskItemEvents(input.events, rootTitles, input.doneStatusIds);
  if (changes.length > 0) sections.push({ title: '🕘 昨日からの変更', lines: changes });
  if (sections.length === 0) return null;

  const header = `☀️ **今日のタスク**（${formatDateJst(now)}）`;
  const body = sections.map((s) => [`**${s.title}**`, ...s.lines].join('\n')).join('\n\n');
  const text = `${header}\n\n${body}`;
  return text.length > 1990 ? `${text.slice(0, 1987)}…` : text;
}

/** 「昨日からの変更」の行。新しい最上位タスク、最上位タスクごとの完了の件数、担当の変更の件数 */
export function summarizeTaskItemEvents(
  events: readonly DigestEvent[],
  rootTitles: ReadonlyMap<string, string>,
  doneStatusIds: ReadonlySet<string>
): string[] {
  const lines: string[] = [];
  const createdRoots = events.filter((e) => e.type === 'item.created' && e.itemId === e.rootId);
  if (createdRoots.length > 5) {
    lines.push(`・新しいタスク ${createdRoots.length} 件`);
  } else {
    for (const e of createdRoots) {
      lines.push(`・新しいタスク「${(e.after as { title: string }).title}」`);
    }
  }

  const doneByRoot = new Map<string, number>();
  for (const e of events) {
    if (e.type !== 'item.status_changed') continue;
    if (!doneStatusIds.has((e.after as { columnId: string }).columnId)) continue;
    doneByRoot.set(e.rootId, (doneByRoot.get(e.rootId) ?? 0) + 1);
  }
  for (const [rootId, n] of doneByRoot) {
    // 削除済みの最上位は、タイトルを出せないため行にしない
    const title = rootTitles.get(rootId);
    if (title !== undefined) lines.push(`・「${title}」で ${n} 件が完了`);
  }

  const assigned = events.filter((e) => e.type === 'item.assignee_changed').length;
  if (assigned > 0) lines.push(`・担当の変更 ${assigned} 件`);
  return lines;
}

/** 締切前リマインドの対象と、締切までの日数。reminderDays に一致するものだけ */
export function selectReminderTargets(
  targets: readonly DigestItem[],
  reminderDays: readonly number[],
  now: Date
): Array<{ item: DigestItem; days: number }> {
  const result: Array<{ item: DigestItem; days: number }> = [];
  for (const item of targets) {
    const days = daysUntilDue(item, now);
    if (days !== null && reminderDays.includes(days)) result.push({ item, days });
  }
  return result;
}

/** 締切前リマインドの本文とボタン。完了の状態が無いチームと動画依頼のタスクには、完了ボタンを付けない */
export function buildTaskItemReminder(args: {
  teamId: string;
  item: DigestItem;
  days: number;
  assigneeLabel: string;
  url: string;
  withDoneButton: boolean;
}): { content: string; components: DiscordActionRow[] } {
  const { teamId, item, days, assigneeLabel, url, withDoneButton } = args;
  const when = days === 0 ? '今日' : days === 1 ? '明日' : `${days}日後`;
  const dueDay = dueDayOf(item);
  if (!dueDay) throw new Error(`締切のないタスク ${item.id} のリマインドは作れません`);
  const content = `⏰ ${assigneeLabel} **【${item.title}】** の締切は ${formatMonthDayJst(dueDay)}（${when}）です\n🔗 ${url}`;
  if (!withDoneButton || item.videoTask) return { content, components: [] };
  return {
    content,
    components: [
      {
        type: 1,
        components: [
          { type: 2, style: 3, label: '完了', custom_id: `item_done:${teamId}:${item.id}` },
        ],
      },
    ],
  };
}
