import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { discordBotToken } from '../discord/botToken';
import { syncTaskItemEvent } from './discordSync';

/**
 * タスクの変更の記録の作成時: 進め方から生成した親タスクのスレッドを作り、
 * 要約を書き換え、追加された子タスクの通知を投稿する（IN-024 / IN-025）。
 */
export const onTaskItemEventSyncDiscord = onDocumentCreated(
  {
    document: 'teams/{teamId}/taskItemEvents/{eventId}',
    region: 'asia-northeast1',
    secrets: [discordBotToken],
  },
  async (event) => {
    const record = event.data?.data();
    if (record) await syncTaskItemEvent(event.params.teamId, event.params.eventId, record);
  }
);
