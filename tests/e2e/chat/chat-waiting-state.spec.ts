import { test, expect } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * AI 相談の応答待ちの間の操作（emulator プロジェクト専用。AI-005・AI-011・AI-012）
 *
 * Emulator + シード（scripts/seed.mjs）が必要。AI は呼ばず、固定の応答を返す。何も登録しない。
 */

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ timeout: 90_000 });

const reply = (title: string) =>
  `提案だよ\n%%PROPOSAL%%${JSON.stringify({ type: 'task', title })}%%/PROPOSAL%%`;

test('応答待ちの間は登録できず、「修正する」の後も新しい提案が出て、リセット前の応答は反映しない', async ({
  page,
}) => {
  // 2 通目以降の応答は、テストが release を呼ぶまで返さない
  const releases: Array<() => Promise<void>> = [];
  let calls = 0;
  await page.route('**/api/ai/chat', async (route) => {
    const n = ++calls;
    const respond = () =>
      route.fulfill({ status: 200, contentType: 'text/plain', body: reply(`提案${n}`) });
    if (n === 1) await respond();
    else releases.push(respond);
  });

  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, 'taro@example.com', 'password123');
  await page.goto('/chat');
  // チームが決まる前は送信ボタンが一瞬押せるので、先にチームの表示を待つ
  await expect(page.getByRole('button', { name: '配信チームα' })).toBeVisible({ timeout: 15000 });

  const textarea = page.locator('textarea');
  const send = page.locator('button[type="submit"]');
  const register = page.getByRole('button', { name: '登録する' });
  async function say(text: string) {
    await textarea.fill(text);
    // タスクを読み終えるまで送信ボタンは押せない
    await expect(send).toBeEnabled({ timeout: 15000 });
    await send.click();
  }

  await say('タスクを足して');
  await expect(register).toBeEnabled();

  await say('直して');
  await expect(register).toBeDisabled();
  await expect(textarea).toBeDisabled();

  await page.getByRole('button', { name: '修正する' }).click();
  await expect(register).toHaveCount(0);
  await expect.poll(() => releases.length).toBe(1);
  await releases[0]?.();
  await expect(page.getByText('提案2', { exact: true })).toBeVisible();
  await expect(register).toBeEnabled();

  await say('もう一度直して');
  await expect.poll(() => releases.length).toBe(2);
  await page.getByRole('button', { name: '会話をリセット' }).click();
  await say('新しい相談');
  await expect.poll(() => releases.length).toBe(3);
  await releases[1]?.();
  // 前の応答の終わりは、次の応答待ちを解かない
  await expect(textarea).toBeDisabled();
  await expect(page.getByText('提案3', { exact: true })).toHaveCount(0);
  await releases[2]?.();
  await expect(page.getByText('提案4', { exact: true })).toBeVisible();
  await expect(page.getByText('提案3', { exact: true })).toHaveCount(0);
});

test('登録の実行中は会話をリセットできず、失敗で終わればできる', async ({ page }) => {
  await page.route('**/api/ai/chat', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/plain',
      body: `%%PROPOSAL%%${JSON.stringify({
        type: 'schedule',
        title: '[E2E] 登録しない予定',
        startAt: '2020-01-16T20:00:00',
        endAt: '2020-01-16T22:00:00',
      })}%%/PROPOSAL%%`,
    })
  );
  // 保存の呼び出しを止めておき、最後に失敗させる（何も保存しない）
  const aborts: Array<() => Promise<void>> = [];
  await page.route('**/createSchedule', async (route) => {
    if (route.request().method() === 'OPTIONS') await route.continue();
    else aborts.push(() => route.abort());
  });

  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, 'taro@example.com', 'password123');
  await page.goto('/chat');
  // チームが決まる前は送信ボタンが一瞬押せるので、先にチームの表示を待つ
  await expect(page.getByRole('button', { name: '配信チームα' })).toBeVisible({ timeout: 15000 });

  await page.locator('textarea').fill('予定を入れて');
  await expect(page.locator('button[type="submit"]')).toBeEnabled({ timeout: 15000 });
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '登録する' }).click();

  const reset = page.getByRole('button', { name: '会話をリセット' });
  await expect(reset).toBeDisabled();
  await expect.poll(() => aborts.length, { timeout: 15000 }).toBe(1);
  await aborts[0]?.();
  await expect(reset).toBeEnabled();
  await expect(page.getByRole('button', { name: 'もう一度登録する（1件）' })).toBeEnabled();
});
