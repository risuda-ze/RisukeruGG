import { defined } from '../../helpers/defined';
import { test, expect, type Page } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * 進め方設定（/settings/playbooks）の主要経路（emulator プロジェクト専用）。
 * Emulator + シード（scripts/seed.mjs）が必要。シードのチームに進め方は無い前提で、
 * 作った進め方はテストの最後に削除する。
 */

test.use({ viewport: { width: 1440, height: 900 } });

/** この spec が作る進め方の名前の接頭辞（後片付けで、この spec が残したものだけを消す） */
const PREFIX = 'E2E進め方設定spec';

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

async function openPlaybooks(page: Page) {
  await page.goto('/settings/playbooks');
  await expect(page.getByText('親タスクと子タスクをまとめて作る型', { exact: false })).toBeVisible({
    timeout: 15000,
  });
}

/** 工程 1 件の進め方を作る */
async function createPlaybook(page: Page, name: string) {
  await page.getByRole('button', { name: '進め方を作る' }).first().click();
  await page.getByLabel('進め方の名前').fill(name);
  await page.getByRole('button', { name: '工程を追加' }).click();
  await page.getByPlaceholder('工程名（例: サムネ作成）').fill('サムネ作成');
  await page.getByRole('button', { name: '作成する' }).click();
  // 一覧は書き込みの確定前に出るため、保存が終わってフォームが閉じるまで待つ
  await expect(page.getByRole('heading', { name: '新しい進め方' })).toHaveCount(0);
}

const cardOf = (page: Page, name: string) =>
  page.getByRole('listitem').filter({ hasText: name }).first();

async function deletePlaybook(page: Page, name: string) {
  page.once('dialog', (d) => d.accept());
  await cardOf(page, name).getByRole('button', { name: '削除' }).click();
  await expect(page.getByText(name, { exact: true })).toHaveCount(0);
}

test('AC-32: 工程のある進め方が無いと、「タスクを追加」の進め方から生成に進め方設定へのリンクが出る', async ({
  page,
}) => {
  await signIn(page, 'taro@example.com');
  // 途中で落ちた回にこの spec が残した進め方を消す（シードのチームに進め方は無い）
  await openPlaybooks(page);
  await expect(
    page.getByText('進め方がまだありません').or(page.getByRole('button', { name: '編集' }).first())
  ).toBeVisible();
  const leftover = page.getByRole('heading', { name: new RegExp(`^${PREFIX}`) });
  while ((await leftover.count()) > 0) {
    await deletePlaybook(page, defined(await leftover.first().textContent()));
  }

  await page.goto('/gantt');
  await expect(page.getByTestId('gantt-chart')).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'タスクを追加' }).click();
  await page.getByRole('button', { name: '進め方から生成' }).click();
  const link = page.getByTestId('add-task-item').getByRole('link', { name: '進め方設定' });
  await expect(link).toHaveAttribute('href', '/settings/playbooks');
  await link.click();
  await expect(page).toHaveURL(/\/settings\/playbooks$/);
});

test('AC-27・AC-29: メンバーが進め方を作り、編集で版が上がり、削除で一覧から消える', async ({
  page,
}) => {
  const name = `${PREFIX}作成 ${Date.now()}`;
  await signIn(page, 'taro@example.com');
  await openPlaybooks(page);

  await createPlaybook(page, name);
  await expect(cardOf(page, name)).toContainText('v1');

  // 編集を開くと、外した項目の入力欄が無い（AC-29）
  await cardOf(page, name).getByRole('button', { name: '編集' }).click();
  const editor = page
    .locator('div')
    .filter({ has: page.getByRole('heading', { name: /を編集$/ }) })
    .filter({ has: page.getByLabel('進め方の名前') })
    .last();
  await editor.getByRole('button', { name: '詳細' }).click();
  for (const label of ['親の締切の何日前まで', '所要日数', '既定の担当', '既定のカテゴリ']) {
    await expect(editor.getByText(label, { exact: true })).toBeVisible();
  }
  for (const text of [
    '役割',
    '先行工程',
    '必要な情報',
    'リマインド',
    '知らせる',
    '飛ばせる工程',
    '見出し',
    '公開の',
  ]) {
    await expect(editor.getByText(text)).toHaveCount(0);
  }

  const renamed = `${name} 改`;
  await page.getByLabel('進め方の名前').fill(renamed);
  await page.getByRole('button', { name: '保存する（版を上げる）' }).click();
  await expect(page.getByRole('heading', { name: /を編集$/ })).toHaveCount(0);
  await expect(cardOf(page, renamed)).toContainText('v2');

  await deletePlaybook(page, renamed);
});

test('AC-28: スタッフは一覧を見られ、作成・編集・削除のボタンが出ない', async ({
  page,
  browser,
}) => {
  const name = `${PREFIX}閲覧 ${Date.now()}`;
  await signIn(page, 'taro@example.com');
  await openPlaybooks(page);
  await createPlaybook(page, name);
  await expect(cardOf(page, name)).toBeVisible();

  const staffContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const staff = await staffContext.newPage();
  await signIn(staff, 'kenta@example.com');
  await openPlaybooks(staff);
  await expect(cardOf(staff, name)).toContainText('サムネ作成');
  await expect(staff.getByRole('button', { name: '進め方を作る' })).toHaveCount(0);
  await expect(cardOf(staff, name).getByRole('button', { name: '編集' })).toHaveCount(0);
  await expect(cardOf(staff, name).getByRole('button', { name: '削除' })).toHaveCount(0);
  await staffContext.close();

  await deletePlaybook(page, name);
});

test('AC-31: サイドバーの「設定」とモバイルの「その他」ドロワーから進め方設定へ移る', async ({
  page,
}) => {
  await signIn(page, 'taro@example.com');
  await page.goto('/schedule');

  const sidebar = page.locator('aside');
  await sidebar.getByRole('button', { name: '設定', exact: true }).click();
  await sidebar.getByRole('link', { name: '進め方設定' }).click();
  await expect(page).toHaveURL(/\/settings\/playbooks$/);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/schedule');
  await page.getByRole('button', { name: 'その他のメニュー' }).click();
  await page.getByRole('link', { name: '進め方設定' }).click();
  await expect(page).toHaveURL(/\/settings\/playbooks$/);
});
