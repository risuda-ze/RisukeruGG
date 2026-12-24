import { defined } from '../../helpers/defined';
import { test, expect, type Page } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * ガントチャート(β) の主要経路（emulator プロジェクト専用）。
 * Emulator + シード（scripts/seed.mjs）が必要。メンバーのテストは自分で作ったタスクを最後に削除する。
 */

test.use({ viewport: { width: 1440, height: 900 } });

const SEED_ITEM_TITLE = 'シードのタスク';

async function openGanttAs(page: Page, email: string, path = '/gantt', chart = 'gantt-chart') {
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, email, 'password123');
  await page.goto(path);
  await expect(page.getByTestId(chart)).toBeVisible({ timeout: 15000 });
}

/** 単発タスクを作る（日時なし） */
async function addItem(page: Page, title: string) {
  await page.getByRole('button', { name: 'タスクを追加' }).click();
  await page.locator('#task-item-new-title').fill(title);
  await page.getByRole('button', { name: '追加する' }).click();
}

/** 開いているドロワーからタスクを削除する（配下も消える） */
async function deleteOpenItem(page: Page) {
  await page.getByTestId('task-item-drawer').getByRole('button', { name: 'タスクを削除' }).click();
  await page.getByRole('button', { name: '削除する' }).click();
  await expect(page).toHaveURL(/\/gantt$/);
}

/** PC の行で、first が second より上にあるか */
async function isAbove(page: Page, first: string, second: string) {
  const texts = await page.getByTestId('gantt-row').allTextContents();
  const a = texts.findIndex((t) => t.includes(first));
  const b = texts.findIndex((t) => t.includes(second));
  return a >= 0 && b >= 0 && a < b;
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

test('メンバー: 日時なしの子に日時を入れても、行が重複せず同じキーのエラーも出ない', async ({
  page,
}) => {
  const sameKeyErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && msg.text().includes('same key')) sameKeyErrors.push(msg.text());
  });
  const title = `E2E重複親 ${Date.now()}`;
  const childTitle = `E2E重複子 ${Date.now()}`;
  await openGanttAs(page, 'taro@example.com');

  // 親・子とも日時なしで作る
  await addItem(page, title);
  const row = rowOf(page, title);
  await row.click();
  const drawer = page.getByTestId('task-item-drawer');
  await drawer.getByRole('button', { name: '子タスクを追加' }).click();
  await page.locator('#task-item-new-title').fill(childTitle);
  await page.getByRole('button', { name: '追加する' }).click();
  await expect(drawer.getByTestId('task-item-children')).toContainText(childTitle);
  await drawer.getByRole('button', { name: '閉じる' }).click();
  await expect(page).toHaveURL(/\/gantt$/);

  // 子に終日で日時を入れる（親も自動で広がり、日時ありになる）
  const childRow = rowOf(page, childTitle);
  await childRow.click();
  await drawer.getByRole('switch', { name: '終日' }).click();
  await drawer.getByText('開始を選択').click();
  await page.getByTestId('mini-calendar').getByRole('button', { name: '15', exact: true }).click();
  await drawer.getByText('タスク詳細').click();
  await drawer.getByRole('button', { name: '日時を保存' }).click();
  const confirm = page.getByRole('dialog', { name: '日時の確認' });
  await expect(confirm).toContainText('親のタスクの日時も変更されます。');
  await confirm.getByRole('button', { name: 'OK' }).click();
  await expect(childRow.getByTestId('gantt-bar')).toBeVisible();
  await expect(row.getByTestId('gantt-bar')).toBeVisible();

  await expect(row).toHaveCount(1);
  await expect(childRow).toHaveCount(1);
  expect(sameKeyErrors).toEqual([]);

  // 後片付け
  await drawer.getByRole('button', { name: '閉じる' }).click();
  await row.click();
  await deleteOpenItem(page);
  await expect(row).toHaveCount(0);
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
  // スタッフのドロワーには「AIに相談」も出ない（briefs-to-task-items AC-42）
  for (const name of ['日時を保存', '子タスクを追加', 'タスクを削除', 'AIに相談']) {
    await expect(drawer.getByRole('button', { name })).toHaveCount(0);
  }
  await expect(drawer.getByRole('combobox')).toHaveCount(0);
  await expect(drawer.getByRole('textbox')).toHaveCount(0);
});

test('メンバー: 詳細の「AIに相談」で、タスクをピン留めした /chat へ移る（briefs-to-task-items AC-42）', async ({
  page,
}) => {
  await openGanttAs(page, 'taro@example.com');
  await rowOf(page, SEED_ITEM_TITLE).click();
  await page.getByTestId('task-item-drawer').getByRole('button', { name: 'AIに相談' }).click();
  await expect(page).toHaveURL(/\/chat$/);
  await expect(page.getByRole('button', { name: 'タスクのピン留めを解除' })).toBeVisible();
  await expect(page.getByText(SEED_ITEM_TITLE)).toBeVisible();

  // API へ渡すコンテキストの「対象タスク」を確かめる（AI は呼ばない）
  let context: { pinnedTask?: { title: string } } | null = null;
  await page.route('**/api/ai/chat', async (route) => {
    context = route.request().postDataJSON().context;
    await route.fulfill({ status: 200, contentType: 'text/plain', body: 'わかったよ' });
  });
  await page.locator('textarea').fill('このタスクの詳細を書いて');
  // タスクを読み終えるまで送信ボタンは押せない
  await expect(page.locator('button[type="submit"]')).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(page.getByText('わかったよ')).toBeVisible();
  expect(defined(context as { pinnedTask?: { title: string } } | null).pinnedTask?.title).toBe(
    SEED_ITEM_TITLE
  );
});

test('スタッフ: 自分が担当者で子を持たないタスクは、状態だけ変えられる（briefs-to-task-items AC-1・AC-3）', async ({
  page,
}) => {
  await openGanttAs(page, 'kenta@example.com');
  const drawer = page.getByTestId('task-item-drawer');

  // 担当していても、子を持つタスクには状態の入力欄が出ない（AC-3）
  await rowOf(page, 'シードのスタッフ担当の親タスク').click();
  await expect(drawer.getByTestId('task-item-children')).toContainText('シードの子タスク');
  await expect(drawer.getByRole('combobox')).toHaveCount(0);
  await drawer.getByRole('button', { name: '閉じる' }).click();
  await expect(page).toHaveURL(/\/gantt$/);

  // 子を持たない担当タスクは、状態の入力欄だけが出る（AC-1）
  await rowOf(page, 'シードのスタッフ担当タスク').click();
  await expect(drawer.getByTestId('task-item-readonly')).toContainText(
    'シードのスタッフ担当タスク'
  );
  const status = drawer.getByRole('combobox');
  await expect(status).toHaveCount(1);
  await expect(status).toHaveAccessibleName('状態');
  await expect(status).toHaveText(/未着手/);
  await expect(drawer.getByRole('textbox')).toHaveCount(0);
  for (const name of ['日時を保存', '子タスクを追加', 'タスクを削除']) {
    await expect(drawer.getByRole('button', { name })).toHaveCount(0);
  }

  // 状態を変えると保存され、本人の操作として記録される
  await status.click();
  await page.getByRole('option', { name: '進行中' }).click();
  await expect(status).toHaveText(/進行中/);
  await expect(drawer.getByTestId('task-item-events').locator('li').first()).toHaveText(
    /マネージャー健太: 状態を「進行中」に変更/
  );
  await expect(drawer.getByRole('alert')).toHaveCount(0);

  // 後片付け（シードの状態に戻す）
  await status.click();
  await page.getByRole('option', { name: '未着手' }).click();
  await expect(status).toHaveText(/未着手/);
  await expect(drawer.getByTestId('task-item-events').locator('li').first()).toHaveText(
    /状態を「未着手」に変更/
  );
});

test('メンバー: 並び順で並び替え、タイトルと担当者で検索する（AC-39・AC-40・AC-41）', async ({
  page,
}) => {
  const stamp = Date.now();
  const undated = `E2E並び A ${stamp}`;
  const dated = `E2E並び B ${stamp}`;
  const childTitle = `E2E検索の子 ${stamp}`;
  await openGanttAs(page, 'taro@example.com');
  await addItem(page, undated);
  await expect(rowOf(page, undated)).toBeVisible();
  await addItem(page, dated);
  const datedRow = rowOf(page, dated);
  await expect(datedRow).toBeVisible();

  // dated に日時・担当者・子を付ける
  await datedRow.click();
  const drawer = page.getByTestId('task-item-drawer');
  await drawer.getByRole('switch', { name: '終日' }).click();
  await drawer.getByText('開始を選択').click();
  await page.getByTestId('mini-calendar').getByRole('button', { name: '15', exact: true }).click();
  await drawer.getByText('タスク詳細').click();
  await drawer.getByRole('button', { name: '日時を保存' }).click();
  await expect(datedRow.getByTestId('gantt-bar')).toBeVisible();
  await drawer.getByRole('combobox', { name: '担当者' }).click();
  await page.getByRole('option', { name: '配信太郎' }).click();
  await expect(drawer.getByRole('combobox', { name: '担当者' })).toHaveText(/配信太郎/);
  await drawer.getByRole('button', { name: '子タスクを追加' }).click();
  await page.locator('#task-item-new-title').fill(childTitle);
  await page.getByRole('button', { name: '追加する' }).click();
  await expect(drawer.getByTestId('task-item-children')).toContainText(childTitle);
  await drawer.getByRole('button', { name: '閉じる' }).click();
  await expect(page).toHaveURL(/\/gantt$/);

  // 初期は開始日の早い順で、日時がないタスクは末尾（AC-34）
  await expect.poll(() => isAbove(page, dated, undated)).toBe(true);

  // 並び順は検索条件の中。締切は昇順でも降順でも、日時がないタスクは末尾（AC-39）
  await page.getByRole('button', { name: '検索条件' }).click();
  const sortBy = async (label: string) => {
    await page.getByRole('combobox', { name: '並び順' }).click();
    await page.getByRole('option', { name: label }).click();
  };
  await sortBy('締切の早い順');
  await expect.poll(() => isAbove(page, dated, undated)).toBe(true);
  await sortBy('締切の遅い順');
  await expect.poll(() => isAbove(page, dated, undated)).toBe(true);

  // タイトル: 昇順 → 降順。子は親の下のまま
  await sortBy('タイトルの昇順');
  await expect.poll(() => isAbove(page, undated, dated)).toBe(true);
  await sortBy('タイトルの降順');
  await expect.poll(() => isAbove(page, dated, undated)).toBe(true);
  await expect.poll(() => isAbove(page, dated, childTitle)).toBe(true);

  // 子だけ一致: 親と一致した子だけ残る（AC-40）
  const titleSearch = page.getByRole('searchbox', { name: 'タイトル' });
  await titleSearch.fill(childTitle);
  await expect(rowOf(page, childTitle)).toBeVisible();
  await expect(datedRow).toBeVisible();
  await expect(rowOf(page, undated)).toHaveCount(0);
  await expect(rowOf(page, SEED_ITEM_TITLE)).toHaveCount(0);

  // 親が一致: 子も残る
  await titleSearch.fill(dated);
  await expect(datedRow).toBeVisible();
  await expect(rowOf(page, childTitle)).toBeVisible();

  // タイトルと担当者は AND（AC-41）
  await titleSearch.fill(`E2E並び`);
  await expect(rowOf(page, undated)).toBeVisible();
  const assigneeFilter = page.getByRole('combobox', { name: '担当者' });
  await assigneeFilter.click();
  await page.getByRole('option', { name: '配信太郎' }).click();
  await expect(datedRow).toBeVisible();
  await expect(rowOf(page, undated)).toHaveCount(0);
  await titleSearch.fill(undated);
  await expect(page.getByTestId('gantt-chart')).toContainText('該当のタスクはありません');

  // 後片付け
  await titleSearch.fill('');
  await assigneeFilter.click();
  await page.getByRole('option', { name: 'すべて' }).click();
  await datedRow.click();
  await deleteOpenItem(page);
  await rowOf(page, undated).click();
  await deleteOpenItem(page);
  await expect(rowOf(page, undated)).toHaveCount(0);
});

test.describe('モバイル幅', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  const columnOf = (page: Page, title: string) =>
    page.getByTestId('gantt-mobile-column').filter({ hasText: title });

  test('β は「ガント」「一覧」の切り替えと同じ行のバッジだけで、説明文は出さない', async ({
    page,
  }) => {
    await openGanttAs(page, 'taro@example.com', '/gantt', 'gantt-mobile');
    const tabs = page.getByRole('navigation', { name: '表示の切り替え' });
    const badge = tabs.locator('..').getByText('β', { exact: true });
    await expect(badge).toBeVisible();
    const tabsBox = await tabs.boundingBox();
    const badgeBox = await badge.boundingBox();
    // 切り替えの下の行に落ちず、同じ行に並ぶ
    expect(defined(badgeBox).y).toBeLessThan(defined(tabsBox).y + defined(tabsBox).height);
    await expect(page.getByText('ここで作ったタスクだけが表示されます')).toHaveCount(0);
  });

  test('メンバー: 縦が日付・横がタスクで出て、見出しで詳細と子の列の開閉ができる（AC-45）', async ({
    page,
  }) => {
    const title = `E2Eモバイル親 ${Date.now()}`;
    const childTitle = `E2Eモバイル子 ${Date.now()}`;
    await openGanttAs(page, 'taro@example.com', '/gantt', 'gantt-mobile');
    await expect(page.getByTestId('gantt-chart')).toBeHidden();
    await expect(page.getByTestId('gantt-mobile-today-line')).toBeAttached();

    // 列の見出しにタイトルと状態名が文字で出る
    await addItem(page, title);
    const column = columnOf(page, title);
    await expect(column).toContainText('未着手');

    // 見出しのタップで詳細が開く
    await column.getByRole('button').first().click();
    await expect(page).toHaveURL(/\/gantt\?item=/);
    const drawer = page.getByTestId('task-item-drawer');
    await drawer.getByRole('button', { name: '子タスクを追加' }).click();
    await page.locator('#task-item-new-title').fill(childTitle);
    await page.getByRole('button', { name: '追加する' }).click();
    await expect(drawer.getByTestId('task-item-children')).toContainText(childTitle);
    await drawer.getByRole('button', { name: '閉じる' }).click();
    await expect(page).toHaveURL(/\/gantt$/);

    // 子の列は親の列の右に並ぶ
    const childColumn = columnOf(page, childTitle);
    await childColumn.scrollIntoViewIfNeeded();
    const parentBox = await column.boundingBox();
    const childBox = await childColumn.boundingBox();
    expect(defined(childBox).x).toBeGreaterThan(defined(parentBox).x);
    expect(defined(childBox).width).toBe(defined(parentBox).width);

    // 親の見出しで子の列を開閉する
    await column.getByRole('button', { name: `${title}の子タスクを閉じる` }).click();
    await expect(childColumn).toHaveCount(0);
    await column.getByRole('button', { name: `${title}の子タスクを開く` }).click();
    await expect(childColumn).toBeVisible();

    // 後片付け
    await column.getByRole('button').first().click();
    await deleteOpenItem(page);
    await expect(column).toHaveCount(0);
  });
});

test.describe('ブラウザの時刻帯が UTC', () => {
  test.use({ timezoneId: 'UTC' });

  test('メンバー: 終日で開始だけ 15 日を選ぶと、表示も入力欄も JST の 15 日になる', async ({
    page,
  }) => {
    const title = `E2E UTC ${Date.now()}`;
    await openGanttAs(page, 'taro@example.com');
    await addItem(page, title);
    const row = rowOf(page, title);
    await row.click();
    const drawer = page.getByTestId('task-item-drawer');
    await drawer.getByRole('switch', { name: '終日' }).click();
    await drawer.getByText('開始を選択').click();
    await page
      .getByTestId('mini-calendar')
      .getByRole('button', { name: '15', exact: true })
      .click();
    await drawer.getByText('タスク詳細').click();
    await drawer.getByRole('button', { name: '日時を保存' }).click();
    // 終わりが 1 日後（16 日）にならない
    await expect(row.getByTestId('gantt-bar')).toHaveAttribute(
      'aria-label',
      new RegExp(`^${title}、未着手、\\d{4}/\\d{1,2}/15〜\\d{4}/\\d{1,2}/15$`)
    );

    // 開き直しても、開始・締切の入力欄は 15 日
    await drawer.getByRole('button', { name: '閉じる' }).click();
    await row.click();
    await expect(drawer.getByText(/^\d{4}\/\d{1,2}\/15（.）$/)).toHaveCount(2);

    await deleteOpenItem(page);
  });
});
