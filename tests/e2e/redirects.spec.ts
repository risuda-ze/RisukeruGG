import { test, expect } from '@playwright/test';

/**
 * 旧 URL の転送（smoke プロジェクト。未ログインで確かめる）。
 * next.config.ts の redirects は認証より先に効くため、応答の Location を見る。
 */

test('AC-33: /briefs/playbooks は /settings/playbooks へ一時的に転送される', async ({
  request,
}) => {
  const res = await request.get('/briefs/playbooks', { maxRedirects: 0 });
  expect(res.status()).toBe(307);
  expect(res.headers()['location']).toBe('/settings/playbooks');
});
