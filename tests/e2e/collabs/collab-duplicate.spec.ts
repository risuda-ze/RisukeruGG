import { test, expect } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * 確定済みコラボの「コピーして新規作成」は、タイトルを引き継いだ新規作成フォームを開く（CO-019・CO-020）。
 * Emulator + シード（scripts/seed.mjs）が必要。作成までは行わず、データは変更しない
 * （相手名・有効期限を渡して作成することは tests/unit/collab/collabDuplicate.test.tsx で確かめる）。
 */

test.use({ viewport: { width: 1440, height: 900 } });

test('確定済みコラボの詳細から「コピーして新規作成」で新規作成フォームが開く', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, 'taro@example.com', 'password123');
  await page.goto('/collabs');
  await expect(page.getByTestId('collab-board')).toBeVisible({ timeout: 15000 });

  // シードの collab003（confirmed）
  const row = page.getByTestId('collab-row').filter({ hasText: '確定済みコラボ配信' });
  await row.getByRole('button', { name: '詳細' }).click();
  await expect(page.getByRole('button', { name: '再調整する' })).toBeVisible();
  await page.getByRole('button', { name: 'コピーして新規作成' }).click();

  // 元の詳細画面は閉じ、タイトルを引き継いだ新規作成フォームが開く
  await expect(page.getByRole('button', { name: '再調整する' })).toHaveCount(0);
  await expect(page.getByPlaceholder('コラボのタイトルを入力...')).toHaveValue(
    '確定済みコラボ配信'
  );
  await expect(page.getByRole('button', { name: '新規追加' })).toBeVisible();

  // 元の相手名と有効期限が入っていて、変えられる
  const partner = page.getByLabel('コラボ相手名', { exact: true });
  const days = page.getByLabel('有効期限（作成からの日数）', { exact: true });
  await expect(partner).toHaveValue('ゲーム実況者D');
  await expect(days).toHaveValue('12');
  await partner.fill('別の相手');
  await days.selectOption('3');
  await expect(partner).toHaveValue('別の相手');
  await expect(days).toHaveValue('3');

  // 元のコラボは予定確定のまま
  await page.getByRole('button', { name: '閉じる' }).click();
  await expect(row).toBeVisible();
});
