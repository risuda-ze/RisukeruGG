import { test, expect } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * Discord 連携の設定画面の「タスクのスレッドとダイジェスト」の節（emulator プロジェクト専用）。
 * Emulator + シード（scripts/seed.mjs）が必要。
 * Bot 連携済みの状態は Discord の実機が要るため、設定の取得・チャンネル一覧・保存の API を横取りして返す。
 * シードのデータは書き換えない。
 */

test.use({ viewport: { width: 1440, height: 900 } });

const CONFIG = {
  webhookUrl: '',
  guildId: 'guild1',
  channelId: 'ch_notify',
  channelName: 'お知らせ',
  notifyOnTaskCreate: true,
  notifyOnTaskUpdate: true,
  notifyOnCollabCreate: true,
  notifyOnCollabResponse: true,
  notifyBefore1h: true,
  notifyBefore15min: true,
  briefThreadsEnabled: true,
  digestEnabled: true,
  digestTime: '09:00',
};

test('AC-97: 節の見出しが「タスクのスレッドとダイジェスト」になり、設定を従来どおり保存できる', async ({
  page,
}) => {
  await page.route('**/api/discord/get-config*', (route) =>
    route.fulfill({ json: { config: CONFIG } })
  );
  await page.route('**/api/discord/guild-channels*', (route) =>
    route.fulfill({ json: { channels: [{ id: 'ch_threads', name: '制作スレッド' }] } })
  );
  let saved: unknown = null;
  await page.route('**/api/discord/update-brief-settings', (route) => {
    saved = route.request().postDataJSON();
    return route.fulfill({ json: {} });
  });

  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, 'taro@example.com', 'password123');
  await page.goto('/integrations/discord');

  await expect(page.getByText('タスクのスレッドとダイジェスト', { exact: true })).toBeVisible({
    timeout: 15000,
  });
  await expect(
    page.getByText(
      '進め方から作った親タスクごとにスレッドを立て、子タスクの完了をボタンで報告できます。'
    )
  ).toBeVisible();
  const threads = page
    .locator('label', { hasText: '進め方から作ったタスクにスレッドを立てる' })
    .getByRole('switch');
  await expect(threads).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('main')).not.toContainText(/ブリーフ|工程|着手/);

  // スレッドの切り替えを外し、親チャンネルを選んで保存する
  await threads.click();
  const section = page.locator('div', { hasText: 'タスクのスレッドとダイジェスト' }).last();
  await section.locator('select').first().selectOption('ch_threads');
  await section.getByRole('button', { name: '保存する' }).click();
  await expect(section.getByText('保存しました')).toBeVisible();
  expect(saved).toMatchObject({
    briefThreadsEnabled: false,
    briefChannelId: 'ch_threads',
    digestEnabled: true,
    digestChannelId: null,
    digestTime: '09:00',
  });
});
