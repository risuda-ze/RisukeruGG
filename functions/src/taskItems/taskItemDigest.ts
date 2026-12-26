import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import { db } from '../lib/admin';
import { discordBotToken } from '../discord/botToken';
import { claimOnce } from '../discord/claimOnce';
import { digestHourOf, digestRunId, jstHour } from '../discord/dates';
import { sendMessage } from '../discord/rest';
import {
  appBaseUrl,
  loadDiscordConfig,
  loadMembers,
  type DiscordConfig,
} from '../discord/teamContext';
import { assigneeLabels, loadStatuses, toSummaryItem } from './discordSync';
import {
  buildTaskItemDigest,
  buildTaskItemReminder,
  selectDigestTargets,
  selectReminderTargets,
  type DigestEvent,
  type DigestItem,
} from './digest';
import { doneStatusIdOf, taskItemUrl } from './summary';

/** リマインドの日が未設定のチームは「1 日前」だけ */
const DEFAULT_REMINDER_DAYS = [1];

function toDigestItem(id: string, data: FirebaseFirestore.DocumentData): DigestItem {
  return {
    ...toSummaryItem(id, data),
    rootId: (data.ancestorIds as string[] | undefined)?.[0] ?? id,
    videoTask: Boolean(data.videoRequestId) || Boolean(data.thumbnailRequestId),
  };
}

/** 1 チームのダイジェストとリマインドを送る。ダイジェストを投稿できたら true */
async function sendTeamDigest(
  teamId: string,
  config: DiscordConfig,
  channelId: string,
  now: Date
): Promise<boolean> {
  const statuses = await loadStatuses(teamId);
  const openIds = statuses.filter((s) => !s.done).map((s) => s.id);
  if (openIds.length === 0) return false;

  const itemsCol = db.collection(`teams/${teamId}/taskItems`);
  const [openSnap, eventsSnap, members] = await Promise.all([
    itemsCol.where('columnId', 'in', openIds).get(),
    db
      .collection(`teams/${teamId}/taskItemEvents`)
      .where('createdAt', '>=', new Date(now.getTime() - 24 * 60 * 60 * 1000))
      .get(),
    loadMembers(teamId),
  ]);
  const targets = selectDigestTargets(openSnap.docs.map((d) => toDigestItem(d.id, d.data())));
  const events: DigestEvent[] = eventsSnap.docs.map((d) => ({
    type: d.get('type') as string,
    itemId: d.get('itemId') as string,
    rootId: d.get('rootId') as string,
    after: d.get('after') as unknown,
  }));

  // 最上位タスク（タイトルとスレッド）。未完了で読めていないもの（完了・削除済み）は読み直す
  const roots = new Map<string, FirebaseFirestore.DocumentData>();
  for (const d of openSnap.docs) if (!d.get('parentId')) roots.set(d.id, d.data());
  const missing = new Set(
    [...targets.map((t) => t.rootId), ...events.map((e) => e.rootId)].filter((id) => !roots.has(id))
  );
  await Promise.all(
    [...missing].map(async (id) => {
      const data = (await itemsCol.doc(id).get()).data();
      if (data) roots.set(id, data);
    })
  );

  const memberLabel = await assigneeLabels(teamId, config.guildId, members, targets);
  const message = buildTaskItemDigest({
    targets,
    events,
    rootTitles: new Map([...roots].map(([id, d]) => [id, d.title as string])),
    doneStatusIds: new Set(statuses.filter((s) => s.done).map((s) => s.id)),
    memberLabel,
    now,
  });
  const digestSent =
    message !== null &&
    (await sendMessage(channelId, { content: message, allowed_mentions: { parse: ['users'] } })) !==
      null;

  // 締切前リマインド: 最上位がスレッドを持てばそこへ、無ければダイジェストの送信先へ
  const withDoneButton = doneStatusIdOf(statuses) !== null;
  const baseUrl = appBaseUrl();
  const reminderDays = config.taskReminderDays ?? DEFAULT_REMINDER_DAYS;
  for (const { item, days } of selectReminderTargets(targets, reminderDays, now)) {
    const thread = (roots.get(item.rootId)?.discord as { threadId?: string } | null | undefined)
      ?.threadId;
    await sendMessage(thread ?? channelId, {
      ...buildTaskItemReminder({
        teamId,
        item,
        days,
        assigneeLabel: memberLabel(item.assigneeId),
        url: taskItemUrl(baseUrl, item.id),
        withDoneButton,
      }),
      allowed_mentions: { parse: ['users'] },
    });
  }
  return digestSent;
}

/**
 * `now` の時（JST）が `digestTime` と一致するチームへ、朝ダイジェストと締切前リマインドを送る。
 * 1 チームの失敗はログに残し、ほかのチームの処理を続ける（IN-029）。
 * `now` は起動の予定時刻。対象チームごとに処理済みの記録を作り、同じ予定時刻の 2 回目では送らない（IN-027-3）。
 */
export async function runTaskItemDigest(now: Date): Promise<void> {
  const hour = jstHour(now);
  const runId = digestRunId(now);
  const configsSnap = await db.collectionGroup('discord').where('guildId', '!=', null).get();
  let sent = 0;

  for (const configDoc of configsSnap.docs) {
    const teamId = configDoc.ref.parent.parent?.id;
    if (!teamId) continue;
    const config = await loadDiscordConfig(teamId);
    if (!config?.guildId || config.digestEnabled === false) continue;
    if (digestHourOf(config.digestTime) !== hour) continue;
    const channelId = config.digestChannelId ?? config.channelId;
    if (!channelId) continue;

    try {
      // 同じ予定時刻の 2 回目の起動では送らない（IN-027-3）
      if (!(await claimOnce(`teams/${teamId}/discordDigestRuns/${runId}`))) continue;
      if (await sendTeamDigest(teamId, config, channelId, now)) sent += 1;
    } catch (err) {
      logger.warn('タスクのダイジェストの送信に失敗しました', { teamId, err });
    }
  }

  logger.info('taskItemDigest 完了', { hour, sent });
}

/** 朝ダイジェストと締切前リマインド（IN-027 / IN-028）。毎時 0 分に起動する */
export const taskItemDigest = onSchedule(
  {
    schedule: '0 * * * *',
    timeZone: 'Asia/Tokyo',
    region: 'asia-northeast1',
    secrets: [discordBotToken],
  },
  async (event) => {
    await runTaskItemDigest(new Date(event.scheduleTime));
  }
);
