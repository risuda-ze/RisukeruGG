/**
 * emulator プロジェクトの実行開始時の前提づくり（playwright.config.ts の emulator-setup プロジェクト）
 *
 * 前の実行が途中で止まると、共有のデータ（シードのユーザー・チーム）が書き換わったまま残り、別の spec の前提を崩す。
 * 止まり方（失敗・タイムアウト・中断）に依らないよう、後片付けではなく実行の前に揃える。
 */
import { test as setup } from '@playwright/test';
import { fetchEmulatorUser } from '../helpers/auth';
import { setActiveTeam } from '../helpers/activeTeam';
import { deleteE2ETaskItems } from '../helpers/e2eTasks';

setup('taro のアクティブチームを配信チームαに揃える', async ({ request }) => {
  const user = await fetchEmulatorUser(request, 'taro@example.com', 'password123');
  await setActiveTeam(request, user.localId, 'teamAlpha');
});

setup('配信チームαに残った E2E のタスクを消す', async ({ request }) => {
  await deleteE2ETaskItems(request);
});
