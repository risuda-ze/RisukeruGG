import { test, expect, type Page } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * スケジュールの複製新規作成 E2E（emulator プロジェクト専用。SC-015〜SC-018）
 *
 * 実行前提:
 *   - Firebase Emulator が起動済み（pnpm emulators）
 *   - node scripts/seed.mjs でシードデータ投入済み
 *
 * 実行方法:
 *   pnpm test:e2e:emulator tests/e2e/schedule/schedule-duplicate.spec.ts
 *
 * 作った予定は最後に消す（シードの状態に戻す）。
 */

test.use({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Tokyo' });
// ログイン・ページ遷移と Firestore Emulator への書き込みを複数回行うため、既定の 30 秒では足りないことがある（#304）
test.describe.configure({ timeout: 90_000 });

/** JST の当日（`yyyy-mm-dd`）。月表示の初期月に必ず含まれる */
function today(): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function openSchedule(page: Page) {
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, 'taro@example.com', 'password123');
  await page.goto('/schedule');
  await expect(page.locator(`[data-date="${today()}"]`)).toBeVisible({ timeout: 15000 });
}

/** 当日のセルの空き（下端）をクリックして新規作成モーダルを開く */
async function openCreate(page: Page) {
  const cell = page.locator(`[data-date="${today()}"]`);
  const box = await cell.boundingBox();
  if (!box) throw new Error('当日のセルが見つからない');
  await cell.click({ position: { x: box.width / 2, y: box.height - 4 } });
  const dialog = page.getByRole('dialog', { name: '予定を追加' });
  await expect(dialog).toBeVisible();
  return dialog;
}

const titleInput = (scope: ReturnType<Page['getByRole']>) =>
  scope.getByPlaceholder('予定のタイトルを入力');

test('詳細モーダルから複製して保存すると別の予定が増え、通常の新規下書きは残る（SC-015〜SC-018）', async ({
  page,
}) => {
  page.on('dialog', (d) => d.accept()); // 削除の confirm
  const stamp = Date.now();
  const sourceTitle = `[E2E] 複製元 ${stamp}`;
  const draftTitle = `[E2E] 下書き ${stamp}`;
  await openSchedule(page);
  const events = page.locator(`button[title="${sourceTitle}"]`);

  try {
    // 複製元を作る
    const create = await openCreate(page);
    await titleInput(create).fill(sourceTitle);
    await create.getByRole('button', { name: '保存する' }).click();
    // 保存は Functions（createSchedule）経由。Emulator の初回呼び出しは起動待ちで数十秒かかることがある
    await expect(create).toBeHidden({ timeout: 45_000 });
    await expect(events).toHaveCount(1);

    // 通常の新規作成で下書きを残す（SC-013）
    const draft = await openCreate(page);
    await titleInput(draft).fill(draftTitle);
    await draft.getByRole('button', { name: 'キャンセル' }).click();

    // 詳細モーダルの「複製」→ 複製元の値で新規作成モーダルが開く（下書きの値ではない）
    await events.first().click();
    const detail = page.getByRole('dialog', { name: '予定を編集' });
    await detail.getByRole('button', { name: '複製' }).click();
    await expect(detail).toBeHidden();
    const duplicate = page.getByRole('dialog', { name: '予定を追加' });
    await expect(titleInput(duplicate)).toHaveValue(sourceTitle);

    // 保存すると別の予定として増える
    await duplicate.getByRole('button', { name: '保存する' }).click();
    await expect(duplicate).toBeHidden({ timeout: 45_000 });
    await expect(events).toHaveCount(2);

    // 複製の保存後も、通常の新規作成の下書きはそのまま
    const after = await openCreate(page);
    await expect(titleInput(after)).toHaveValue(draftTitle);
    await after.getByRole('button', { name: 'キャンセル' }).click();
  } finally {
    // 作った予定を消す
    for (let n = await events.count(); n > 0; n--) {
      await events.first().click();
      await page
        .getByRole('dialog', { name: '予定を編集' })
        .getByRole('button', { name: '削除' })
        .click();
      await expect(events).toHaveCount(n - 1);
    }
  }
});
