import { logger } from 'firebase-functions/v2';
import { db } from '../lib/admin';
import { claimOnce } from '../discord/claimOnce';
import { createPublicThread, editMessage, sendMessage } from '../discord/rest';
import { formatMemberMention } from '../discord/mentionFormat';
import { resolveMemberMention, type MentionableMember } from '../discord/resolveMention';
import {
  appBaseUrl,
  loadDiscordConfig,
  loadMembers,
  threadChannelOf,
} from '../discord/teamContext';
import {
  buildChildNotice,
  buildTaskItemSummary,
  doneStatusIdOf,
  taskItemUrl,
  type SummaryItem,
  type SummaryStatus,
} from './summary';

/**
 * タスクと Discord スレッドの同期（I/O。IN-024 / IN-025）。
 *
 * - 進め方から生成した最上位タスク 1 件につき公開スレッドを 1 本作り、先頭に要約メッセージを置く
 * - 最上位の直下の子 1 件ごとに、完了ボタン付きの通知を投稿する
 * - 操作のたびに（変更の記録の seq が 0 のものをきっかけに）要約を書き換える
 * - 要約の投稿に失敗したスレッドには、次の同期で要約を投稿し直す
 * - 同じ変更の記録が 2 回届いても、新しい投稿を重ねない（処理済みの記録。IN-024-6）
 */

/** 変更の記録（teams/{teamId}/taskItemEvents/{eventId}）のうち、同期に使う項目 */
interface SyncEvent {
  itemId: string;
  rootId: string;
  type: string;
  before?: unknown;
  seq?: number;
}

interface DiscordLink {
  threadId: string;
  /** 要約の投稿に失敗している間は null。次の同期で投稿し直す */
  summaryMessageId: string | null;
  channelId: string;
}

function toDate(v: unknown): Date | null {
  const t = v as { toDate?: () => Date } | null | undefined;
  return t && typeof t.toDate === 'function' ? t.toDate() : null;
}

export function toSummaryItem(id: string, data: FirebaseFirestore.DocumentData): SummaryItem {
  return {
    id,
    title: (data.title as string | undefined) ?? '',
    columnId: data.columnId as string,
    assigneeId: (data.assigneeId as string | null | undefined) ?? null,
    startAt: toDate(data.startAt),
    dueAt: toDate(data.dueAt),
    allDay: data.allDay === true,
    parentId: (data.parentId as string | null | undefined) ?? null,
    order: (data.order as number | undefined) ?? 0,
  };
}

function itemsOf(teamId: string) {
  return db.collection(`teams/${teamId}/taskItems`);
}

export async function loadStatuses(teamId: string): Promise<SummaryStatus[]> {
  const snap = await db.collection(`teams/${teamId}/taskStatuses`).get();
  return snap.docs.map((d) => ({
    id: d.id,
    name: (d.get('name') as string | undefined) ?? '',
    order: (d.get('order') as number | undefined) ?? 0,
    done: d.get('role') === 'done',
  }));
}

/**
 * 担当者の表記を決める。Discord ユーザー名が登録済みでサーバー内で解決できた所属者はメンション、
 * 解決できない所属者は表示名、担当者なしは「担当未定」、所属者でなくなっていれば「元メンバー」。
 */
export async function assigneeLabels(
  teamId: string,
  guildId: string | undefined,
  members: Map<string, MentionableMember>,
  items: readonly SummaryItem[]
): Promise<(uid: string | null) => string> {
  const labels = new Map<string, string>();
  for (const uid of new Set(items.map((i) => i.assigneeId))) {
    const member = uid ? members.get(uid) : undefined;
    if (!uid || !member) continue;
    labels.set(
      uid,
      guildId ? await resolveMemberMention(teamId, guildId, member) : formatMemberMention(member)
    );
  }
  return (uid) => (uid ? (labels.get(uid) ?? '元メンバー') : '担当未定');
}

/**
 * 最上位 1 件について、スレッドの作成・要約の更新・追加された子の通知を行う。
 * Discord へ新しく投稿する前に claim を呼び、false なら投稿せずに終える
 */
async function syncRoot(
  teamId: string,
  rootId: string,
  event: SyncEvent | null,
  claim: () => Promise<boolean>
): Promise<void> {
  const rootRef = itemsOf(teamId).doc(rootId);
  const rootSnap = await rootRef.get();
  const rootData = rootSnap.data();
  // 最上位が削除済みなら何もしない（スレッドは Discord に残す）
  if (!rootData) return;

  const created = event?.type === 'item.created' ? event.itemId : null;
  let link = (rootData.discord as DiscordLink | null | undefined) ?? null;
  // スレッドを作るのは、進め方から生成した最上位の作成のときだけ
  const createsThread = !link && created === rootId && Boolean(rootData.playbookId);
  if (!link && !createsThread) return;

  const config = await loadDiscordConfig(teamId);
  const threadChannelId = createsThread ? threadChannelOf(config) : null;
  if (createsThread && !threadChannelId) return;

  const [descendantsSnap, statuses, members] = await Promise.all([
    itemsOf(teamId).where('ancestorIds', 'array-contains', rootId).get(),
    loadStatuses(teamId),
    loadMembers(teamId),
  ]);
  const root = toSummaryItem(rootId, rootData);
  const descendants = descendantsSnap.docs.map((d) => toSummaryItem(d.id, d.data()));
  const children = descendants
    .filter((d) => d.parentId === rootId)
    .sort((a, b) => a.order - b.order);
  const memberLabel = await assigneeLabels(teamId, config?.guildId, members, children);
  const baseUrl = appBaseUrl();
  const summary = {
    content: buildTaskItemSummary({
      root,
      descendants,
      statuses,
      memberLabel,
      url: taskItemUrl(baseUrl, rootId),
      now: new Date(),
    }),
    // 要約ではメンションの通知を飛ばさない
    allowed_mentions: { parse: [] },
  };
  const withDoneButton = doneStatusIdOf(statuses) !== null;
  const postNotice = async (threadId: string, item: SummaryItem) => {
    await sendMessage(threadId, {
      ...buildChildNotice({
        teamId,
        item,
        assigneeLabel: memberLabel(item.assigneeId),
        url: taskItemUrl(baseUrl, item.id),
        withDoneButton,
      }),
      allowed_mentions: { parse: ['users'] },
    });
  };

  if (threadChannelId) {
    if (!(await claim())) return;
    const threadId = await createPublicThread(threadChannelId, root.title);
    if (!threadId) return;
    const summaryMessageId = await sendMessage(threadId, summary);
    if (!summaryMessageId) {
      logger.warn('要約の投稿に失敗しました。次の同期で投稿し直します', {
        teamId,
        rootId,
        threadId,
      });
    }
    link = { threadId, summaryMessageId, channelId: threadChannelId };
    // discord の記録は最終更新に数えない（updatedAt / updatedBy を進めない）
    await rootRef.update({ discord: link });
    logger.info('タスクのスレッドを作成しました', { teamId, rootId, threadId });
    for (const child of children) await postNotice(threadId, child);
    return;
  }
  if (!link) return;

  if (link.summaryMessageId) {
    await editMessage(link.threadId, link.summaryMessageId, summary);
  } else {
    // 要約の投稿に失敗したままの親は、投稿し直す
    if (!(await claim())) return;
    const { threadId } = link;
    const summaryMessageId = await sendMessage(threadId, summary);
    if (summaryMessageId) {
      // 投稿の間に付け替え・別の同期が discord を変えていることがあるので、読み直して決める（IN-024-5）
      const linked = await db.runTransaction(async (tx) => {
        const current = (await tx.get(rootRef)).data()?.discord as DiscordLink | null | undefined;
        // タスクが無い・discord が外れた・別のスレッドに変わった: 書かずに、この最上位の同期を終える
        if (current?.threadId !== threadId) return false;
        // summaryMessageId だけを書く。すでにあれば上書きしない。最終更新には数えない
        if (!current.summaryMessageId)
          tx.update(rootRef, { 'discord.summaryMessageId': summaryMessageId });
        return true;
      });
      if (!linked) {
        logger.info('要約の投稿の間に discord が変わったので、記録せずに同期を終えます', {
          teamId,
          rootId,
          threadId,
        });
        return;
      }
    } else {
      logger.warn('要約の投稿に失敗しました。次の同期で投稿し直します', {
        teamId,
        rootId,
        threadId: link.threadId,
      });
    }
  }
  // 通知を投稿するのは直下の子だけ。孫以下には投稿しない
  const added = created ? children.find((c) => c.id === created) : undefined;
  if (added && (await claim())) await postNotice(link.threadId, added);
}

/**
 * 最上位だったタスクを別の親の下へ付け替えたら、そのタスクの discord を外す（IN-024-7）。
 * スレッド・投稿済みのメッセージは Discord に残し、元の要約も書き換えない。
 * Discord へ投稿しないので処理済みの記録は作らない。2 回目は discord が null なので書かない。
 * 読み書きの失敗はログに残すだけで、例外を投げない（新しい最上位の同期を止めない）
 */
async function clearReparentedLink(teamId: string, itemId: string): Promise<void> {
  try {
    const ref = itemsOf(teamId).doc(itemId);
    const data = (await ref.get()).data();
    // 削除済み、または discord を持たなければ書かない
    if (!data?.discord) return;
    // discord の記録は最終更新に数えない（updatedAt / updatedBy を進めない）
    await ref.update({ discord: null });
    logger.info('付け替えたタスクと Discord スレッドの結び付きを外しました', { teamId, itemId });
  } catch (err) {
    logger.warn('付け替えたタスクの Discord スレッドの結び付きを外せませんでした', {
      teamId,
      itemId,
      err,
    });
  }
}

/**
 * 変更の記録 1 件の作成を受け、その操作のスレッド・要約・子タスクの通知を同期する。
 * seq が 0 の記録だけで動く（1 操作で 1 回）。opId・seq の無い記録は、その 1 件だけの操作。
 * eventId は変更の記録のドキュメント ID。同じ記録の 2 回目を見分けるのに使う（IN-024-6）。
 * Discord への送信の失敗はログに残すだけで、例外を投げない（IN-029）。
 */
export async function syncTaskItemEvent(
  teamId: string,
  eventId: string,
  record: FirebaseFirestore.DocumentData
): Promise<void> {
  if ((record.seq ?? 0) !== 0) return;
  const event = record as SyncEvent;
  // 処理済みの記録は 1 回の同期で 1 度だけ作る（付け替え前の最上位の同期とも共有する）
  let claimed: Promise<boolean> | null = null;
  const claim = () => (claimed ??= claimOnce(`teams/${teamId}/discordSyncedEvents/${eventId}`));
  const beforeParentId =
    event.type === 'item.parent_changed'
      ? (event.before as { parentId?: unknown } | null)?.parentId
      : undefined;
  // 最上位だったタスクの付け替え。判定は記録で行い、タスクの今の親は見ない
  if (beforeParentId === null) await clearReparentedLink(teamId, event.itemId);
  try {
    await syncRoot(teamId, event.rootId, event, claim);
    // 付け替え前の親の最上位の要約からも、その子の行を外す
    if (typeof beforeParentId !== 'string') return;
    const parent = (await itemsOf(teamId).doc(beforeParentId).get()).data();
    if (!parent) return;
    const oldRootId = (parent.ancestorIds as string[] | undefined)?.[0] ?? beforeParentId;
    if (oldRootId !== event.rootId) await syncRoot(teamId, oldRootId, null, claim);
  } catch (err) {
    logger.warn('タスクの Discord 同期に失敗しました', {
      teamId,
      itemId: event.itemId,
      rootId: event.rootId,
      err,
    });
  }
}
