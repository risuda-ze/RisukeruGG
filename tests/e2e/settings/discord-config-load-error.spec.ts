import { test, expect, type Page } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

// Discord 連携の設定の取得が HTTP エラーを返したときの表示（emulator 専用）。取得の API を横取りして 500 を返す
// Emulator + シード（scripts/seed.mjs）が必要。シードのデータは書き換えない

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
  await expect(page.getByRole('button', { name: '再読み込み' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Botをサーバーに追加/ })).toHaveCount(0);
});

test.describe('再読み込み（IN-031）', () => {
  const CONFIG = {
    guildId: 'guild1',
    channelId: 'ch_chat',
    channelName: '雑談',
    notifyOnTaskCreate: false,
    notifyOnTaskUpdate: true,
    notifyOnCollabCreate: true,
    notifyOnCollabResponse: true,
    notifyBefore1h: true,
    notifyBefore15min: true,
  };
  const CHANNELS = [
    { id: 'ch_notify', name: 'お知らせ' },
    { id: 'ch_chat', name: '雑談' },
  ];
  const CHANNEL_SELECT = '/integrations/discord?discord=channel-select&nonce=n1';

  type Reply = { status?: number; json: object };
  const HTTP_ERROR: Reply = { status: 500, json: { error: 'internal' } };
  // テストの途中で差し替える応答
  let config: () => Reply | Promise<Reply>;
  let pending: Reply;

  const reload = (page: Page) => page.getByRole('button', { name: '再読み込み' });
  const invite = (page: Page) => page.getByRole('button', { name: /Botをサーバーに追加/ });
  const loadError = (page: Page) => page.getByText('設定の読み込みに失敗しました', { exact: true });
  const select = (page: Page) => page.locator('main select');

  async function open(page: Page, path: string) {
    await page.goto('/');
    await page.waitForFunction(
      () =>
        (window as Window & { __firebaseEmulatorsConnected?: boolean })
          .__firebaseEmulatorsConnected === true,
      { timeout: 10000 }
    );
    await signInWithEmulator(page, 'taro@example.com', 'password123');
    await page.goto(path);
  }

  /** 失敗の表示で「再読み込み」が出るまで待つ */
  async function expectFailure(page: Page) {
    await expect(reload(page)).toBeVisible({ timeout: 15000 });
    await expect(loadError(page)).toBeVisible();
    await expect(invite(page)).toHaveCount(0);
    await expect(select(page)).toHaveCount(0);
    await expect(page.getByRole('switch', { name: 'タスク作成時に通知' })).toHaveCount(0);
  }

  test.beforeEach(async ({ page }) => {
    config = () => HTTP_ERROR;
    pending = { json: { guildId: 'guild1', channels: CHANNELS } };
    // 横取りし忘れた Discord の API をサーバーへ通さない（後から足した route が先に使われる）
    await page.route('**/api/discord/**', (route) => route.abort());
    await page.route('**/api/discord/get-config*', async (route) => route.fulfill(await config()));
    await page.route('**/api/discord/pending-channels*', (route) => route.fulfill(pending));
    await page.route('**/api/discord/guild-channels*', (route) =>
      route.fulfill({ json: { channels: CHANNELS } })
    );
  });

  test('AC-5: 再読み込みで設定が読めると、接続済みの表示になる', async ({ page }) => {
    await open(page, '/integrations/discord');
    await expectFailure(page);

    config = () => ({ json: { config: CONFIG } });
    await reload(page).click();
    await expect(page.getByText('Discord Bot 接続済み')).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('switch', { name: 'タスク作成時に通知' })).toHaveAttribute(
      'aria-checked',
      'false'
    );
    for (const name of [
      'タスク変更時に通知',
      'コラボ調整の作成時に通知',
      'コラボ調整への回答時に通知',
      'スケジュール開始1時間前に通知',
      'スケジュール開始15分前に通知',
    ]) {
      await expect(page.getByRole('switch', { name })).toHaveAttribute('aria-checked', 'true');
    }
    await expect(loadError(page)).toHaveCount(0);
  });

  test('AC-6: Bot 招待後の再読み込みでは、URL を保ってチャンネルを選べる', async ({ page }) => {
    let saved: unknown;
    await page.route('**/api/discord/save-guild-config', (route) => {
      saved = route.request().postDataJSON();
      return route.fulfill({ json: { success: true } });
    });
    await open(page, CHANNEL_SELECT);
    await expectFailure(page);

    config = () => ({ json: { config: null } });
    await reload(page).click();
    await expect(page.getByText('通知を送るチャンネルを選択してください')).toBeVisible({
      timeout: 15000,
    });
    await expect(page).toHaveURL(new RegExp('\\?discord=channel-select&nonce=n1$'));
    await select(page).selectOption('ch_chat');
    await page.getByRole('button', { name: '保存する' }).click();
    await expect(page.getByText('Discord Botを接続しました！')).toBeVisible();
    expect(saved).toMatchObject({ nonce: 'n1', channelId: 'ch_chat' });
  });

  test('AC-7: 再読み込みの応答を待つ間は読み込み中で、また失敗すればもう一度押せる', async ({
    page,
  }) => {
    await open(page, '/integrations/discord');
    await expectFailure(page);

    let respond!: () => void;
    const held = new Promise<void>((resolve) => (respond = resolve));
    config = async () => {
      await held;
      return HTTP_ERROR;
    };
    await reload(page).click();
    await expect(page.getByText('読み込み中...')).toBeVisible({ timeout: 15000 });
    await expect(reload(page)).toHaveCount(0);
    respond();
    await expectFailure(page);
    await expect(reload(page)).toBeEnabled();
  });

  test('AC-8: チャンネルの保存の後の失敗から再読み込みすると、保存した設定が出る', async ({
    page,
  }) => {
    config = () => ({ json: { config: null } });
    await page.route('**/api/discord/save-guild-config', (route) => {
      config = () => HTTP_ERROR;
      // 保存で招待の一時データは消える。以後の一覧の取得は pending-channels の 404 の応答になる
      pending = {
        status: 404,
        json: { error: 'チャンネル情報が見つかりません。やり直してください。' },
      };
      return route.fulfill({ json: { success: true } });
    });
    await open(page, CHANNEL_SELECT);
    await expect(page.getByText('通知を送るチャンネルを選択してください')).toBeVisible({
      timeout: 15000,
    });
    await select(page).selectOption('ch_chat');
    await page.getByRole('button', { name: '保存する' }).click();
    await expect(page.getByText('Discord Botを接続しました！')).toBeVisible();
    await expectFailure(page);
    await expect(page.getByText('設定の保存に失敗しました')).toHaveCount(0);

    config = () => ({ json: { config: CONFIG } });
    await reload(page).click();
    await expect(page.getByText('Discord Bot 接続済み')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('通知チャンネル: #雑談')).toBeVisible();
    await expect(page.getByText('チャンネル一覧の取得に失敗しました')).toHaveCount(0);
  });

  test('チャンネルの保存の後にページを再読み込みしても、一覧の取得の失敗を出さない', async ({
    page,
  }) => {
    config = () => ({ json: { config: null } });
    await page.route('**/api/discord/save-guild-config', (route) => {
      config = () => ({ json: { config: CONFIG } });
      pending = {
        status: 404,
        json: { error: 'チャンネル情報が見つかりません。やり直してください。' },
      };
      return route.fulfill({ json: { success: true } });
    });
    await open(page, CHANNEL_SELECT);
    await select(page).selectOption('ch_chat', { timeout: 15000 });
    await page.getByRole('button', { name: '保存する' }).click();
    await expect(page.getByText('Discord Bot 接続済み')).toBeVisible();
    await expect(page).toHaveURL(/\/integrations\/discord$/);

    await page.reload();
    await expect(page.getByText('Discord Bot 接続済み')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('チャンネル一覧の取得に失敗しました')).toHaveCount(0);
  });

  test('招待の一時データが無い URL の再読み込みでも、Bot の追加をやり直せる', async ({ page }) => {
    let invited = 0;
    // 応答を横取りし、Discord へは移動させない
    await page.route('**/api/discord/bot-invite-start', (route) => {
      invited += 1;
      return route.fulfill(HTTP_ERROR);
    });
    await open(page, CHANNEL_SELECT);
    await expectFailure(page);

    config = () => ({ json: { config: null } });
    pending = {
      status: 404,
      json: { error: 'チャンネル情報が見つかりません。やり直してください。' },
    };
    await reload(page).click();
    await expect(page.getByText('チャンネル一覧の取得に失敗しました')).toBeVisible({
      timeout: 15000,
    });
    await expect(reload(page)).toHaveCount(0);
    await expect(select(page)).toHaveCount(0);
    await invite(page).click();
    await expect.poll(() => invited).toBe(1);
  });

  test('AC-14: 招待のキャンセルの後の再読み込みは、toast をもう一度出す', async ({ page }) => {
    await open(page, '/integrations/discord?discord=cancelled');
    // dev の StrictMode は effect を 2 回実行するので、件数は見ない（1 回は unit で確かめる）
    const toast = page.getByText('Bot招待がキャンセルされました').first();
    await expectFailure(page);
    await expect(toast).toBeVisible();

    // 再読み込みが実際に起きたことを、設定の取得の回数で確かめる
    let loads = 0;
    config = () => {
      loads += 1;
      return HTTP_ERROR;
    };
    await reload(page).click();
    await expect.poll(() => loads).toBeGreaterThan(0);
    await expectFailure(page);
    await expect(toast).toBeVisible();
    await expect(page).toHaveURL(/\/integrations\/discord\?discord=cancelled$/);
  });
});
