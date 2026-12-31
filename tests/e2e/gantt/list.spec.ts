import { defined } from '../../helpers/defined';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';
import { selectDropdownOption } from '../../helpers/dropdown';
import { deleteE2ETaskItems } from '../../helpers/e2eTasks';

/**
 * タスクの一覧（/gantt/list）・所属者詳細の「担当中のタスク」・ダッシュボードの「締切が近いタスク」
 * （emulator プロジェクト専用）。Emulator + シード（scripts/seed.mjs）が必要。
 * 各テストは、自分で作ったタスクを最後に削除する。
 */

test.use({ viewport: { width: 1440, height: 900 } });

const SEED_ITEM_TITLE = 'シードのタスク';

async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, email, 'password123');
}

const drawerOf = (page: Page) => page.getByTestId('task-item-drawer');
const rowOf = (page: Page, title: string) =>
  page.getByTestId('task-item-row').filter({ hasText: title });
/** 検索条件は初期は閉じている。キーボードで開く */
async function openFilters(page: Page) {
  const toggle = page.getByRole('button', { name: /検索条件/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

const assigneeFilter = (page: Page) =>
  page.getByRole('search').getByRole('combobox', { name: '担当者' });

/** ガントで単発タスクを作り、詳細ドロワーを開く */
async function addItemAndOpen(page: Page, title: string) {
  await page.getByRole('button', { name: 'タスクを追加' }).click();
  await page.locator('#task-item-new-title').fill(title);
  await page.getByRole('button', { name: '追加する' }).click();
  await page.getByTestId('gantt-row').filter({ hasText: title }).click();
  await expect(drawerOf(page).locator('#task-item-title')).toHaveValue(title);
}

/** 開いているドロワーで子タスクを作り、その子のドロワーを開く */
async function addChildAndOpen(page: Page, title: string) {
  const drawer = drawerOf(page);
  await drawer.getByRole('button', { name: '子タスクを追加' }).click();
  await page.locator('#task-item-new-title').fill(title);
  await page.getByRole('button', { name: '追加する' }).click();
  await drawer.getByTestId('task-item-children').getByRole('button', { name: title }).click();
  await expect(drawer.locator('#task-item-title')).toHaveValue(title);
}

/** 開いているドロワーの選択欄（状態・担当者）を変え、保存された値が出るまで待つ */
async function setDrawerField(page: Page, name: string, option: string) {
  const field = drawerOf(page).getByRole('combobox', { name });
  await selectDropdownOption(field, option);
  await expect(field).toHaveText(new RegExp(option));
  await expect(field).toBeEnabled();
}

async function closeDrawer(page: Page, url: RegExp) {
  await drawerOf(page).getByRole('button', { name: '閉じる' }).click();
  await expect(page).toHaveURL(url);
}

/** 一覧の行からタスクを削除する（配下も消える） */
async function deleteFromList(page: Page, row: Locator) {
  await row.click();
  await drawerOf(page).getByRole('button', { name: 'タスクを削除' }).click();
  await page.getByRole('button', { name: '削除する' }).click();
  await expect(page).toHaveURL(/\/gantt\/list$/);
  await expect(row).toHaveCount(0);
}

test('メンバー: キーボードで一覧へ切り替え、担当者で絞り込み、行から詳細を開いて完了にする（AC-21・AC-22・AC-24・AC-27・AC-121）', async ({
  page,
  request,
}) => {
  // 件数を数えるので、同じ実行のリトライに残った 1 回目のタスクを先に消す
  await deleteE2ETaskItems(request);
  const stamp = Date.now();
  const parent = `E2E一覧の親 ${stamp}`;
  const child = `E2E一覧の子 ${stamp}`;
  await signIn(page, 'taro@example.com');
  await page.goto('/gantt');
  await expect(page.getByTestId('gantt-chart')).toBeVisible({ timeout: 15000 });

  // 親と子を作り、どちらも配信太郎を担当者にする
  await addItemAndOpen(page, parent);
  await setDrawerField(page, '担当者', '配信太郎');
  await addChildAndOpen(page, child);
  await setDrawerField(page, '担当者', '配信太郎');
  await closeDrawer(page, /\/gantt$/);

  // 「一覧」へキーボードで切り替える。今いる画面に aria-current が付く
  const views = page.getByRole('navigation', { name: '表示の切り替え' });
  await expect(views.getByRole('link', { name: 'ガント' })).toHaveAttribute('aria-current', 'page');
  await views.getByRole('link', { name: '一覧' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/gantt\/list$/);
  await expect(views.getByRole('link', { name: '一覧' })).toHaveAttribute('aria-current', 'page');
  await expect(views.getByRole('link', { name: 'ガント' })).not.toHaveAttribute('aria-current');

  // 1 タスク 1 行。親も 1 行として出て、子には最上位タスクのタイトルが添えられる
  await expect(page.getByRole('columnheader')).toHaveText([
    '状態',
    'カテゴリ',
    'タイトル',
    '締切',
    '担当者',
    '緊急度',
  ]);
  const parentRow = rowOf(page, parent).filter({ hasNot: page.getByTestId('task-item-root') });
  const childRow = rowOf(page, child);
  await expect(parentRow).toBeVisible();
  await expect(childRow.getByTestId('task-item-root')).toHaveText(parent);
  await expect(rowOf(page, SEED_ITEM_TITLE).getByTestId('task-item-root')).toHaveCount(0);
  // 読み上げ用の名前に、タイトル・状態名・締切が入る。状態名は文字でも出る
  await expect(childRow).toHaveAttribute('aria-label', `${child}、未着手、締切なし`);
  await expect(childRow.getByRole('cell').first()).toHaveText('未着手');

  // 担当者の絞り込みをキーボードで選ぶ。選択肢が開いて先頭が選ばれるのを待ってから、
  // 矢印キーを 1 回押すごとに 1 つ進むことを確かめる（所属者の並びはシードごとに変わるので、表示順から数える）
  await openFilters(page);
  const filter = assigneeFilter(page);
  await filter.focus();
  await page.keyboard.press('Enter');
  await expect(filter).toHaveAttribute('aria-expanded', 'true');
  await expect(filter).toHaveAttribute('aria-controls', /.+/);
  const listbox = page.locator(`[id="${await filter.getAttribute('aria-controls')}"]`);
  const highlighted = listbox.locator('[role="option"][data-highlighted]');
  await expect(highlighted).toHaveText('すべて');
  const labels = await listbox.getByRole('option').allTextContents();
  const target = labels.indexOf('配信太郎');
  expect(target).toBeGreaterThan(0);
  for (const label of labels.slice(1, target + 1)) {
    await page.keyboard.press('ArrowDown');
    await expect(highlighted).toHaveText(label);
  }
  await page.keyboard.press('Enter');
  await expect(assigneeFilter(page)).toHaveText(/配信太郎/);
  await expect(rowOf(page, SEED_ITEM_TITLE)).toHaveCount(0);
  await expect(page.getByTestId('task-item-row')).toHaveCount(2);

  // 行を矢印キーで移動し、Enter で詳細を開く
  const rows = page.getByTestId('task-item-row');
  await rows.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(rows.first()).toBeFocused();
  await childRow.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/gantt\/list\?item=/);
  await expect(drawerOf(page).locator('#task-item-title')).toHaveValue(child);

  // 完了にすると、「完了を含める」を入れていなければ行が消える
  await setDrawerField(page, '状態', '完了');
  await expect(childRow).toHaveCount(0);
  await expect(parentRow).toBeVisible();
  await closeDrawer(page, /\/gantt\/list$/);

  // 「完了を含める」で完了のタスクも出て、緊急度に「完了」が出る
  await page.getByRole('switch', { name: '完了を含める' }).focus();
  await page.keyboard.press('Space');
  await expect(childRow.getByRole('cell').last()).toHaveText('完了');
  await expect(childRow).toHaveAttribute('aria-label', `${child}、完了、締切なし`);

  // 後片付け
  await deleteFromList(page, parentRow);
  await expect(childRow).toHaveCount(0);
});

test('所属者詳細の「担当中のタスク」と、担当者を指定して開く一覧（AC-26・AC-30）', async ({
  page,
  request,
}) => {
  // 件数を数えるので、同じ実行のリトライに残った 1 回目のタスクを先に消す
  await deleteE2ETaskItems(request);
  const stamp = Date.now();
  const parent = `E2E担当の親 ${stamp}`;
  const child = `E2E担当の子 ${stamp}`;
  const single = `E2E担当の完了 ${stamp}`;
  await signIn(page, 'taro@example.com');
  await page.goto('/gantt');
  await expect(page.getByTestId('gantt-chart')).toBeVisible({ timeout: 15000 });

  // 運営花子に、未完了の子タスク 1 件と、完了の単発タスク 1 件を担当させる
  await addItemAndOpen(page, parent);
  await addChildAndOpen(page, child);
  await setDrawerField(page, '担当者', '運営花子');
  await closeDrawer(page, /\/gantt$/);
  await addItemAndOpen(page, single);
  await setDrawerField(page, '担当者', '運営花子');
  await setDrawerField(page, '状態', '完了');
  await closeDrawer(page, /\/gantt$/);

  await page.goto('/team');
  await page.getByRole('link', { name: /運営花子/ }).click();
  await expect(page).toHaveURL(/\/team\/[^/?]+$/);
  const uid = defined(new URL(page.url()).pathname.split('/').pop());

  // 完了のタスクと「担当中の工程」は出ない
  await expect(page.getByRole('heading', { name: /^担当中のタスク\s*1$/ })).toBeVisible();
  await expect(page.getByText('担当中の工程')).toHaveCount(0);
  const assigned = page.getByTestId('assigned-task-items').getByRole('listitem');
  await expect(assigned).toHaveCount(1);
  await expect(assigned).toContainText(parent);
  await expect(assigned).toContainText(child);
  await expect(assigned).toContainText('未着手');
  await expect(page.getByText(single)).toHaveCount(0);

  // 行から一覧へ移り、そのタスクの詳細が開く
  await assigned.getByRole('link').click();
  await expect(page).toHaveURL(/\/gantt\/list\?item=/);
  await expect(drawerOf(page).locator('#task-item-title')).toHaveValue(child);

  // 担当者を指定して開くと、検索条件が開いていて、その所属者が入っている
  await page.goto(`/gantt/list?assignee=${uid}`);
  await expect(assigneeFilter(page)).toHaveText(/運営花子/);
  await expect(rowOf(page, child)).toBeVisible();
  await expect(page.getByTestId('task-item-row')).toHaveCount(1);

  // 後片付け
  await page.getByRole('button', { name: '条件を解除' }).click();
  await page.getByRole('switch', { name: '完了を含める' }).click();
  await deleteFromList(
    page,
    rowOf(page, parent).filter({ hasNot: page.getByTestId('task-item-root') })
  );
  await deleteFromList(page, rowOf(page, single));
});

test('ダッシュボードの「締切が近いタスク」から一覧へ移る（AC-34）', async ({ page }) => {
  await signIn(page, 'taro@example.com');
  await expect(page.getByRole('heading', { name: '締切が近いタスク' })).toBeVisible({
    timeout: 25000,
  });
  await expect(page.getByText('タスクボード')).toHaveCount(0);

  await page.locator('a[href="/gantt/list"]').click();
  await expect(page).toHaveURL(/\/gantt\/list$/);
  await expect(rowOf(page, SEED_ITEM_TITLE)).toBeVisible();

  // 締切の無い「シードのタスク」は、締切のある動画依頼のタスクに押し出されて出ないため、締切のあるシードの動画依頼のタスクで確かめる
  const videoTaskTitle = '動画依頼: 【テスト】新作ゲームを3人で初見プレイ';
  await page.goto('/dashboard');
  await page.getByTestId('upcoming-task-item').filter({ hasText: videoTaskTitle }).click();
  await expect(page).toHaveURL(/\/gantt\/list\?item=video_task_progress$/);
  await expect(drawerOf(page).locator('#task-item-title')).toHaveValue(videoTaskTitle);
});

test.describe('画面幅 767px', () => {
  test.use({ viewport: { width: 767, height: 900 } });

  test('表ではなく 1 タスク 1 行のリストで出る。絞り込んで 0 件なら「該当のタスクはありません」（AC-29 のリスト表示）', async ({
    page,
  }) => {
    await signIn(page, 'taro@example.com');
    await page.goto('/gantt/list');
    const list = page.getByTestId('task-item-list-mobile');
    await expect(list).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('task-item-list')).toBeHidden();

    // 項目はフォーカスでき、Enter で詳細が開く
    const entry = list.getByRole('button', { name: `${SEED_ITEM_TITLE}、未着手、締切なし` });
    await expect(entry).toContainText(SEED_ITEM_TITLE);
    await expect(entry).toContainText('未着手');
    await entry.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/gantt\/list\?item=item001$/);
    await closeDrawer(page, /\/gantt\/list$/);

    await openFilters(page);
    await page.getByRole('searchbox', { name: 'タイトル' }).fill(`該当なし ${Date.now()}`);
    await expect(page.getByText('該当のタスクはありません')).toBeVisible();
    await expect(list).toHaveCount(0);
  });
});
