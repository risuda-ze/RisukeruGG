import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions/v2';
import { db } from '../lib/admin';
import { claimOnce } from '../discord/claimOnce';
import { notifyDiscord } from '../discord/notifyDiscord';
import { discordBotToken } from '../discord/botToken';
import type { DiscordEmbed, DiscordEmbedField } from '../discord/sendWebhook';

const REGION = 'asia-northeast1';

/** タスクの変更の記録（teams/{teamId}/taskItemEvents/{eventId}）のうち、通知に使う項目 */
export interface TaskItemNoticeEvent {
  itemId: string;
  rootId: string;
  type: string;
  before: unknown;
  after: unknown;
  source: string;
}

/** 1 操作で送る通知。null は送らない */
export type TaskItemNotice =
  | { kind: 'created'; event: TaskItemNoticeEvent }
  | { kind: 'updated'; changes: TaskItemNoticeEvent[] }
  | null;

/** 表示名の解決結果。キーは状態の ID・所属者の UID */
export interface NoticeNames {
  statuses: Record<string, string>;
  members: Record<string, string>;
}

function toMillis(v: unknown): number | null {
  const t = v as { toMillis?: () => number } | null;
  return t && typeof t.toMillis === 'function' ? t.toMillis() : null;
}

/** 記録の日時（{ startAt, dueAt, allDay } か null）から締切を取り出す */
function dueOf(range: unknown): { ms: number; allDay: boolean } | null {
  const r = range as { dueAt?: unknown; allDay?: unknown } | null;
  const ms = toMillis(r?.dueAt);
  return ms === null ? null : { ms, allDay: r?.allDay === true };
}

/** 締切の表示（JST）。終日の dueAt は締切日の翌日 00:00 なので、その直前の日を出す */
function formatDue(range: unknown): string {
  const due = dueOf(range);
  if (!due) return 'なし';
  return new Date(due.allDay ? due.ms - 1 : due.ms).toLocaleString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...(due.allDay ? {} : { hour: '2-digit', minute: '2-digit' }),
  });
}

function dueChanged(e: TaskItemNoticeEvent): boolean {
  const [a, b] = [dueOf(e.before), dueOf(e.after)];
  return a?.ms !== b?.ms || a?.allDay !== b?.allDay;
}

/** 対象のタスク自身の状態が変わったか。配下だけが変わる操作でも記録は残り、そのとき変更前後の状態は同じ */
function statusChanged(e: TaskItemNoticeEvent): boolean {
  return e.before !== (e.after as { columnId: string }).columnId;
}

/** 状態の変更の記録の配下の件数。記録の内容は Rules で確かめないため、1 以上の整数でなければ 0 とする */
function descendants(e: TaskItemNoticeEvent): number {
  const n = (e.after as { descendantCount?: unknown }).descendantCount;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : 0;
}

/** 状態の変更として通知するか。対象自身が変わったか、配下を持つ（配下だけが変わった）とき */
function statusNotified(e: TaskItemNoticeEvent): boolean {
  return statusChanged(e) || descendants(e) > 0;
}

const NOTIFIED_CHANGES = ['item.title_changed', 'item.assignee_changed'];

/**
 * 1 操作の記録（同じ opId の記録すべて。先頭が seq 0）から、送る通知を決める。
 * 使うのは操作の対象のタスク（seq 0 の itemId）の記録だけ。自動で広がった親の記録は使わない。
 */
export function selectTaskItemNotice(events: TaskItemNoticeEvent[]): TaskItemNotice {
  const head = events[0] as TaskItemNoticeEvent | undefined;
  if (!head) return null;
  if (head.type === 'item.created') {
    // Discord からの作成は Bot の返信と重なるため送らない
    return head.source === 'discord' ? null : { kind: 'created', event: head };
  }
  const changes = events.filter(
    (e) =>
      e.itemId === head.itemId &&
      (NOTIFIED_CHANGES.includes(e.type) ||
        (e.type === 'item.status_changed' && statusNotified(e)) ||
        (e.type === 'item.dates_changed' && dueChanged(e)))
  );
  return changes.length > 0 ? { kind: 'updated', changes } : null;
}

export function buildTaskItemCreatedEmbed(args: {
  title: string;
  statusName: string | null;
  assigneeName: string | null;
  /** 最上位タスクのタイトル。子のときだけ */
  rootTitle: string | null;
  /** 進め方から生成したときの子の件数 */
  childCount: number | null;
}): DiscordEmbed {
  const fields: DiscordEmbedField[] = [{ name: 'タイトル', value: args.title, inline: true }];
  if (args.statusName) fields.push({ name: 'ステータス', value: args.statusName, inline: true });
  if (args.assigneeName) fields.push({ name: '担当', value: args.assigneeName, inline: true });
  if (args.rootTitle) fields.push({ name: '親タスク', value: args.rootTitle, inline: true });
  if (args.childCount !== null)
    fields.push({ name: '子タスク', value: `${args.childCount} 件`, inline: true });
  return { title: '📝 タスクが追加されました', color: 0x4ade80, fields };
}

/** 変更の記録 1 件を「変更前 → 変更後」の行にする */
function changeField(e: TaskItemNoticeEvent, names: NoticeNames): DiscordEmbedField {
  const status = (id: unknown) => names.statuses[id as string] ?? '—';
  const member = (uid: unknown) => names.members[uid as string] ?? 'なし';
  switch (e.type) {
    case 'item.title_changed':
      return { name: 'タイトル', value: `${String(e.before)} → ${String(e.after)}`, inline: false };
    case 'item.status_changed': {
      const after = e.after as { columnId: string };
      const count = descendants(e);
      if (!statusChanged(e))
        return {
          name: 'ステータス',
          value: `配下 ${count} 件を ${status(after.columnId)} にそろえた`,
          inline: false,
        };
      const below = count ? `（配下 ${count} 件も同じ状態）` : '';
      return {
        name: 'ステータス',
        value: `${status(e.before)} → ${status(after.columnId)}${below}`,
        inline: false,
      };
    }
    case 'item.assignee_changed':
      return { name: '担当', value: `${member(e.before)} → ${member(e.after)}`, inline: false };
    default:
      return {
        name: '締切',
        value: `${formatDue(e.before)} → ${formatDue(e.after)}`,
        inline: false,
      };
  }
}

export function buildTaskItemUpdatedEmbed(
  title: string,
  changes: TaskItemNoticeEvent[],
  names: NoticeNames
): DiscordEmbed {
  return {
    title: '✏️ タスクが更新されました',
    color: 0xef9f27,
    fields: [
      { name: 'タスク', value: title, inline: false },
      ...changes.map((e) => changeField(e, names)),
    ],
  };
}

/** ID の一覧を、存在するドキュメントの field の値に解決する */
async function resolveNames(
  collectionPath: string,
  ids: unknown[],
  field: string
): Promise<Record<string, string>> {
  const unique = [
    ...new Set(ids.filter((id): id is string => typeof id === 'string' && id !== '')),
  ];
  const snaps = await Promise.all(unique.map((id) => db.doc(`${collectionPath}/${id}`).get()));
  const names: Record<string, string> = {};
  for (const s of snaps) {
    const name = s.data()?.[field];
    if (typeof name === 'string') names[s.id] = name;
  }
  return names;
}

/** 送ると決まった後に、同じ操作の記録とタスクを読んで Embed を作る。送らない操作は null */
async function buildNoticeEmbed(
  teamId: string,
  head: TaskItemNoticeEvent,
  opId: unknown
): Promise<DiscordEmbed | null> {
  let events = [head];
  // 作成の記録は必ず操作の対象のもので、同じ操作の残りは広がった親の記録だけなので読まない
  if (head.type !== 'item.created' && typeof opId === 'string') {
    const snap = await db
      .collection(`teams/${teamId}/taskItemEvents`)
      .where('opId', '==', opId)
      .get();
    events = snap.docs.map((d) => d.data()).sort((a, b) => a.seq - b.seq) as TaskItemNoticeEvent[];
  }
  const notice = selectTaskItemNotice(events);
  if (!notice) return null;

  const itemsPath = `teams/${teamId}/taskItems`;
  const item = (await db.doc(`${itemsPath}/${head.itemId}`).get()).data();
  // 通知より先に削除されたタスクは通知しない（削除は通知の対象外）
  if (!item) return null;
  const statusNames = (ids: unknown[]) => resolveNames(`teams/${teamId}/taskStatuses`, ids, 'name');
  const memberNames = (ids: unknown[]) =>
    resolveNames(`teams/${teamId}/members`, ids, 'displayName');

  if (notice.kind === 'created') {
    const after = notice.event.after as { title: string; childCount?: number };
    const [statuses, members, root] = await Promise.all([
      statusNames([item.columnId]),
      memberNames([item.assigneeId]),
      head.rootId === head.itemId ? null : db.doc(`${itemsPath}/${head.rootId}`).get(),
    ]);
    return buildTaskItemCreatedEmbed({
      title: after.title,
      statusName: statuses[item.columnId as string] ?? null,
      assigneeName: members[item.assigneeId as string] ?? null,
      rootTitle: (root?.data()?.title as string | undefined) ?? null,
      childCount: after.childCount ?? null,
    });
  }
  const of = (type: string) => notice.changes.filter((e) => e.type === type);
  const [statuses, members] = await Promise.all([
    statusNames(
      of('item.status_changed').flatMap((e) => [
        e.before,
        (e.after as { columnId: string }).columnId,
      ])
    ),
    memberNames(of('item.assignee_changed').flatMap((e) => [e.before, e.after])),
  ]);
  return buildTaskItemUpdatedEmbed(item.title as string, notice.changes, { statuses, members });
}

/**
 * 変更の記録 1 件の作成を受け、その操作の通知を 1 通送る。
 * seq が 0 の記録だけで動き、同じ opId の記録を読んでまとめる。opId の無い記録は、その 1 件だけの操作。
 * eventId は変更の記録のドキュメント ID。同じ記録の 2 回目を見分けるのに使う（IN-003-5）。
 * 送信の失敗はログに残すだけで、例外を投げない（IN-005）。
 */
export async function notifyTaskItemOperation(
  teamId: string,
  eventId: string,
  record: FirebaseFirestore.DocumentData
): Promise<void> {
  if ((record.seq ?? 0) !== 0) return;
  const head = record as TaskItemNoticeEvent;
  // 設定を読む前に分かる「送らない」はここで返す（残りは buildNoticeEmbed が決める）
  if (head.type === 'item.created' && !selectTaskItemNotice([head])) return;

  try {
    await notifyDiscord(
      teamId,
      head.type === 'item.created' ? 'notifyOnTaskCreate' : 'notifyOnTaskUpdate',
      async () => {
        const embed = await buildNoticeEmbed(teamId, head, record.opId);
        if (!embed) return null;
        // 送ると決まった記録だけを処理済みにする。同じ記録の 2 回目は送らない（IN-003-5）
        return (await claimOnce(`teams/${teamId}/discordNotifiedEvents/${eventId}`)) ? embed : null;
      }
    );
  } catch (err) {
    logger.warn('タスクの Discord 通知に失敗しました', { teamId, itemId: head.itemId, err });
  }
}

/** タスクの作成・変更を、1 操作 1 通で通知チャンネルへ送る（IN-003-1 / IN-003-2） */
export const notifyTaskItemEvent = onDocumentCreated(
  {
    document: 'teams/{teamId}/taskItemEvents/{eventId}',
    region: REGION,
    secrets: [discordBotToken],
  },
  async (event) => {
    const record = event.data?.data();
    if (record) await notifyTaskItemOperation(event.params.teamId, event.params.eventId, record);
  }
);
