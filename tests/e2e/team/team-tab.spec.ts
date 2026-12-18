import { test, expect } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * /team?tab=team にチームの解散の入口を出さない（TE-015-2）。
 * Emulator + シード（scripts/seed.mjs）が必要。データは読むだけで書き込まない。
 */

test.use({ viewport: { width: 1440, height: 900 } });

test('メンバーでもチームタブに「危険ゾーン」と「チームを解散する」が出ない（AC-1）', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, 'taro@example.com', 'password123');
  await page.goto('/team?tab=team');

  await expect(page.getByRole('heading', { name: 'チームから退出' })).toBeVisible();
  await expect(page.getByRole('button', { name: '現在のチームから退出する' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '危険ゾーン' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'チームを解散する' })).toHaveCount(0);
});
