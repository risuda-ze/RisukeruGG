import { test, expect } from '@playwright/test';
import type { Route } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * AI 相談はチームのデータが揃うまで送信せず、揃ったものを AI に渡す（emulator プロジェクト専用。AI-009）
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

test('直接開いた送信には、シードのスケジュールとコラボ調整が入る', async ({ page }) => {
  const bodies: Array<{
    context: { schedules: Array<{ title: string }>; collabs: Array<Record<string, unknown>> };
  }> = [];
  await page.route('**/api/ai/chat', async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'text/plain', body: 'はい' });
  });
  // 渡すのは 7 日前以降の予定。シードの予定は 2026-06 までの固定の日付なので、ブラウザの日付を合わせる
  await page.clock.setFixedTime(new Date('2026-06-01T00:00:00+09:00'));

  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, 'taro@example.com', 'password123');
  await page.goto('/chat');

  await page.locator('textarea').fill('こんにちは');
  await expect(page.locator('button[type="submit"]')).toBeEnabled({ timeout: 15000 });
  await page.locator('textarea').press('Enter');
  await expect.poll(() => bodies.length).toBe(1);
  expect(bodies[0]?.context.schedules.map((s) => s.title)).toContain(
    '[テスト] 複数日バーA（6/22〜28）'
  );
  // 共有の Emulator には他の spec が作ったコラボ調整が残り、シードが渡す上限の件数から外れるので、特定の 1 件は見ない
  const collabs = bodies[0]?.context.collabs ?? [];
  expect(collabs.length).toBeGreaterThan(0);
  // 項目の過不足を落とす（候補日程・メモなどを渡していないこと）
  for (const collab of collabs) {
    expect(Object.keys(collab).sort()).toEqual(['partnerName', 'status', 'title']);
  }
});
