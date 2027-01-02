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

test('IN-011-1: 接続の解除で保存が失敗すると、トグルの表示が戻り、理由が出る', async ({ page }) => {
  const message = 'Discord Bot が接続されていません';
  await page.route('**/updateDiscordSettings', (route) =>
    route.fulfill({
      status: 400,
      headers: { 'access-control-allow-origin': '*' },
      json: { error: { status: 'FAILED_PRECONDITION', message } },
    })
  );
  const toggle = page.getByRole('switch', { name: 'タスク作成時に通知' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true', { timeout: 15000 });
  await toggle.click();
  // SDK が付ける末尾の番号が出ないことも確かめるので、完全一致にする
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('Discord Bot 接続済み')).toBeVisible();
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

test('AC-9: 通知チャンネルを変更すると、設定を読み直さずに表示へ反映する', async ({ page }) => {
  let loads = 0;
  await page.route('**/api/discord/get-config*', (route) => {
    loads += 1;
    return route.fulfill({ json: { config: CONFIG } });
  });
  await page.route('**/api/discord/guild-channels*', (route) =>
    route.fulfill({
      json: {
        channels: [
          { id: 'ch_notify', name: 'お知らせ' },
          { id: 'ch_chat', name: '雑談' },
        ],
      },
    })
  );
  await page.route('**/api/discord/update-channel', (route) => route.fulfill({ json: {} }));
  await page.reload();

  const open = page.getByRole('button', { name: '通知チャンネルを変更する' });
  await expect(open).toBeVisible({ timeout: 15000 });
  const before = loads;
  await open.click();
  // 変更のフォームは、スレッドとダイジェストの節より前にある。
  // フォームが出る前は先頭の select が別の欄になるので、描画を待ってから操作する
  const cancel = page.getByRole('button', { name: 'キャンセル' });
  await expect(cancel).toBeVisible();
  const channel = page.locator('main select').first();
  await channel.selectOption('ch_chat');
  await page.getByRole('button', { name: '保存する' }).first().click();
  await expect(page.getByText('通知チャンネル: #雑談')).toBeVisible();
  await open.click();
  await expect(cancel).toBeVisible();
  await expect(channel).toHaveValue('ch_chat');
  expect(loads).toBe(before);
});

test('AC-14: トグルの保存の応答を待つ間は、登録を解除できない', async ({ page }) => {
  let respond!: () => void;
  const held = new Promise<void>((resolve) => (respond = resolve));
  await page.route('**/updateDiscordSettings', async (route) => {
    await held;
    await route.abort();
  });

  const disconnect = page.getByRole('button', { name: '登録を解除する' });
  await expect(disconnect).toBeEnabled({ timeout: 15000 });
  await page.getByRole('switch', { name: 'タスク作成時に通知' }).click();
  await expect(disconnect).toBeDisabled();
  respond();
  await expect(page.getByText(SAVE_ERROR)).toBeVisible();
  await expect(disconnect).toBeEnabled();
});
