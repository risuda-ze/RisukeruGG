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
  let loads = 0;
  await page.route('**/api/discord/get-config*', (route) => {
    loads += 1;
    return route.fulfill({ json: { config: CONFIG } });
  });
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
  const before = loads;
  await section.getByRole('button', { name: '保存する' }).click();
  await expect(section.getByText('保存しました')).toBeVisible();
  // AC-12: 読み直さないので、フォームは作り直されず、表示と選んだ値が残る
  await expect(section.locator('select').first()).toHaveValue('ch_threads');
  expect(loads).toBe(before);
  expect(saved).toMatchObject({
    briefThreadsEnabled: false,
    briefChannelId: 'ch_threads',
    digestEnabled: true,
    digestChannelId: null,
    digestTime: '09:00',
  });
});

test('AC-112・AC-113: 締切前リマインドを送る日は、設定が無ければ「1 日前」だけで、「当日」「3 日前」にして保存すると開き直しても同じ', async ({
  page,
}) => {
  // 保存した値を、次の設定の取得で返す
  let current: Record<string, unknown> = { ...CONFIG };
  await page.route('**/api/discord/get-config*', (route) =>
    route.fulfill({ json: { config: current } })
  );
  await page.route('**/api/discord/guild-channels*', (route) =>
    route.fulfill({ json: { channels: [] } })
  );
  await page.route('**/api/discord/update-brief-settings', (route) => {
    current = { ...current, ...route.request().postDataJSON() };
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

  const reminder = page.getByRole('group', { name: '締切前リマインドを送る日' });
  await expect(reminder).toBeVisible({ timeout: 15000 });
  await expect(reminder.getByLabel('当日')).not.toBeChecked();
  await expect(reminder.getByLabel('1 日前')).toBeChecked();
  await expect(reminder.getByLabel('3 日前')).not.toBeChecked();

  await reminder.getByLabel('当日').check();
  await reminder.getByLabel('3 日前').check();
  await reminder.getByLabel('1 日前').uncheck();
  const section = page.locator('div', { hasText: 'タスクのスレッドとダイジェスト' }).last();
  await section.getByRole('button', { name: '保存する' }).click();
  await expect(section.getByText('保存しました')).toBeVisible();
  expect(current.taskReminderDays).toEqual([0, 3]);

  await page.reload();
  const reopened = page.getByRole('group', { name: '締切前リマインドを送る日' });
  await expect(reopened.getByLabel('当日')).toBeChecked({ timeout: 15000 });
  await expect(reopened.getByLabel('1 日前')).not.toBeChecked();
  await expect(reopened.getByLabel('3 日前')).toBeChecked();
});
