import { test, expect } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * Discord 連携の設定画面の「通知タイミング」のトグルの保存の失敗（emulator プロジェクト専用）。
 * Emulator + シード（scripts/seed.mjs）が必要。
 * 設定の取得は横取りして接続済みで返し、保存の通信は中断する。シードのデータは書き換えない。
 */

const SAVE_ERROR = '保存に失敗しました。もう一度お試しください。';
const CONFIG = {
  guildId: 'guild1',
  channelId: 'ch_notify',
  channelName: 'お知らせ',
  notifyOnTaskCreate: true,
  notifyOnTaskUpdate: true,
  notifyOnCollabCreate: true,
  notifyOnCollabResponse: true,
  notifyBefore1h: true,
  notifyBefore15min: true,
};

test.beforeEach(async ({ page }) => {
  await page.route('**/api/discord/get-config*', (route) =>
    route.fulfill({ json: { config: CONFIG } })
  );
  await page.route('**/api/discord/guild-channels*', (route) =>
    route.fulfill({ json: { channels: [] } })
  );
  await page.route('**/updateDiscordSettings', (route) => route.abort());

  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, 'taro@example.com', 'password123');
  await page.goto('/integrations/discord');
});

test('AC-8: 保存の通信に失敗すると、トグルの表示が戻り、エラーが出る', async ({ page }) => {
  const toggle = page.getByRole('switch', { name: 'タスク作成時に通知' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true', { timeout: 15000 });
  await toggle.click();
  await expect(page.getByText(SAVE_ERROR)).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
});

test('AC-9: キーボードで切り替えて保存に失敗しても、フォーカスがそのトグルに残る', async ({
  page,
}) => {
  const toggle = page.getByRole('switch', { name: 'タスク作成時に通知' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true', { timeout: 15000 });
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(page.getByText(SAVE_ERROR)).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(toggle).toBeFocused();
});

test('廃止 AC-5: 未接続では Bot の追加だけが出て、Webhook の入力欄もトグルも無い', async ({
  page,
}) => {
  await page.route('**/api/discord/get-config*', (route) =>
    route.fulfill({ json: { config: null } })
  );
  await page.reload();
  await expect(page.getByRole('button', { name: /Botをサーバーに追加/ })).toBeVisible({
    timeout: 15000,
  });
  await expect(page.getByText(/Webhook/)).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: /Webhook/ })).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'タスク作成時に通知' })).toHaveCount(0);
});
