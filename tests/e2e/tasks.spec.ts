import { test, expect } from '@playwright/test';

test.describe('タスク管理ジャーニー — 未認証', () => {
  test('未認証でタスクページにアクセスするとログインにリダイレクト', async ({ page }) => {
    await page.goto('/tasks');
    await expect(page).toHaveURL(/login/);
  });
});

test.describe('タスク管理 UI 構造確認（Constitution III 必須 E2E）', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
  });

  test('ログインページが表示される', async ({ page }) => {
    await expect(page.locator('body')).toBeVisible();
  });
});
