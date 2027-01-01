import { test, expect } from '@playwright/test';

/** 存在しない URL の応答（smoke プロジェクト。未ログインで確かめる） */

// 旧 PWA の掃除用 Service Worker は配らない
test('/sw.js は 404', async ({ request }) => {
  const res = await request.get('/sw.js');
  expect(res.status()).toBe(404);
});

test('存在しない URL はアプリ内へ戻れる 404 画面を出す', async ({ page }) => {
  const res = await page.goto('/no-such-page');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'ページが見つかりません' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'ダッシュボードへ戻る' })).toHaveAttribute(
    'href',
    '/dashboard'
  );
  await expect(page.getByRole('link', { name: 'トップページへ' })).toHaveAttribute('href', '/');
});
