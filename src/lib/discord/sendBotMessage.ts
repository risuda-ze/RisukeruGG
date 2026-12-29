const DISCORD_API = 'https://discord.com/api/v10';

/**
 * Discord Bot API で指定サーバーのテキストチャンネル一覧を取得する。
 * GUILD_TEXT (type 0) のチャンネルのみ返す。
 */
export async function fetchGuildTextChannels(
  guildId: string
): Promise<Array<{ id: string; name: string }>> {
  const botToken = process.env.DISCORD_BOT_TOKEN;
  if (!botToken) {
    throw new Error('DISCORD_BOT_TOKEN が設定されていません');
  }

  const res = await fetch(`${DISCORD_API}/guilds/${guildId}/channels`, {
    headers: { Authorization: `Bot ${botToken}` },
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Discord チャンネル一覧取得失敗 (${res.status}): ${body}`);
  }

  const channels = (await res.json()) as Array<{ id: string; name: string; type: number }>;
  // GUILD_TEXT (type: 0) のみ返す
  return channels.filter((c) => c.type === 0).map((c) => ({ id: c.id, name: c.name }));
}
