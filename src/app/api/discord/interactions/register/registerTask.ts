import { registerTaskProposal, type AiTaskLookups } from '@/lib/ai/taskItemProposals';
import type { TaskProposal } from '@/lib/ai/parseProposal';
import type { TaskItemContext, TaskItemsPort } from '@/lib/taskItems/operations';

/**
 * Discord Bot 経由のタスク登録。新タスクに単発タスクを作る。
 * 操作層を通すため、権限・検証・変更の記録は画面と同じ。項目の対応は Web の AI 相談と同じ。
 * @returns 作ったタスクの ID
 */
export async function registerTask(
  port: TaskItemsPort,
  ctx: TaskItemContext,
  proposal: TaskProposal,
  lookups: AiTaskLookups
): Promise<string | null> {
  const { id } = await registerTaskProposal(port, ctx, proposal, lookups);
  return id;
}
