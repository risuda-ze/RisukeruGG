'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { updateMemberRole } from '@/lib/repositories/teams';
import { ROLE_LABELS } from '@/lib/utils/teamRoles';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useCloseOnTeamChange } from '@/hooks/useCloseOnTeamChange';
import type { TeamMember, TeamRole } from '@/types/entities';

interface RoleChangeDialogProps {
  teamId: string;
  member: TeamMember;
  newRole: TeamRole;
  onClose: () => void;
  onSuccess: () => void;
}

export function RoleChangeDialog({
  teamId,
  member,
  newRole,
  onClose,
  onSuccess,
}: RoleChangeDialogProps) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useCloseOnTeamChange(true, saving, () => {
    // 閉じると失敗の表示が消えるので、表示済みの失敗も含めて toast に出す
    if (error) toast.error(error);
    onClose();
  });

  async function handleConfirm() {
    setSaving(true);
    setError(null);
    try {
      await updateMemberRole(teamId, member.userId, newRole);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ロールの変更に失敗しました');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={true}
      onClose={onClose}
      title="ロールを変更"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            キャンセル
          </Button>
          <Button loading={saving} onClick={handleConfirm}>
            変更する
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-text">
        <p>
          <span className="font-medium">{member.displayName}</span> のロールを{' '}
          <span className="font-medium">{ROLE_LABELS[newRole]}</span> に変更しますか？
        </p>
        {error && <p className="text-live">{error}</p>}
      </div>
    </Modal>
  );
}
