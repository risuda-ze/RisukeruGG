import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import { Timestamp } from 'firebase-admin/firestore';
import { db } from '../lib/admin';
import { sendMessage, type DiscordEmbed } from '../discord/rest';
import { discordBotToken } from '../discord/botToken';
import { claimOnce } from '../discord/claimOnce';
import { reminderRecordId, type ReminderFlag } from '../discord/dates';

/**
 * スケジュール開始前の Discord リマインダー（1時間前・15分前）。
 *
 * アプリ内通知は廃止済みのため、この cron は Discord 送信のみを担う。
 * 実行時刻の揺らぎで取りこぼしが起きないよう、実際の実行時刻ではなく
 * cron が予定していた発火時刻（event.scheduleTime）を分単位に切り捨てた値を基準に、
 * [基準+オフセット, 基準+オフセット+1分) の決定的ウィンドウで対象スケジュールを判定する。
 * 同じ起動が 2 回届くことがあるので、送る前に処理済みの記録を作る（IN-003-3）。
 */
export const scheduleReminders = onSchedule(
  { schedule: '* * * * *', region: 'asia-northeast1', secrets: [discordBotToken] },
  async (event) => {
    // 手動実行などで発火時刻のヘッダーが無いときは、firebase-functions が現在時刻を scheduleTime に入れる
    const base = new Date(event.scheduleTime);
    base.setSeconds(0, 0);

    const windows: Array<{ offsetMs: number; label: string; flag: ReminderFlag }> = [
      { offsetMs: 60 * 60 * 1000, label: '1時間後', flag: 'notifyBefore1h' },
      { offsetMs: 15 * 60 * 1000, label: '15分後', flag: 'notifyBefore15min' },
    ];

    const teamsSnap = await db.collection('teams').get();
    let sentCount = 0;

    for (const teamDoc of teamsSnap.docs) {
      const teamId = teamDoc.id;

      // Discord 未連携チームはスケジュール照会自体をスキップする
      const configSnap = await db.doc(`teams/${teamId}/discord/config`).get();
      const config = configSnap.data();
      if (!configSnap.exists || !config?.channelId) continue;

      for (const { offsetMs, label, flag } of windows) {
        // 未設定はデフォルト有効（opt-out）。明示的に false のときだけスキップ。
        if (config[flag] === false) continue;

        const windowStart = new Date(base.getTime() + offsetMs);
        const windowEnd = new Date(windowStart.getTime() + 60 * 1000);

        const schedulesSnap = await db
          .collection(`teams/${teamId}/schedules`)
          .where('startAt', '>=', Timestamp.fromDate(windowStart))
          .where('startAt', '<', Timestamp.fromDate(windowEnd))
          .get();

        for (const scheduleDoc of schedulesSnap.docs) {
          const schedule = scheduleDoc.data();
          // 終日予定は開始時刻の概念が薄いため時刻前リマインダーの対象外
          if (schedule.allDay === true) continue;

          const scheduleId = scheduleDoc.id;
          // 1 件の失敗で、残りのスケジュールとチームの送信を止めない
          try {
            const recordId = reminderRecordId(scheduleId, windowStart, flag);
            if (!(await claimOnce(`teams/${teamId}/discordReminderEvents/${recordId}`))) continue;

            const startTime = (schedule.startAt as Timestamp).toDate();
            const timeStr = startTime.toLocaleTimeString('ja-JP', {
              hour: '2-digit',
              minute: '2-digit',
              timeZone: 'Asia/Tokyo',
            });

            const embed: DiscordEmbed = {
              title: `⏰ ${label}にスケジュールが始まります`,
              color: 0xef9f27,
              fields: [
                { name: 'タイトル', value: (schedule.title as string) || '(無題)', inline: true },
                { name: '開始時刻', value: timeStr, inline: true },
              ],
            };

            await sendMessage(config.channelId as string, { embeds: [embed] });
            sentCount++;
          } catch (err) {
            logger.warn('開始前リマインダーの送信に失敗しました', {
              teamId,
              scheduleId,
              // logger は Error を独自プロパティだけの JSON にして原因を落とすので、文字列で渡す
              err: err instanceof Error ? err.stack : String(err),
            });
          }
        }
      }
    }

    logger.info(`Discord スケジュールリマインダー送信: ${sentCount}件`);
  }
);
