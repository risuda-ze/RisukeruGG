'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useCloseOnTeamChange } from '@/hooks/useCloseOnTeamChange';
import { leaveTeam, useAuthStore } from '@/stores/auth';

interface LeaveTeamDialogProps {
  open: boolean;
  onClose: () => void;
  teamId: string;
  isSoloMember: boolean; /* ソロチームのメンバー: 退出ボタンを表示 */
  isLastMemberWithOthers: boolean; /* 最後のメンバーで、ほかに所属者がいる: 先に別の所属者をメンバーにするよう案内するのみ */
  onSuccess?: () => void;
}

export function LeaveTeamDialog({
  open,
  onClose,
  teamId,
  isSoloMember,
  isLastMemberWithOthers,
  onSuccess,
}: LeaveTeamDialogProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 退出後にほかの所属チームが残らないときだけ、新しいソロチームが作られる
  const hasOtherTeams = useAuthStore((s) => s.teamIds.some((id) => id !== teamId));

  useCloseOnTeamChange(open, loading, () => {
    // 実行中にチームが変わって失敗したら、閉じた後も見えるよう toast に出す
    if (error) toast.error(error);
    setError(null);
    onClose();
  });

  const handleLeave = async () => {
    if (isLastMemberWithOthers) return;
    setLoading(true);
    setError(null);
    try {
      await leaveTeam(teamId);
      onClose();
      onSuccess?.();
    } catch {
      setError('チームの脱退に失敗しました。もう一度お試しください');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="現在のチームから退出する"
      footer={
        isLastMemberWithOthers ? (
          <Button onClick={onClose}>閉じる</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              キャンセル
            </Button>
            <Button variant="danger" loading={loading} onClick={handleLeave}>
              退出する
            </Button>
          </>
        )
      }
    >
      {isLastMemberWithOthers ? (
        <p className="text-sm text-live">先に別の所属者をメンバーに変更してください</p>
      ) : isSoloMember ? (
        <>
          <p className="text-sm text-text">
            {hasOtherTeams
              ? 'ソロチームを退出します。このチームは削除され、ほかの所属チームに切り替わります。'
              : 'ソロチームを退出します。自動的に新しいソロチームが作成されます。'}
          </p>
          {error && <p className="mt-2 text-sm text-live">{error}</p>}
        </>
      ) : (
        <>
          <p className="text-sm text-text">
            {hasOtherTeams
              ? 'チームを脱退すると、ほかの所属チームに切り替わります。'
              : 'チームを脱退すると、ソロチームに自動移行します。'}
          </p>
          {error && <p className="mt-2 text-sm text-live">{error}</p>}
        </>
      )}
    </Modal>
  );
}
