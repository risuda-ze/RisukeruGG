import { test, expect } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * Discord 連携の設定の取得が HTTP エラーを返したときの表示（emulator プロジェクト専用）。
 * Emulator + シード（scripts/seed.mjs）が必要。設定の取得の API を横取りして 500 を返す。
 * シードのデータは書き換えない。
 */

test.use({ viewport: { width: 1440, height: 900 } });

test('設定の取得が 500 を返すと「設定の読み込みに失敗しました」を表示する', async ({ page }) => {
  await page.route('**/api/discord/get-config*', (route) =>
    route.fulfill({ status: 500, json: { error: 'internal' } })
  );

  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, 'taro@example.com', 'password123');
  await page.goto('/integrations/discord');

  await expect(page.getByText('設定の読み込みに失敗しました', { exact: true })).toBeVisible({
    timeout: 15000,
  });
});
