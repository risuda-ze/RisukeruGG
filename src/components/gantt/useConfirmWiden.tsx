'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { formatDateRange } from '@/lib/taskItems/gantt';
import type { ConfirmWiden } from '@/lib/taskItems/operations';

type Change = Parameters<ConfirmWiden>[0];

/**
 * 祖先の日時が広がるときの確認ダイアログを、操作層の ConfirmWiden に繋ぐ。
 * 返した dialog を画面に置き、confirmWiden を操作に渡す。
 */
export function useConfirmWiden(): { confirmWiden: ConfirmWiden; dialog: ReactNode } {
  const [pending, setPending] = useState<{ change: Change; resolve: (ok: boolean) => void } | null>(
    null
  );

  const confirmWiden = useCallback<ConfirmWiden>(
    (change) => new Promise<boolean>((resolve) => setPending({ change, resolve })),
    []
  );

  const settle = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };

  const dialog = (
    <Modal
      open={pending !== null}
      onClose={() => settle(false)}
      title="日時の確認"
      size="sm"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={() => settle(false)}>
            キャンセル
          </Button>
          <Button size="sm" onClick={() => settle(true)}>
            OK
          </Button>
        </>
      }
    >
      {pending && (
        <div className="space-y-2" data-testid="widen-confirm">
          <p>親のタスクの日時も変更されます。</p>
          <p className="font-num text-text-2">
            {formatDateRange(pending.change.before)} ▶ {formatDateRange(pending.change.after)}
          </p>
        </div>
      )}
    </Modal>
  );

  return { confirmWiden, dialog };
}
