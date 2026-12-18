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

test.describe('AC-34: 旧タスク画面・旧ブリーフ画面の URL は新しい画面へ一時的に転送される', () => {
  for (const [from, to] of [
    ['/tasks', '/gantt/list'],
    ['/briefs', '/gantt'],
    ['/briefs/mine', '/gantt/list'],
    ['/briefs/abc123', '/gantt?item=abc123'],
  ]) {
    test(`${from} → ${to}`, async ({ request }) => {
      const res = await request.get(from, { maxRedirects: 0 });
      expect(res.status()).toBe(307);
      expect(res.headers()['location']).toBe(to);
    });
  }
});

test('AC-1: /collabs/{sessionId} は /collabs へクエリなしで一時的に転送される', async ({
  request,
  baseURL,
}) => {
  const res = await request.get('/collabs/abc123', { maxRedirects: 0 });
  expect(res.status()).toBe(307);
  const location = new URL(res.headers()['location'], baseURL);
  expect(location.pathname).toBe('/collabs');
  expect(location.search).toBe('');
});
