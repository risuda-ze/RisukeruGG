import type { NextRequest } from 'next/server';
import { verifyKey } from 'discord-interactions';
import { waitUntil } from '@vercel/functions';
import { z } from 'zod';
import { handleAiConversation } from './handlers/handleRisukerugg';
import { handleButtonClick } from './handlers/handleButtonClick';
import { buildPresetChoices } from './handlers/handlePresetAutocomplete';
import { deliveryModal, handleDelivery } from './handlers/handleVideoDelivery';
import { handleTaskItemButton } from './handlers/handleTaskItemButton';

/** Discord Interaction タイプ定数 */
const InteractionType = {
  PING: 1,
  APPLICATION_COMMAND: 2,
  MESSAGE_COMPONENT: 3,
  APPLICATION_COMMAND_AUTOCOMPLETE: 4,
  MODAL_SUBMIT: 5,
} as const;

/** Zod スキーマ: Discord Interaction ペイロードのランタイムバリデーション */
const InteractionSchema = z.object({
  type: z.number(),
  channel_id: z.string().optional(),
  message: z.object({ id: z.string() }).optional(),
  guild_id: z.string().optional(), // サーバー内コマンドの場合に含まれる（DM では undefined）
  id: z.string().optional(),
  token: z.string().optional(),
  application_id: z.string().optional(),
  data: z
    .object({
      name: z.string().optional(),
      custom_id: z.string().optional(),
      components: z
        .array(
          z.object({
            components: z.array(z.object({ custom_id: z.string(), value: z.string() })),
          })
        )
        .optional(),
      options: z
        .array(
          z.object({
            name: z.string(),
            value: z.unknown(),
            /** オートコンプリート中の（入力フォーカスがある）オプション */
            focused: z.boolean().optional(),
          })
        )
        .optional(),
    })
    .optional(),
  member: z
    .object({
      user: z.object({ id: z.string(), username: z.string().optional() }).optional(),
    })
    .optional(),
  user: z.object({ id: z.string(), username: z.string().optional() }).optional(),
});

/**
 * Discord Interactions Endpoint (POST)。
 * 全ての Discord インタラクション（スラッシュコマンド・ボタン）を受け取る。
 *
 * 署名検証: DISCORD_PUBLIC_KEY で Ed25519 署名を検証。不正リクエストは HTTP 401。
 * Deferred Response: 3秒制限を回避するため AI 処理は waitUntil() でバックグラウンド実行。
 * チーム特定: guild_id で teams/{teamId}/discord/config を検索する（discordUserId は使用しない）。
 */
export async function POST(req: NextRequest): Promise<Response> {
  const publicKey = process.env.DISCORD_PUBLIC_KEY;
  const appId = process.env.DISCORD_APPLICATION_ID;

  if (!publicKey || !appId) {
    return Response.json({ error: 'Discord 環境変数が設定されていません' }, { status: 503 });
  }

  // 署名検証: request.text() で生の body を取得（request.json() だと署名が壊れる）
  const signature = req.headers.get('x-signature-ed25519') ?? '';
  const timestamp = req.headers.get('x-signature-timestamp') ?? '';
  const rawBody = await req.text();

  // discord-interactions v4 の verifyKey は非同期。await しないと Promise が常に truthy で署名検証がバイパスされ、無効署名にも 200 を返す
  // → Discord がエンドポイントを不正と判断して無効化し、「アプリケーションが応答しませんでした」になる
  let isValid = false;
  try {
    isValid = await verifyKey(rawBody, signature, timestamp, publicKey);
  } catch {
    // 署名やタイムスタンプの形式が壊れている場合も検証失敗として扱う
    isValid = false;
  }
  if (!isValid) {
    return new Response('Invalid signature', { status: 401 });
  }

  // ペイロードのパース & バリデーション
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = InteractionSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: 'Invalid interaction payload' }, { status: 400 });
  }

  const interaction = parsed.data;

  // ─── PING (Discord の疎通確認) ────────────────────────────
  if (interaction.type === InteractionType.PING) {
    return Response.json({ type: 1 });
  }

  const token = interaction.token ?? '';

  const custom = interaction.data?.custom_id ?? '';
  if (
    (interaction.type === InteractionType.MESSAGE_COMPONENT ||
      interaction.type === InteractionType.MODAL_SUBMIT) &&
    custom.startsWith('vr:')
  ) {
    const match = /^vr:(video|thumb|submit):([a-zA-Z0-9_-]+):([a-zA-Z0-9_-]+)$/.exec(custom);
    const guild = interaction.guild_id;
    const channel = interaction.channel_id;
    const user = interaction.member?.user?.id;
    if (
      !match ||
      !guild ||
      !channel ||
      !user ||
      !token ||
      !interaction.id ||
      (interaction.type === InteractionType.MODAL_SUBMIT) !== (match[1] === 'submit')
    ) {
      return Response.json({ type: 4, data: { flags: 64, content: 'この納品操作は使えません。' } });
    }
    if (match[1] === 'video') return Response.json(deliveryModal(custom));
    const fields = interaction.data?.components?.flatMap((row) => row.components) ?? [];
    waitUntil(
      handleDelivery({
        kind: match[1] === 'thumb' ? 'thumb' : 'submit',
        teamId: match[2],
        requestId: match[3],
        guild,
        channel,
        user,
        app: appId,
        token,
        interaction: interaction.id,
        buttonId: interaction.message?.id,
        url: fields.find((field) => field.custom_id === 'url')?.value.trim() ?? '',
        note: fields.find((field) => field.custom_id === 'note')?.value.trim() ?? '',
      })
    );
    return Response.json({ type: 5 });
  }

  // ─── オートコンプリート（/risukerugg preset の候補。IN-030） ─────────
  if (interaction.type === InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE) {
    const focused = interaction.data?.options?.find((o) => o.focused);
    const guildId = interaction.guild_id;
    if (!guildId || focused?.name !== 'preset') {
      return Response.json({ type: 8, data: { choices: [] } });
    }
    const query = typeof focused.value === 'string' ? focused.value : '';
    try {
      const choices = await buildPresetChoices(guildId, query);
      return Response.json({ type: 8, data: { choices } }); // APPLICATION_COMMAND_AUTOCOMPLETE_RESULT
    } catch (err) {
      console.error('[discord] preset autocomplete failed:', err);
      return Response.json({ type: 8, data: { choices: [] } });
    }
  }

  // ─── スラッシュコマンド ──────────────────────────────────
  if (interaction.type === InteractionType.APPLICATION_COMMAND) {
    const commandName = interaction.data?.name;

    if (commandName === 'risukerugg') {
      // DM からのコマンドは guild_id が存在しない → サーバー内で実行するよう案内
      const guildId = interaction.guild_id;
      if (!guildId) {
        return Response.json({
          type: 4,
          data: {
            content:
              '❌ このコマンドはDiscordサーバー内でのみ使用できます。\nチームのDiscordサーバーで実行してください。',
          },
        });
      }

      const messageOption = interaction.data?.options?.find((o) => o.name === 'message');
      const presetOption = interaction.data?.options?.find((o) => o.name === 'preset');
      const userMessage = typeof messageOption?.value === 'string' ? messageOption.value : '';
      const presetId = typeof presetOption?.value === 'string' ? presetOption.value : undefined;
      const discordUserId = interaction.member?.user?.id ?? interaction.user?.id ?? '';

      if (!userMessage.trim() && !presetId) {
        return Response.json({
          type: 4,
          data: {
            content:
              'message か preset のどちらかを指定してね。例: `/risukerugg message:来週の予定を教えて`',
          },
        });
      }

      waitUntil(handleAiConversation(guildId, userMessage, discordUserId, appId, token, presetId));

      return Response.json({
        type: 5, // DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE
        data: {}, // flags なし = 通常投稿
      });
    }

    return Response.json({
      type: 4,
      data: { content: '未知のコマンドです。' },
    });
  }

  // ─── ボタンクリック ──────────────────────────────────────
  if (interaction.type === InteractionType.MESSAGE_COMPONENT) {
    const customId = interaction.data?.custom_id ?? '';

    // タスクの完了ボタン: "item_done:{teamId}:{itemId}"（IN-025）
    if (customId.startsWith('item_done:')) {
      const [, teamId, itemId] = customId.split(':');
      const guildId = interaction.guild_id;
      const presser = interaction.member?.user ?? interaction.user;
      if (guildId && teamId && itemId && presser) {
        waitUntil(
          handleTaskItemButton({
            teamId,
            itemId,
            guildId,
            discordUserId: presser.id,
            discordUsername: presser.username,
            appId,
            token,
          })
        );
        return Response.json({ type: 6 }); // DEFERRED_UPDATE_MESSAGE（無言の受け取り応答）
      }
      return Response.json({
        type: 4,
        data: { content: '❌ このボタンはサーバー内でのみ使えます。' },
      });
    }
    // 投稿済みの旧工程ボタン: 工程は変えず、連携の終了を案内する
    if (customId.startsWith('step_done:') || customId.startsWith('step_start:')) {
      return Response.json({
        type: 4,
        data: { content: 'ブリーフの Discord 連携は終了しました。Web で操作してください' },
      });
    }
    // custom_id は "{action}:{guildId}" 形式
    const colonIdx = customId.indexOf(':');
    const action = customId.slice(0, colonIdx);
    const targetGuildId = customId.slice(colonIdx + 1);
    const guildId = interaction.guild_id ?? targetGuildId;

    if (
      (action === 'confirm' || action === 'revise' || action === 'cancel') &&
      targetGuildId === guildId
    ) {
      // ボタンクリックも Deferred Response で応答し、処理をバックグラウンドで実行
      const buttonDiscordUserId = interaction.member?.user?.id ?? interaction.user?.id ?? '';
      waitUntil(
        handleButtonClick({
          action,
          guildId,
          discordUserId: buttonDiscordUserId,
          discordUsername: interaction.member?.user?.username ?? interaction.user?.username,
          appId,
          token,
        })
      );

      return Response.json({
        type: 6, // DEFERRED_UPDATE_MESSAGE（ボタンの loading state を表示）
      });
    }
  }

  return Response.json({ type: 1 });
}
