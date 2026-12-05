import { test, expect, type Page } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * ガントチャート(β) の主要経路（emulator プロジェクト専用）。
 * Emulator + シード（scripts/seed.mjs）が必要。メンバーのテストは自分で作ったタスクを最後に削除する。
 */

test.use({ viewport: { width: 1440, height: 900 } });

const SEED_ITEM_TITLE = 'シードの新タスク';

async function openGanttAs(page: Page, email: string, path = '/gantt') {
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, email, 'password123');
  await page.goto(path);
  await expect(page.getByTestId('gantt-chart')).toBeVisible({ timeout: 15000 });
}

const rowOf = (page: Page, title: string) =>
  page.getByTestId('gantt-row').filter({ hasText: title });

test('メンバー: 単発タスクを作り、詳細で日時を入れ、子を追加して削除する', async ({ page }) => {
  const title = `E2E親 ${Date.now()}`;
  const childTitle = `E2E子 ${Date.now()}`;
  await openGanttAs(page, 'taro@example.com');

  // β の表示と今日線（AC-34）
  await expect(page.getByText('β', { exact: true }).first()).toBeVisible();
  await expect(page.getByTestId('gantt-today-line')).toBeAttached();

  // 単発タスクの作成。日時がないので行だけ出てバーは出ない（AC-1）
  await page.getByRole('button', { name: 'タスクを追加' }).click();
  await page.locator('#task-item-new-title').fill(title);
  await page.getByRole('button', { name: '追加する' }).click();
  const row = rowOf(page, title);
  await expect(row).toBeVisible();
  await expect(row.getByTestId('gantt-bar')).toHaveCount(0);

  // 行のクリックで詳細ドロワーが開き、URL が変わる（AC-42）
  await row.click();
  await expect(page).toHaveURL(/\/gantt\?item=/);
  const drawer = page.getByTestId('task-item-drawer');
  await expect(drawer.locator('#task-item-title')).toHaveValue(title);
  await expect(drawer.getByTestId('task-item-events')).toContainText('タスクを作成');

  // 終日で開始だけ入れると、締切は同じ日で補完されてバーが出る（AC-54）
  await drawer.getByRole('switch', { name: '終日' }).click();
  await drawer.getByText('開始を選択').click();
  await page.getByTestId('mini-calendar').getByRole('button', { name: '15', exact: true }).click();
  await drawer.getByText('タスク詳細').click();
  await drawer.getByRole('button', { name: '日時を保存' }).click();
  await expect(row.getByTestId('gantt-bar')).toHaveAttribute(
    'aria-label',
    new RegExp(`^${title}、未着手、\\d{4}/\\d{1,2}/15〜\\d{4}/\\d{1,2}/15$`)
  );

  // 子タスクの追加（AC-2）
  await drawer.getByRole('button', { name: '子タスクを追加' }).click();
  await page.locator('#task-item-new-title').fill(childTitle);
  await page.getByRole('button', { name: '追加する' }).click();
  await expect(drawer.getByTestId('task-item-children')).toContainText(childTitle);
  await drawer.getByRole('button', { name: '閉じる' }).click();
  await expect(page).toHaveURL(/\/gantt$/);
  const childRow = rowOf(page, childTitle);
  await expect(childRow).toBeVisible();

  // 親の開閉（AC-38）と、キーボードだけの操作（AC-44）
  await row.getByRole('button', { name: '子タスクを閉じる' }).click();
  await expect(childRow).toHaveCount(0);
  await row.focus();
  await page.keyboard.press('ArrowRight');
  await expect(childRow).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(childRow).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/gantt\?item=/);

  // 削除の確認に配下の件数が出て、親子とも消える（AC-26）
  await drawer.getByRole('button', { name: 'タスクを削除' }).click();
  await expect(page.getByTestId('task-item-delete-confirm')).toContainText(
    '配下のタスク 1 件も削除されます。'
  );
  await page.getByRole('button', { name: '削除する' }).click();
  await expect(page).toHaveURL(/\/gantt$/);
  await expect(row).toHaveCount(0);
  await expect(childRow).toHaveCount(0);
});

test('メンバー: 存在しない ID を直接開くと「タスクが見つかりません」が出る（AC-43）', async ({
  page,
}) => {
  await openGanttAs(page, 'taro@example.com', '/gantt?item=no-such-item');
  await expect(page.getByTestId('task-item-drawer')).toContainText('タスクが見つかりません');
});

test('スタッフ: 閲覧はできるが、追加・編集・削除のボタンは出ない（AC-27）', async ({ page }) => {
  await openGanttAs(page, 'kenta@example.com');
  await expect(page.getByRole('button', { name: 'タスクを追加' })).toHaveCount(0);

  await rowOf(page, SEED_ITEM_TITLE).click();
  const drawer = page.getByTestId('task-item-drawer');
  await expect(drawer.getByTestId('task-item-readonly')).toContainText(SEED_ITEM_TITLE);
  await expect(drawer.getByText('変更の記録')).toBeVisible();
  for (const name of ['日時を保存', '子タスクを追加', 'タスクを削除']) {
    await expect(drawer.getByRole('button', { name })).toHaveCount(0);
  }
  await expect(drawer.getByRole('combobox')).toHaveCount(0);
  await expect(drawer.getByRole('textbox')).toHaveCount(0);
});
