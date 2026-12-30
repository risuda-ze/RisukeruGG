import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions/v2';
import { DISCORD_ACTOR } from '../lib/audit';
import { claimOnce } from '../discord/claimOnce';
import { notifyDiscord } from '../discord/notifyDiscord';
import { discordBotToken } from '../discord/botToken';
import type { DiscordEmbed, DiscordEmbedField } from '../discord/sendWebhook';

function buildCollabCreatedEmbed(session: FirebaseFirestore.DocumentData): DiscordEmbed {
  const fields: DiscordEmbedField[] = [{ name: 'タイトル', value: session.title, inline: true }];
  // 共有リンク型のコラボは participants を持たないので、相手の名前を出す
  const count = session.participants?.length ?? 0;
  if (count > 0) {
    fields.push({ name: '参加者', value: `${count}名`, inline: true });
  } else if (typeof session.partnerName === 'string' && session.partnerName.trim()) {
    // Discord は空の値の項目を含む Embed を拒否するので、空白だけの名前は出さない
    fields.push({ name: 'コラボ相手', value: session.partnerName, inline: true });
  }
  fields.push({ name: '候補日程', value: `${session.proposedDates.length}件`, inline: true });
  return { title: '🤝 コラボ調整が作成されました', color: 0x5865f2, fields };
}

/**
 * コラボの作成 1 件の通知を 1 通送る（IN-003-7）。
 * 送信の失敗はログに残すだけで、例外を投げない（IN-005）。
 */
export async function notifyCollabCreation(
  teamId: string,
  sessionId: string,
  session: FirebaseFirestore.DocumentData
): Promise<void> {
  // Discord からの作成は Bot の返信と重なるため送らない
  if (session.createdBy === DISCORD_ACTOR) return;

  try {
    await notifyDiscord(teamId, 'notifyOnCollabCreate', async () => {
      // 送ると決まった作成だけを処理済みにする。同じ作成の 2 回目は送らない（IN-003-5）
      const claimed = await claimOnce(`teams/${teamId}/discordNotifiedEvents/${sessionId}`);
      return claimed ? buildCollabCreatedEmbed(session) : null;
    });
  } catch (err) {
    logger.warn('コラボ作成 Discord 通知に失敗しました', { teamId, sessionId, err });
  }
}

/** コラボの作成を、入口（画面・AI 相談）によらず通知チャンネルへ送る */
export const notifyCollabSessionCreated = onDocumentCreated(
  {
    document: 'teams/{teamId}/collabSessions/{sessionId}',
    region: 'asia-northeast1',
    secrets: [discordBotToken],
  },
  async (event) => {
    const session = event.data?.data();
    if (session) {
      await notifyCollabCreation(event.params.teamId, event.params.sessionId, session);
    }
  }
);
