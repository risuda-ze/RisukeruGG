import { test, expect } from '@playwright/test';
import { signInWithEmulator } from '../helpers/auth';

/**
 * ナビゲーションに旧タスク画面・旧ブリーフ画面が無く、モバイルの「タスク」がガントチャートへ移る（emulator プロジェクト専用）。
 * Emulator + シード（scripts/seed.mjs）が必要。
 */

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, 'taro@example.com', 'password123');
});

test('AC-35: サイドバーに「タスク管理」「タスク管理 v2」が無い', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/schedule');
  const sidebar = page.locator('aside');
  await expect(sidebar.getByRole('link', { name: 'ガントチャート' })).toBeVisible({
    timeout: 15000,
  });
  await expect(sidebar.getByRole('link', { name: /^タスク管理/ })).toHaveCount(0);
});

test('AC-35: モバイルの「その他」に「タスク管理 v2」が無く、下部ツールバーの「タスク」が /gantt へ移る', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/schedule');
  await page.getByRole('button', { name: 'その他のメニュー' }).click();
  await expect(page.getByRole('link', { name: 'ガントチャート（β）' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^タスク管理/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'メニューを閉じる' }).click();

  const tasks = page.getByRole('navigation', { name: 'モバイルナビゲーション' }).getByRole('link', {
    name: 'タスク',
    exact: true,
  });
  await expect(tasks).toHaveAttribute('href', '/gantt');
  await tasks.click();
  await expect(page).toHaveURL(/\/gantt$/);
});
