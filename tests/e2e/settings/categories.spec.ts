import { test, expect, type APIRequestContext } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * 状態の設定画面（/settings/categories）の、状態ごとの新タスクの件数と削除（emulator プロジェクト専用）。
 * Emulator + シード（scripts/seed.mjs）が必要。テスト用の状態と新タスク 3 件を Firestore に直接置き、最後に消す。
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

test('AC-42: 新タスクが 3 件ある状態は一覧と削除の確認に「3件」と出て、削除すると 3 件が先頭の状態へ移る', async ({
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
