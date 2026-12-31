import { test, expect } from '@playwright/test';
import type { Route } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * AI 相談はチームが決まるまで送信しない（emulator プロジェクト専用。AI-009）
 *
 * Emulator + シード（scripts/seed.mjs）が必要。AI は呼ばず、固定の応答を返す。何も登録しない。
 */

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ timeout: 90_000 });

test('直接開いた直後は送信できず、チームが決まった後の送信には所属者と状態が入る', async ({
  page,
}) => {
  const bodies: Array<{ context: { members: unknown[]; columns: unknown[] } }> = [];
  await page.route('**/api/ai/chat', async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'text/plain', body: 'はい' });
  });

  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, 'taro@example.com', 'password123');

  // Firestore への通信を止めて、users/{uid} が届かない状態を作る
  // （止めたまま約 10 秒経つと SDK がオフラインと判断するので、すぐに流す）
  const held: Route[] = [];
  let hold = true;
  await page.route('http://localhost:8080/**', async (route) => {
    if (hold) held.push(route);
    else await route.continue();
  });
  await page.goto('/chat');

  const textarea = page.locator('textarea');
  const send = page.locator('button[type="submit"]');
  await textarea.fill('こんにちは');
  await expect.poll(() => held.length).toBeGreaterThan(0);
  await expect(send).toBeDisabled();
  await textarea.press('Enter');
  await expect(textarea).toHaveValue('こんにちは');
  expect(bodies).toHaveLength(0);

  hold = false;
  await Promise.all(held.map((route) => route.continue()));
  await expect(send).toBeEnabled({ timeout: 15000 });
  await textarea.press('Enter');
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]?.context.members.length).toBeGreaterThan(0);
  expect(bodies[0]?.context.columns.length).toBeGreaterThan(0);
});
