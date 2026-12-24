import { getAdminFirestore } from '@/lib/firebase/admin';
import { sendFollowUp } from '../discordFollowUp';
import { getSession, deleteSession, clearPendingProposals, upsertSession } from '../sessionManager';
import { registerSchedule } from '../register/registerSchedule';
import { registerTask } from '../register/registerTask';
import { registerTaskUpdate } from '../register/registerTaskUpdate';
import { registerCollab } from '../register/registerCollab';
import { ProposalDataSchema } from '@/lib/ai/parseProposal';
import { resolveDiscordActor } from '@/lib/discord/resolveActor';
import { AdminTaskItemsPort } from '@/lib/repositories/taskItemsAdmin';
import { TaskItemOperationError, type TaskItemContext } from '@/lib/taskItems/operations';
import { loadTaskLookups, type DiscordTaskLookups } from '../taskLookups';

interface ButtonClickParams {
  action: 'confirm' | 'revise' | 'cancel';
  guildId: string;
  discordUserId: string;
  /** ボタンを押した Discord ユーザーのユーザー名。所属者との照合（resolveDiscordActor）に使う */
  discordUsername?: string;
  appId: string;
  token: string;
}

/**
 * Discord ボタンクリック処理。
 * confirm / revise / cancel の 3 種類のアクションを処理する。
 * セッションキーは guildId（サーバー単位）。
 * confirm/revise はプロポーザルを発行した Discord ユーザー本人のみ操作可能。
 */
export async function handleButtonClick({
  action,
  guildId,
  discordUserId,
  discordUsername,
  appId,
  token,
}: ButtonClickParams): Promise<void> {
  const session = await getSession(guildId);

  if (!session) {
    await sendFollowUp(
      appId,
      token,
      'セッションが見つかりません。`/risukerugg message:リセット` で再開してください。'
    );
    return;
  }

  // ─── 操作権限チェック（confirm / revise は発行者本人のみ） ──────────────────
  if (action === 'confirm' || action === 'revise') {
    const initiator = session.initiatorDiscordUserId;
    if (initiator && discordUserId && initiator !== discordUserId) {
      await sendFollowUp(
        appId,
        token,
        '❌ この操作はプロポーザルを発行した本人のみが実行できます。'
      );
      return;
    }
  }

  if (action === 'cancel') {
    await deleteSession(guildId);
    await sendFollowUp(appId, token, 'キャンセルしたよ！また何かあれば声をかけてね。');
    return;
  }

  if (action === 'revise') {
    // 確認待ちプロポーザルのみ削除して会話履歴は保持
    // 次の /risukerugg で修正指示を送れる状態にする
    await clearPendingProposals(guildId);
    await sendFollowUp(
      appId,
      token,
      'どこを修正する？（例: 時間を変えたい、タイトルを変えたい）\n修正したい点を `/risukerugg message:〇〇` で教えてね！'
    );
    return;
  }

  // confirm: pendingProposals を取得して全件登録処理
  if (!session.pendingProposals || session.pendingProposals.length === 0) {
    await sendFollowUp(
      appId,
      token,
      '登録する内容が見つかりませんでした。もう一度 AI に依頼してみてください。'
    );
    return;
  }

  // Zod で全件再検証（セッション保存後に型が変化した場合やプロンプトインジェクション経由のデータを拒否）
  // 1件でも無効ならセッションごと破棄する（部分登録による意図しない状態を避ける）
  const proposals = [];
  for (const raw of session.pendingProposals) {
    const validationResult = ProposalDataSchema.safeParse(raw);
    if (!validationResult.success) {
      await sendFollowUp(
        appId,
        token,
        '登録データが無効です。もう一度 AI に依頼してみてください。'
      );
      await deleteSession(guildId);
      return;
    }
    proposals.push(validationResult.data);
  }

  const db = getAdminFirestore();
  const teamId = session.teamId;

  // タスクの登録・更新を含むときは、押した人を所属者と照合する（TE-025）。拒否したら同じ確定のスケジュール・コラボも登録せず、セッションは残す。
  // 状態・カテゴリもこのときだけ読む（スケジュール・コラボだけの確定はタスクのデータに依らない）
  const taskSetupMissing =
    'タスクの提案があるのに、操作者の照合と状態・カテゴリの読み込みが済んでいません';
  let taskCtx: TaskItemContext | null = null;
  let lookups: DiscordTaskLookups | null = null;
  if (proposals.some((p) => p.type === 'task' || p.type === 'task_update')) {
    const actor = await resolveDiscordActor(db, teamId, discordUserId, discordUsername);
    if (!actor.ok) {
      await sendFollowUp(
        appId,
        token,
        actor.reason === 'ambiguous'
          ? '❌ 同じ Discord ユーザー名が複数の所属者に登録されているため、操作できません。'
          : '❌ Discord ユーザー名が登録されていないため、タスクを登録・更新できません。RisukeruGG の個人設定で登録してください。'
      );
      return;
    }
    if (actor.role !== 'member') {
      await sendFollowUp(appId, token, '❌ タスクの登録・更新はメンバーのみ行えます。');
      return;
    }
    taskCtx = { teamId, actorId: actor.uid, role: 'member', source: 'discord' };
    lookups = await loadTaskLookups(db, teamId);
  }
  // スケジュールの参加者の名前→ID 解決用
  const members = lookups
    ? lookups.members
    : (await db.collection(`teams/${teamId}/members`).get()).docs.map((d) => ({
        userId: d.id,
        displayName: d.data().displayName as string,
      }));
  const port = new AdminTaskItemsPort(db);

  // 全件を順に登録し、完了メッセージを積み上げる。途中で失敗したらそこで止める（IN-020-3）
  const completionLines: string[] = [];
  for (const [index, proposal] of proposals.entries()) {
    try {
      if (proposal.type === 'schedule') {
        const id = await registerSchedule(teamId, proposal, members);
        completionLines.push(`✅ スケジュール「${proposal.title}」を登録したよ！（ID: ${id}）`);
      } else if (proposal.type === 'task') {
        if (!taskCtx || !lookups) throw new Error(taskSetupMissing);
        const id = await registerTask(port, taskCtx, proposal, lookups);
        completionLines.push(`✅ タスク「${proposal.title}」を登録したよ！（ID: ${id}）`);
      } else if (proposal.type === 'task_update') {
        if (!taskCtx || !lookups) throw new Error(taskSetupMissing);
        const title = await registerTaskUpdate(port, taskCtx, proposal, lookups);
        completionLines.push(`✏️ タスク「${title}」を更新したよ！`);
      } else {
        const id = await registerCollab(session.teamId, proposal);
        completionLines.push(`✅ コラボ調整「${proposal.title}」を登録したよ！（ID: ${id}）`);
      }
    } catch (err) {
      const reason =
        err instanceof TaskItemOperationError ? err.message : '登録中にエラーが発生しました';
      if (!(err instanceof TaskItemOperationError)) console.error('Discord Bot 登録エラー:', err);
      // 登録できた提案は取り消さず、セッションから除く。失敗した提案とそれより後だけを残す
      const remaining = session.pendingProposals.slice(index);
      let guide = `残りの提案 ${remaining.length} 件は「登録する」でもう一度登録できるよ。直すなら「修正する」、やめるなら「キャンセル」を押してね。`;
      // 先頭で失敗したときは残す提案が保存済みと同じなので、更新しない
      if (index > 0) {
        try {
          await upsertSession(guildId, { pendingProposals: remaining });
        } catch (sessionErr) {
          // セッションに登録できた提案も残っているので、再登録でなくキャンセルを案内する
          console.error('Discord Bot セッション更新エラー:', sessionErr);
          guide =
            '⚠️ セッションを更新できなかったよ。「登録する」をもう一度押すと、登録できた提案も重複して登録されるため、「キャンセル」を押して、残りは AI に依頼し直してね。';
        }
      }
      await sendFollowUp(appId, token, [...completionLines, `❌ ${reason}`, guide].join('\n'));
      return;
    }
  }

  // 登録完了後にセッションを削除（新しい会話として再スタート）
  try {
    await deleteSession(guildId);
  } catch (sessionErr) {
    // 登録できた分を伝えるのを優先し、重複を避ける案内を添えて返信する
    console.error('Discord Bot セッション削除エラー:', sessionErr);
    completionLines.push(
      '⚠️ セッションを消せなかったよ。「登録する」をもう一度押すと、同じ提案が重複して登録されるため、「キャンセル」を押してね。'
    );
  }
  await sendFollowUp(appId, token, completionLines.join('\n'));
}
