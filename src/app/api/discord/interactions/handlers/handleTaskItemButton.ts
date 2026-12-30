import { getAdminFirestore } from '@/lib/firebase/admin';
import { AdminTaskItemsPort } from '@/lib/repositories/taskItemsAdmin';
import { resolveDiscordActor } from '@/lib/discord/resolveActor';
import { changeTaskItemStatus, TaskItemOperationError } from '@/lib/taskItems/operations';
import { sendFollowUp } from '../discordFollowUp';

const DISCORD_API = 'https://discord.com/api/v10';

interface TaskItemButtonParams {
  teamId: string;
  itemId: string;
  guildId: string;
  /** ボタンを押した Discord ユーザー */
  discordUserId: string;
  discordUsername: string | undefined;
  appId: string;
  token: string;
}

/**
 * タスクの完了ボタン（`item_done:{teamId}:{itemId}`）を処理する（IN-025）。
 *
 * - サーバー（guildId）が対象チームに連携されていることを確認する（他サーバーからの偽装防止）
 * - すでに完了のタスクには何もしない（メッセージを書き換えず、返信もしない）
 * - 押した人を所属者と照合し、操作層を画面と同じ権限判定で実行する（TE-025）
 * - 成功時は元メッセージを書き換える。要約の更新と変更の通知は Firestore トリガー側に任せる
 */
export async function handleTaskItemButton({
  teamId,
  itemId,
  guildId,
  discordUserId,
  discordUsername,
  appId,
  token,
}: TaskItemButtonParams): Promise<void> {
  const db = getAdminFirestore();
  const reply = (message: string) => sendFollowUp(appId, token, `❌ ${message}`);

  let title: string;
  try {
    const configSnap = await db.doc(`teams/${teamId}/discord/config`).get();
    if (!configSnap.exists || configSnap.data()?.guildId !== guildId) {
      await reply('このサーバーはチームに連携されていません。');
      return;
    }

    const port = new AdminTaskItemsPort(db);
    const item = await port.getItem(teamId, itemId);
    if (!item) {
      await reply('タスクが見つかりません。');
      return;
    }

    const statusesSnap = await db.collection(`teams/${teamId}/taskStatuses`).get();
    const doneStatuses = statusesSnap.docs
      .filter((d) => d.get('role') === 'done')
      .sort((a, b) => (a.get('order') as number) - (b.get('order') as number));
    // Web などで完了にした後のボタンには反応しない
    if (doneStatuses.some((d) => d.id === item.columnId)) return;

    const actor = await resolveDiscordActor(db, teamId, discordUserId, discordUsername);
    if (!actor.ok) {
      await reply(
        actor.reason === 'ambiguous'
          ? '同じ Discord ユーザー名が複数の所属者に登録されているため、操作できません。'
          : 'Discord ユーザー名が登録されていないため、操作できません。RisukeruGG の個人設定で登録してください。'
      );
      return;
    }

    // 完了の状態が複数あるときは order が最小のもの
    const doneStatus = doneStatuses[0] as (typeof doneStatuses)[number] | undefined;
    if (!doneStatus) {
      await reply('完了の状態が設定されていません。');
      return;
    }

    const result = await changeTaskItemStatus(
      port,
      { teamId, actorId: actor.uid, role: actor.role, source: 'discord' },
      itemId,
      doneStatus.id
    );
    // 同時に押されて、すでに完了になっていたときは何もしない
    if (!result.committed) return;
    title = item.title;
  } catch (err) {
    if (!(err instanceof TaskItemOperationError)) {
      console.error('完了ボタンの処理に失敗しました:', err);
      await reply('操作に失敗しました。時間をおいて再度お試しください。');
    } else if (err.code === 'permission-denied') {
      await reply('完了にできるのは、メンバーと、このタスクを担当しているスタッフだけです。');
    } else if (err.code === 'not-found') {
      await reply('タスクが見つかりません。');
    } else {
      await reply(err.message);
    }
    return;
  }

  await editOriginalMessage(appId, token, {
    content: `✅ **【${title}】** 完了しました`,
    components: [],
  });
}

/** Deferred Update 後に元のメッセージを書き換える */
async function editOriginalMessage(
  appId: string,
  token: string,
  payload: Record<string, unknown>
): Promise<void> {
  const res = await fetch(`${DISCORD_API}/webhooks/${appId}/${token}/messages/@original`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    console.error(`Discord 元メッセージ編集失敗 (${res.status}):`, body);
  }
}
