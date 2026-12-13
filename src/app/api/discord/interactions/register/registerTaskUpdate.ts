import { registerTaskUpdateProposal, type AiTaskLookups } from '@/lib/ai/taskItemProposals';
import type { TaskUpdateProposal } from '@/lib/ai/parseProposal';
import type { TaskItemContext, TaskItemsPort } from '@/lib/taskItems/operations';

/**
 * Discord Bot 経由の既存タスク更新。changes の項目を 1 回の保存で変える。
 * 操作層を通すため、権限・検証・変更の記録は画面と同じ。項目の対応は Web の AI 相談と同じ。
 * 対象タスクが存在しない場合は操作層のエラーを投げる。
 * @returns 更新後のタスクのタイトル（完了メッセージ表示用）
 */
export async function registerTaskUpdate(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  proposal: TaskUpdateProposal,
  lookups: AiTaskLookups
): Promise<string> {
  await registerTaskUpdateProposal(port, ctx, proposal, lookups);
  return (await port.getItem(ctx.teamId, proposal.taskId))?.title ?? proposal.taskId;
}
