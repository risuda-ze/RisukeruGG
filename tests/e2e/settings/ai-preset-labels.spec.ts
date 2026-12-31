import { test, expect } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * AI 相談の設定画面（/settings/ai）の定型指示は、同じラベルの入力欄が件数分並ぶ（emulator プロジェクト専用）。
 * 追加した行は保存しないので、シードのデータは変わらない。
 */
test('定型指示の「名前」「本文」は、ラベルが行ごとの入力欄に結び付く', async ({ page }) => {
  await page.goto('/login');
  await signInWithEmulator(page, 'taro@example.com', 'password123');
  await page.goto('/settings/ai');

  const add = page.getByRole('button', { name: '追加' });
  const names = page.getByLabel('名前', { exact: true });
  const bodies = page.getByLabel('本文', { exact: true });
  await expect(add).toBeVisible();
  const before = await page.getByRole('button', { name: '定型指示を削除' }).count();
  await add.click();
  await add.click();

  for (const [label, fields] of [
    ['名前', names],
    ['本文', bodies],
  ] as const) {
    await expect(fields).toHaveCount(before + 2);
    const texts = page.locator('label').filter({ hasText: new RegExp(`^${label}$`) });
    for (let i = 0; i < before + 2; i++) {
      await texts.nth(i).click();
      await expect(fields.nth(i)).toBeFocused();
    }
  }
});
