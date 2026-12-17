import type { ProposalData } from '@/lib/ai/parseProposal';

const DISCORD_API = 'https://discord.com/api/v10';

/** task_update の差分表示用: 対象タスクの現在値（handleRisukerugg で取得済みのタスク一覧を渡す） */
export interface TaskSummaryForDiff {
  id: string;
  title: string;
  columnName?: string | null;
  assigneeName?: string | null;
  dueDate?: string | null;
  description?: string | null;
  categoryName?: string | null;
}

/** task_update の changes フィールドの表示ラベル */
const CHANGE_FIELD_LABELS: Record<string, string> = {
  title: 'タイトル',
  dueDate: '期限',
  assigneeName: '担当',
  columnName: 'ステータス',
  categoryName: 'カテゴリ',
};

/** Embed フィールド上限（1024字）に収めるための切り詰め */
function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * Discord Follow-up メッセージを送信する（テキストのみ）。
 * Deferred Response 後のバックグラウンド処理から呼び出す。
 * flags なし = 通常投稿（チャンネルの全員に見える）。
 */
export async function sendFollowUp(
  appId: string,
  token: string,
  content: string
): Promise<void> {
  const res = await fetch(`${DISCORD_API}/webhooks/${appId}/${token}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // flags を省略することで通常投稿（全員に見える）になる
    body: JSON.stringify({ content }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    console.error(`Discord Follow-up 送信失敗 (${res.status}):`, body);
  }
}

/**
 * %%PROPOSAL%% 検出時の確認メッセージを送信する（通常投稿）。
 * Embed でプロポーザル内容を表示し、3つのボタン（登録/修正/キャンセル）を添付する。
 * ボタンの custom_id は "{action}:{guildId}" 形式。
 * 登録・修正できるのは提案を出した本人（タスクの登録・更新はメンバーのみ）。
 */
export async function sendProposalMessage(
  appId: string,
  token: string,
  proposals: ProposalData[],
  guildId: string,
  tasksForDiff: TaskSummaryForDiff[] = []
): Promise<void> {
  // プロポーザル内容を Embed フィールドに変換
  const fields = proposals.map((p, i) => {
    if (p.type === 'task_update') {
      // 既存タスクの更新: 変更前 → 変更後の差分を表示
      const current = tasksForDiff.find((t) => t.id === p.taskId);
      const lines: string[] = [];
      const c = p.changes;
      for (const [field, label] of Object.entries(CHANGE_FIELD_LABELS)) {
        const newValue = c[field as keyof typeof c];
        if (newValue === undefined) continue;
        const oldValue = current?.[field as keyof TaskSummaryForDiff] ?? 'なし';
        // null は「値を外す」操作
        lines.push(`${label}: ${oldValue} → **${newValue ?? 'なし'}**`);
      }
      if (c.description !== undefined) {
        lines.push(
          c.description === null
            ? '詳細: （削除する）'
            : `詳細（変更後）:\n${truncate(c.description, 600)}`
        );
      }
      return {
        name: proposals.length > 1 ? `✏️ タスク更新 (${i + 1})` : '✏️ タスク更新',
        value: truncate(`**${current?.title ?? `ID: ${p.taskId}`}**\n${lines.join('\n')}`, 1024),
        inline: false,
      };
    }
    if (p.type === 'schedule') {
      const start = new Date(p.startAt);
      const end = new Date(p.endAt);
      const dateStr = `${start.toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric', weekday: 'short' })} ${start.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}〜${end.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}`;
      return {
        name: proposals.length > 1 ? `📅 スケジュール (${i + 1})` : '📅 スケジュール',
        value: `**${p.title}**\n${dateStr}${p.description ? `\n${p.description}` : ''}`,
        inline: false,
      };
    } else if (p.type === 'task') {
      return {
        name: proposals.length > 1 ? `✅ タスク (${i + 1})` : '✅ タスク',
        value: `**${p.title}**${p.dueDate ? `\n期限: ${p.dueDate}` : ''}${p.assigneeName ? `\n担当: ${p.assigneeName}` : ''}`,
        inline: false,
      };
    } else {
      // collab
      const dates = p.proposedDates
        .map((d) =>
          new Date(d).toLocaleDateString('ja-JP', {
            month: 'numeric',
            day: 'numeric',
            weekday: 'short',
            hour: '2-digit',
            minute: '2-digit',
          })
        )
        .join(', ');
      return {
        name: proposals.length > 1 ? `🤝 コラボ調整 (${i + 1})` : '🤝 コラボ調整',
        value: `**${p.title}**\n相手: ${p.partnerName}\n候補日: ${dates}`,
        inline: false,
      };
    }
  });

  const res = await fetch(`${DISCORD_API}/webhooks/${appId}/${token}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // flags を省略 = 通常投稿（全員に見える）
    body: JSON.stringify({
      embeds: [
        {
          title: 'こんな感じでどう？',
          color: 0x5865f2,
          fields,
          footer: { text: '登録できるのは、提案を出した本人です（タスクはメンバーのみ）' },
        },
      ],
      components: [
        {
          type: 1, // ACTION_ROW
          components: [
            {
              type: 2, // BUTTON
              style: 3, // SUCCESS（緑）
              label: '✅ 登録する',
              custom_id: `confirm:${guildId}`,
            },
            {
              type: 2,
              style: 2, // SECONDARY（グレー）
              label: '✏️ 修正する',
              custom_id: `revise:${guildId}`,
            },
            {
              type: 2,
              style: 4, // DANGER（赤）
              label: '❌ キャンセル',
              custom_id: `cancel:${guildId}`,
            },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    console.error(`Discord Proposal メッセージ送信失敗 (${res.status}):`, body);
  }
}
