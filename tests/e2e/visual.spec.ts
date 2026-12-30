/**
 * 各ページ表示確認テスト
 *
 * シードデータ（複数チーム・複数メンバー）が投入された状態で各ページが
 * 正しく表示されることを確認する。
 *
 * 実行前提:
 *   - Firebase Emulator (pnpm emulators) と開発サーバー (pnpm dev) が起動済み
 *   - node scripts/seed.mjs でシードデータ投入済み
 *
 * 実行方法:
 *   pnpm test:e2e --project=emulator tests/e2e/visual.spec.ts
 */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { signInWithEmulator } from '../helpers/auth';
import { setActiveTeam } from '../helpers/activeTeam';

const TEST_USER = {
  email: 'taro@example.com',
  password: 'password123',
};

/** /team?tab=team を開いた状態から、チームスイッチャーで別のチームへ切り替える */
async function switchToTeam(page: Page, targetTeamName: string, expectedTeamCode: string) {
  const info = page.getByRole('main').locator('dl');
  // 「無いこと」の確認はチームコードの描画前でも通る。今のチームのコードが出てから確かめる
  await expect(info.locator('div').filter({ hasText: 'チームコード' }).locator('dd')).toHaveText(
    /\S/
  );
  // 切替先が既にアクティブだと押しても再読み込みされず、下の待ちが終わらない。先に確かめる
  await expect(info.getByText(expectedTeamCode, { exact: true })).toHaveCount(0);
  await page.getByTestId('team-switcher').press('Enter');
  // 切替の完了後にページが再読み込みされる。チームコードは users/{uid} の購読で先に変わることがあるため、再読み込みの完了を待つ。
  // 初回の switchActiveTeam は Functions Emulator のワーカー起動で数秒かかるので、コードの表示（既定 5 秒）の待ちでは足りない
  const reloaded = page.waitForEvent('load');
  await page
    .getByRole('button', { name: new RegExp(targetTeamName) })
    .last()
    .click();
  await reloaded;
  await expect(info.getByText(expectedTeamCode, { exact: true })).toBeVisible();
}

// ── 各テストでサインイン（IndexedDB が browser context 間で共有されないため） ──
test.beforeEach(async ({ page, request }) => {
  // Firebase SDK が初期化・Emulator 接続される任意のページに移動
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  const uid = await signInWithEmulator(page, TEST_USER.email, TEST_USER.password);
  // 各テストは 6 人の配信チームαがアクティブな状態を前提にする。同じ実行の中で切替のテストが
  // 途中で止まっても他のテストの開始時に揃える（実行の開始時は emulator-setup が揃える）
  await setActiveTeam(request, uid, 'teamAlpha');
});

// ─── テストスイート ──────────────────────────────────────────
test.describe('各ページ表示確認 (シードデータ)', () => {
  // ── ダッシュボード ─────────────────────────────────────────
  test('ダッシュボードが表示される', async ({ page }) => {
    await page.goto('/dashboard');
    /* StatCard はチームデータ読み込み後に描画されるため、タイムアウトを長めに設定 */
    await expect(page.getByText('今月の配信数')).toBeVisible({ timeout: 25000 });
    // 欄の確認はチームメンバーカード内に限定する（他の欄に同じ表示名が出ても揺れないように）
    await expect(page.getByText('チームメンバー', { exact: true })).toBeVisible();
    const memberCard = page.getByTestId('dashboard-members');
    await expect(memberCard.locator('li')).toHaveText([
      /配信太郎/,
      /運営花子/,
      /マネージャー健太/,
      /ROM三郎/,
      /サポート里奈/,
    ]);
    await expect(memberCard.getByText('ROM美香')).toHaveCount(0);
    await expect(memberCard.getByText('他 1 人', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '締切が近いタスク' })).toBeVisible();
    await page.screenshot({ path: 'screenshots/dashboard.png', fullPage: true });
  });

  // ── スケジュール ───────────────────────────────────────────
  test('スケジュールが表示される', async ({ page }) => {
    await page.goto('/schedule');
    await page.waitForTimeout(3000);
    // ログインリダイレクトされていない ＝ 認証成功
    expect(page.url()).not.toContain('/login');
    await page.screenshot({ path: 'screenshots/schedule.png', fullPage: true });
  });

  test('Google カレンダーへの書き出しボタンが表示され、メンバーの予定・接続バナーは出ない', async ({
    page,
  }) => {
    await page.goto('/schedule');

    await expect(page.getByRole('button', { name: 'Google カレンダーに書き出す' })).toBeVisible();
    /* 未書き出しのチームでは最終書き出し日時を出さない */
    await expect(page.getByText('最終書き出し')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /メンバーの予定|メンバー表示中/ })).toHaveCount(
      0
    );
    await expect(page.getByText(/Googleカレンダーに接続|認証が切れています/)).toHaveCount(0);
  });

  // ── チーム管理 ─────────────────────────────────────────────
  test('チーム管理が表示される', async ({ page }) => {
    await page.goto('/team');
    await expect(page.getByText('配信太郎').first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('運営花子').first()).toBeVisible();
    await expect(page.getByText('サポート里奈').first()).toBeVisible();
    await page.screenshot({ path: 'screenshots/team.png', fullPage: true });
  });

  test('チームを切り替えるとチーム名とメンバー一覧が新チームへ更新される', async ({ page }) => {
    // 切替後の再読み込みでもコードを表示するタブのままにする
    await page.goto('/team?tab=team');
    await expect(page.getByRole('main').getByText('ALPHA001', { exact: true })).toBeVisible();

    await switchToTeam(page, '編集チームβ', 'BETA002');
    await switchToTeam(page, '配信チームα', 'ALPHA001');

    await expect(page.getByRole('main').getByText('配信チームα')).toBeVisible();
    await expect(page.getByText('ALPHA001')).toBeVisible();
    await expect(page.locator('text=BETA002')).toHaveCount(0);
    await page.getByRole('tab', { name: 'メンバー・スタッフ' }).click();
    await expect(page.getByText('マネージャー健太')).toBeVisible();
    await expect(page.getByText('ROM三郎')).toBeVisible();
  });

  // ── コラボ ────────────────────────────────────────────────
  test('コラボが表示される', async ({ page }) => {
    await page.goto('/collabs');
    await page.waitForTimeout(3000);
    expect(page.url()).not.toContain('/login');
    await page.screenshot({ path: 'screenshots/collabs.png', fullPage: true });
  });

  // ── 設定（カテゴリ設定） ──────────────────────────────────
  test('設定が表示される', async ({ page }) => {
    await page.goto('/settings/categories');
    await page.waitForTimeout(3000);
    expect(page.url()).not.toContain('/login');
    await page.screenshot({ path: 'screenshots/settings.png', fullPage: true });
  });
});
