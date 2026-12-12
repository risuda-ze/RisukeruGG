import { db } from '../lib/admin';
import { formatMemberMention } from './mentionFormat';
import type { MentionableMember } from './resolveMention';

/**
 * Discord への投稿に使う、チームの連携設定・所属者・アプリの URL の読み込み。
 * スレッド・要約・ダイジェストが共有する。
 */

/** Web アプリの URL（stripeConfig と同じく Functions 環境変数 NEXT_PUBLIC_APP_URL を参照） */
export function appBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? 'https://risukeru.gg').replace(/\/$/, '');
}

export interface DiscordConfig {
  guildId?: string;
  channelId?: string;
  briefChannelId?: string;
  briefThreadsEnabled?: boolean;
  digestChannelId?: string;
  digestEnabled?: boolean;
  digestTime?: string;
  /** 締切前リマインドを送る日（締切の何日前か。0・1・3）。未設定は [1] */
  taskReminderDays?: number[];
}

export async function loadDiscordConfig(teamId: string): Promise<DiscordConfig | null> {
  const snap = await db.doc(`teams/${teamId}/discord/config`).get();
  return snap.exists ? (snap.data() as DiscordConfig) : null;
}

/** スレッド機能が使える設定か（Bot 連携済み・トグル ON・親チャンネルあり） */
export function threadChannelOf(config: DiscordConfig | null): string | null {
  if (!config?.guildId) return null;
  if (config.briefThreadsEnabled === false) return null;
  return config.briefChannelId ?? config.channelId ?? null;
}

/** チームメンバーを読み、UID → メンション解決に使う情報を作る */
export async function loadMembers(teamId: string): Promise<Map<string, MentionableMember>> {
  const snap = await db.collection(`teams/${teamId}/members`).get();
  const map = new Map<string, MentionableMember>();
  for (const d of snap.docs) {
    const m = d.data();
    map.set(d.id, {
      userId: d.id,
      displayName: (m.displayName as string) ?? 'メンバー',
      discordUsername: (m.discordUsername as string | null | undefined) ?? null,
      discordUserId: (m.discordUserId as string | null | undefined) ?? null,
    });
  }
  return map;
}

/** 要約用ラベル: 解決済み ID があればメンション、なければ表示名（検索はしない） */
export function memberLabelFn(members: Map<string, MentionableMember>) {
  return (uid: string | null): string => {
    if (!uid) return '担当未定';
    const m = members.get(uid);
    return m ? formatMemberMention(m) : '元メンバー';
  };
}
