import type { CollabSession } from '@/types/entities';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 「コピーして新規作成」で引き継ぐ有効期限の日数（CO-020）。
 * 元のコラボの作成日時から有効期限までの日数を、作成時に設定できる 1〜30 日に収める。
 */
export function inheritedExpiresInDays(source: Pick<CollabSession, 'createdAt' | 'expiresAt'>) {
  const days = Math.round((source.expiresAt.getTime() - source.createdAt.getTime()) / DAY_MS);
  return Math.min(30, Math.max(1, days));
}
