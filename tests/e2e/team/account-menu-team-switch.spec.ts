import { test, expect, type Page } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * アカウントメニューの「チーム変更」は所属チームが 2 つ以上のときだけ出す（UI-042）。
 * Emulator + シード（scripts/seed.mjs）が必要。データは読むだけで書き込まない。
 * シード: kenta は所属 1 チーム、taro は 2 チーム。
 */

// users/{uid} の購読（teamIds）とチームの購読が届いたことを、チームの所属者の表示で確かめる
const SEED_MEMBER = '運営花子';

async function openAccountMenu(page: Page, email: string) {
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, email, 'password123');
  await page.goto('/team');
  await expect(page.getByRole('link', { name: SEED_MEMBER }).first()).toBeVisible();
  await page.getByRole('button', { name: 'アカウントメニュー' }).click();
  await expect(page.getByRole('button', { name: '個人設定' })).toBeVisible();
}

for (const viewport of [
  { label: 'PC', width: 1440, height: 900 },
  { label: 'モバイル', width: 375, height: 812 },
]) {
  test.describe(`${viewport.label}（${viewport.width}px）`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('所属 1 チームなら「チーム変更」を出さない（AC-1・AC-4）', async ({ page }) => {
      await openAccountMenu(page, 'kenta@example.com');
      await expect(page.getByRole('button', { name: 'ログアウト' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'チーム変更' })).toHaveCount(0);
    });

    test('所属 2 チームなら「チーム変更」を出す（AC-2・AC-4）', async ({ page }) => {
      await openAccountMenu(page, 'taro@example.com');
      await expect(page.getByRole('button', { name: 'チーム変更' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'ログアウト' })).toBeVisible();
    });
  });
}

test('「チーム変更」を押すとモーダルにチームスイッチャーが出る（AC-3）', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAccountMenu(page, 'taro@example.com');
  await page.getByRole('button', { name: 'チーム変更' }).click();
  const dialog = page.getByRole('dialog', { name: 'チームを変更' });
  await expect(dialog).toBeVisible();
  // サイドバーにも同じ testid があるため、モーダルの中に絞る
  await expect(dialog.getByTestId('team-switcher')).toBeVisible();
});
