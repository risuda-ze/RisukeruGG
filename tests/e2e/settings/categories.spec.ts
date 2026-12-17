import { test, expect, type APIRequestContext } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * 状態の設定画面（/settings/categories）の、状態ごとのタスクの件数と削除（emulator プロジェクト専用）。
 * Emulator + シード（scripts/seed.mjs）が必要。テスト用の状態とタスク 3 件を Firestore に直接置き、最後に消す。
 */

const FIRESTORE = 'http://localhost:8080/v1/projects/demo-risukeru/databases/(default)/documents';
const OWNER = { Authorization: 'Bearer owner' };
const TEAM = 'teamAlpha';
const STATUS_ID = 'e2eCountStatus';
const STATUS_NAME = 'E2E件数の状態';
const ITEM_IDS = ['e2eCount1', 'e2eCount2', 'e2eCount3'];

test.use({ viewport: { width: 1440, height: 900 } });

const str = (v: string) => ({ stringValue: v });
const nul = { nullValue: null };
const time = { timestampValue: '2026-05-16T03:00:00Z' };

async function put(request: APIRequestContext, path: string, fields: Record<string, unknown>) {
  const res = await request.patch(`${FIRESTORE}/${path}`, { headers: OWNER, data: { fields } });
  expect(res.ok()).toBe(true);
}

async function remove(request: APIRequestContext, path: string) {
  await request.delete(`${FIRESTORE}/${path}`, { headers: OWNER });
}

async function columnIdOf(request: APIRequestContext, id: string) {
  const res = await request.get(`${FIRESTORE}/teams/${TEAM}/taskItems/${id}`, { headers: OWNER });
  const doc: { fields: { columnId: { stringValue: string } } } = await res.json();
  return doc.fields.columnId.stringValue;
}

test('AC-42: タスクが 3 件ある状態は一覧と削除の確認に「3件」と出て、削除すると 3 件が先頭の状態へ移る', async ({
  page,
  request,
}) => {
  await put(request, `teams/${TEAM}/taskStatuses/${STATUS_ID}`, {
    name: str(STATUS_NAME),
    order: { integerValue: '99' },
    color: str('#3b82f6'),
    role: nul,
    icon: nul,
    createdAt: time,
  });
  for (const id of ITEM_IDS) {
    await put(request, `teams/${TEAM}/taskItems/${id}`, {
      title: str(`E2E件数 ${id}`),
      columnId: str(STATUS_ID),
      categoryId: nul,
      description: nul,
      assigneeId: nul,
      startAt: nul,
      dueAt: nul,
      allDay: { booleanValue: false },
      parentId: nul,
      ancestorIds: { arrayValue: {} },
      order: { integerValue: '0' },
      playbookId: nul,
      playbookVersion: nul,
      linkedScheduleId: nul,
      discord: nul,
      videoRequestId: nul,
      thumbnailRequestId: nul,
      createdBy: str('system'),
      updatedBy: str('system'),
      createdAt: time,
      updatedAt: time,
    });
  }

  try {
    await page.goto('/');
    await page.waitForFunction(
      () =>
        (window as Window & { __firebaseEmulatorsConnected?: boolean })
          .__firebaseEmulatorsConnected === true,
      { timeout: 10000 }
    );
    await signInWithEmulator(page, 'taro@example.com', 'password123');
    await page.goto('/settings/categories');

    const row = page.locator('div.flex.items-center').filter({ hasText: STATUS_NAME }).last();
    await expect(row).toContainText('3件', { timeout: 15000 });

    await row.getByRole('button', { name: '削除' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('このステータスには 3件のタスクがあります');
    await dialog.getByRole('button', { name: '削除する' }).click();
    await expect(page.getByText(STATUS_NAME)).toHaveCount(0);

    // 先頭の状態（シードの col001「未着手」）へ移る
    for (const id of ITEM_IDS) expect(await columnIdOf(request, id)).toBe('col001');
  } finally {
    for (const id of ITEM_IDS) await remove(request, `teams/${TEAM}/taskItems/${id}`);
    await remove(request, `teams/${TEAM}/taskStatuses/${STATUS_ID}`);
  }
});

test('AC-5/AC-6: 状態が 30 件なら「追加する」が無効で上限の文言が出て、29 件に減ると有効になる', async ({
  page,
  request,
}) => {
  // 前の実行が途中で止まって残した分を消してから、ちょうど 30 件になるまでテスト用の状態を足す（最後に消す）
  for (let i = 0; i < 30; i++)
    await remove(request, `teams/${TEAM}/taskStatuses/e2eLimitStatus${i}`);
  const listRes = await request.get(`${FIRESTORE}/teams/${TEAM}/taskStatuses?pageSize=100`, {
    headers: OWNER,
  });
  const existing: { documents?: unknown[] } = await listRes.json();
  const toAdd = 30 - (existing.documents?.length ?? 0);
  expect(toAdd).toBeGreaterThan(0);
  const ids = Array.from({ length: toAdd }, (_, i) => `e2eLimitStatus${i}`);

  try {
    for (const [i, id] of ids.entries()) {
      await put(request, `teams/${TEAM}/taskStatuses/${id}`, {
        name: str(`E2E上限${i}`),
        order: { integerValue: String(100 + i) },
        color: str('#3b82f6'),
        role: nul,
        icon: nul,
        createdAt: time,
      });
    }

    await page.goto('/');
    await page.waitForFunction(
      () =>
        (window as Window & { __firebaseEmulatorsConnected?: boolean })
          .__firebaseEmulatorsConnected === true,
      { timeout: 10000 }
    );
    await signInWithEmulator(page, 'taro@example.com', 'password123');
    await page.goto('/settings/categories');

    const form = page.locator('form').filter({ has: page.getByPlaceholder('ステータス名') });
    await expect(
      page.locator('span').getByText(`E2E上限${toAdd - 1}`, { exact: true })
    ).toBeVisible({ timeout: 15000 });
    await form.getByPlaceholder('ステータス名').fill('31件目');
    await expect(form.getByRole('button', { name: '追加する' })).toBeDisabled();
    await expect(form).toContainText('ステータスは最大30個までです');

    // 1 件消して 29 件にすると、購読で反映されて追加できるようになる
    await remove(request, `teams/${TEAM}/taskStatuses/${ids.pop()}`);
    await expect(form.getByRole('button', { name: '追加する' })).toBeEnabled();
    await expect(form).not.toContainText('ステータスは最大30個までです');
  } finally {
    for (const id of ids) await remove(request, `teams/${TEAM}/taskStatuses/${id}`);
  }
});
