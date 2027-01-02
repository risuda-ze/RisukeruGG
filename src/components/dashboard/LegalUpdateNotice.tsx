'use client';

import { useSyncExternalStore } from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/Card';
import { Icon } from '@/components/ui/Icon';
import { Button } from '@/components/ui/Button';

/** 直近の改定日（terms / privacy-policy の LAST_UPDATED と揃える） */
export const LEGAL_REVISION_DATE = '2027-01-01';

const STORAGE_KEY = `legal-notice-dismissed:${LEGAL_REVISION_DATE}`;

// 同一タブ内では storage イベントが発火しないため、購読者へ手動で通知する
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/** 表示すべきか（閉じた記録がなければ true）。localStorage が使えない環境では常に表示する */
function getSnapshot(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== '1';
  } catch {
    return true;
  }
}

/** SSR 時は描画しない（hydration 差分を避ける） */
function getServerSnapshot(): boolean {
  return false;
}

function dismiss() {
  try {
    window.localStorage.setItem(STORAGE_KEY, '1');
  } catch {
    // 保存できなくても閉じる操作自体は成立させる（次回表示は許容）
  }
  listeners.forEach((l) => l());
}

/**
 * 利用規約・プライバシーポリシー改定の告知（ダッシュボード）。
 *
 * 利用規約第 10 条・プライバシーポリシー第 13 条の「重要な変更はサービス上で告知する」を
 * 満たすための軽量な告知枠。閉じた状態は改定日をキーに localStorage へ保存し、
 * 次の改定（LEGAL_REVISION_DATE の更新）で再び表示される。
 */
export function LegalUpdateNotice() {
  const visible = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  if (!visible) return null;

  return (
    <Card accent="primary" className="flex items-start gap-3" role="status">
      <span className="mt-0.5 shrink-0 text-brand-2">
        <Icon name="info" size={20} />
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold text-text">利用規約・プライバシーポリシーを改定しました</p>
        <p className="mt-1 text-[12px] leading-relaxed text-text-muted">
          記載を今の機能に合わせて改め、廃止した「ブリーフ」と Discord の Webhook URL
          の記載を削除しました。
          <Link href="/terms" className="ml-1 text-brand-2 hover:underline">
            利用規約
          </Link>
          <span className="mx-1">/</span>
          <Link href="/privacy-policy" className="text-brand-2 hover:underline">
            プライバシーポリシー
          </Link>
        </p>
      </div>
      <Button
        variant="subtle"
        size="icon-sm"
        type="button"
        onClick={dismiss}
        aria-label="この告知を閉じる"
      >
        <Icon name="close" size={18} />
      </Button>
    </Card>
  );
}
