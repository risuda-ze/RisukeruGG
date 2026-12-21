import { test, expect, type Page } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * /team のメンバー・スタッフタブで絞り込んで 0 件のときの文言（UI-043・TE-016）。
 * Emulator + シード（scripts/seed.mjs）が必要。データは読むだけで書き込まない。
 */

test.use({ viewport: { width: 1440, height: 900 } });

const EMPTY_TEXT = '該当のメンバー・スタッフはありません';
// シードで taro のチームにいる所属者（taro 以外の名前はサイドバー等に出ないため行の有無の判定に使う）
const SEED_MEMBER = '運営花子';

async function openMembers(page: Page) {
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, 'taro@example.com', 'password123');
  await page.goto('/team');
  await expect(page.getByRole('link', { name: SEED_MEMBER })).toBeVisible();
}

test('名前で絞り込んで 0 件なら「該当のメンバー・スタッフはありません」、空にすると戻る（AC-1・AC-3）', async ({
  page,
}) => {
  await openMembers(page);
  const search = page.getByLabel('メンバー・スタッフを絞り込み');

  await search.fill('存在しない名前zzz');
  await expect(page.getByText(EMPTY_TEXT)).toBeVisible();
  await expect(page.getByRole('link', { name: SEED_MEMBER })).toHaveCount(0);
  await expect(page.getByText('条件に合うメンバー・スタッフはいません')).toHaveCount(0);

  await search.fill('');
  await expect(page.getByRole('link', { name: SEED_MEMBER })).toBeVisible();
  await expect(page.getByText(EMPTY_TEXT)).toHaveCount(0);
});

test('誰も持たない担当分野だけを選ぶと「該当のメンバー・スタッフはありません」（AC-2）', async ({
  page,
}) => {
  await openMembers(page);
  // シードの担当分野は 出演・企画・編集・サムネ だけで、「その他」は誰も持たない
  await page
    .getByRole('group', { name: '担当分野で絞り込み' })
    .getByRole('button', { name: 'その他' })
    .click();

  await expect(page.getByText(EMPTY_TEXT)).toBeVisible();
  await expect(page.getByRole('link', { name: SEED_MEMBER })).toHaveCount(0);
});
