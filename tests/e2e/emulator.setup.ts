/**
 * emulator プロジェクトの実行開始時の前提づくり（playwright.config.ts の emulator-setup プロジェクト）
 *
 * 前の実行がチーム切替の途中で止まると、taro のアクティブチームが別のチームのまま残る。
 * 止まり方（失敗・タイムアウト・中断）に依らないよう、後片付けではなく実行の前に揃える。
 */
import { test as setup } from '@playwright/test';
import { fetchEmulatorUser } from '../helpers/auth';
import { setActiveTeam } from '../helpers/activeTeam';

setup('taro のアクティブチームを配信チームαに揃える', async ({ request }) => {
  const user = await fetchEmulatorUser(request, 'taro@example.com', 'password123');
  await setActiveTeam(request, user.localId, 'teamAlpha');
});
