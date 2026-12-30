import { test, expect, type Page } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * コラボ調整機能 UIリデザイン E2E テスト（emulator プロジェクト専用）
 * spec.md 受け入れ基準 SC-001〜SC-013 に対応
 *
 * 実行前提: Firebase Emulator 起動済み + node scripts/seed.mjs でシード投入済み
 * 実行方法: pnpm test:e2e:emulator tests/e2e/collabs/collab-ui-redesign.spec.ts
 * SC-001〜SC-008 は taro（シードの調整中・予定確定のコラボがあるチーム）でサインインして実行する。
 */

const PASSWORD = 'password123';
const MOBILE_VIEWPORT = { width: 390, height: 844 };
const PC_VIEWPORT = { width: 1440, height: 900 };

const board = (page: Page) => page.getByTestId('collab-board');
const rows = (page: Page) => page.getByTestId('collab-row');
const zoneRows = (page: Page, zone: 'adjust' | 'fixed') =>
  page.locator(`[data-testid="collab-zone"][data-zone="${zone}"]`).getByTestId('collab-row');
const modal = (page: Page) => page.getByTestId('collab-detail-modal');

/** Emulator のユーザーでサインインする */
async function signIn(page: Page, email: string) {
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, email, PASSWORD);
}

/** /collabs を開き、コラボ画面の表示を待つ */
async function gotoCollabs(page: Page) {
  await page.goto('/collabs');
  await expect(board(page)).toBeVisible({ timeout: 15000 });
}

const partnerInput = (page: Page) => modal(page).getByLabel('コラボ相手名', { exact: true });
const daysSelect = (page: Page) =>
  modal(page).getByLabel('有効期限（作成からの日数）', { exact: true });

/** 新規作成モーダルを開き、タイトル・外部参加者・候補日程 1 件を入れる */
async function fillCollabForm(page: Page, title: string) {
  await page.getByRole('button', { name: 'コラボ調整開始' }).click();
  await expect(modal(page)).toBeVisible({ timeout: 5000 });

  await page.locator('input[placeholder*="タイトル"]').fill(title);

  // 参加者追加（外部参加者）
  await page.locator('input[placeholder*="外部参加者"]').fill('テスト参加者');
  await page.getByRole('button', { name: '追加', exact: true }).first().click();

  // 候補日程追加（MiniCalendar の確定日時テキストボックスへ直接入力）
  await page.getByRole('button', { name: '別の日程を提案する' }).click();
  // MiniCalendar は DateField のトリガーを開くまで DOM に出ない
  await page.getByText('日付を選択', { exact: true }).click();
  const dateReadout = page.getByTestId('mini-calendar').locator('input[type="text"]');
  await dateReadout.fill('2099/12/31 10:00');
  await dateReadout.press('Enter');
  // ポップアップは外側クリックかトリガーの再クリックでしか閉じない。確定した日時が出たトリガーを押して閉じる
  await page.getByText('2099/12/31（木） 10:00', { exact: true }).click();
  await expect(page.getByTestId('mini-calendar')).toHaveCount(0);
  await page.getByRole('button', { name: '追加', exact: true }).last().click();
}

/** 新規作成モーダルからコラボを 1 件作成する */
async function createCollab(page: Page, title: string) {
  await fillCollabForm(page, title);
  await partnerInput(page).fill('テスト相手');
  await page.getByRole('button', { name: '新規追加' }).click();
  await expect(modal(page)).not.toBeVisible({ timeout: 10000 });
}

/** 実行ごとに一意なタイトル（Emulator のデータは実行をまたいで残るため） */
const uniqueTitle = (prefix: string) => `${prefix} ${Date.now()}`;

test.describe('SC-001〜SC-008: taro でサインイン', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, 'taro@example.com');
  });

  test.describe('SC-001〜SC-004: US1 コラボ一覧の閲覧', () => {
    /* SC-001: /collabs にアクセスしてコラボ一覧が表示される */
    test('SC-001: コラボ画面が表示される', async ({ page }) => {
      await page.setViewportSize(PC_VIEWPORT);
      await gotoCollabs(page);
    });

    /* SC-002: 調整中ゾーンと予定確定ゾーンの2ゾーンが表示される（PC） */
    test('SC-002: PCで2ゾーン表示される', async ({ page }) => {
      await page.setViewportSize(PC_VIEWPORT);
      await gotoCollabs(page);
      await expect(page.getByTestId('collab-zone')).toHaveCount(2);
    });

    /* SC-003: モバイルでピルタブが表示される */
    test('SC-003: モバイルでピルタブが表示される', async ({ page }) => {
      await page.setViewportSize(MOBILE_VIEWPORT);
      await gotoCollabs(page);
      await expect(page.getByTestId('collab-zone-tabs')).toBeVisible();
    });

    /* SC-004: 横長カードにタイトル・バッジが表示される（シードに調整中のコラボがある） */
    test('SC-004: 横長カードの構成要素確認', async ({ page }) => {
      await page.setViewportSize(PC_VIEWPORT);
      await gotoCollabs(page);
      const firstRow = rows(page).first();
      await expect(firstRow.getByTestId('collab-row-title')).toBeVisible();
      await expect(firstRow.locator('[data-slot="badge"]')).toBeVisible();
    });
  });

  test.describe('SC-006〜SC-007: US2 新規コラボ作成', () => {
    /* SC-006: バリデーションエラーが表示される */
    test('SC-006: 必須項目未入力時にバリデーションエラー', async ({ page }) => {
      await page.setViewportSize(PC_VIEWPORT);
      await gotoCollabs(page);
      await page.getByRole('button', { name: 'コラボ調整開始' }).click();
      await expect(modal(page)).toBeVisible({ timeout: 5000 });
      // 「新規追加」ボタンをクリック（未入力のまま）
      await page.getByRole('button', { name: '新規追加' }).click();
      await expect(page.getByText('タイトルを入力してください')).toBeVisible();
    });

    /* SC-007: 必須項目入力後に保存して一覧（調整中ゾーン）に反映される */
    test('SC-007: 正常な新規作成フロー', async ({ page }) => {
      await page.setViewportSize(PC_VIEWPORT);
      await gotoCollabs(page);
      const title = uniqueTitle('E2E新規作成');
      await createCollab(page, title);
      await expect(zoneRows(page, 'adjust').filter({ hasText: title })).toHaveCount(1);
    });
  });

  test.describe('コラボ相手名と有効期限（CO-001・CO-036）', () => {
    test('AC-1: 新規作成フォームに相手名（必須）と有効期限（初期値 30 日）が出る', async ({
      page,
    }) => {
      await page.setViewportSize(PC_VIEWPORT);
      await gotoCollabs(page);
      await page.getByRole('button', { name: 'コラボ調整開始' }).click();

      await expect(partnerInput(page)).toHaveValue('');
      await expect(modal(page).getByText('必須', { exact: true })).toBeVisible();
      await expect(daysSelect(page)).toHaveValue('30');
      await expect(daysSelect(page).locator('option')).toHaveText(
        Array.from({ length: 30 }, (_, i) => `${i + 1}日`)
      );
    });

    test('AC-2: 相手名が空・空白だけなら作成しない', async ({ page }) => {
      await page.setViewportSize(PC_VIEWPORT);
      await gotoCollabs(page);
      const title = uniqueTitle('E2E相手名なし');
      await fillCollabForm(page, title);

      for (const name of ['', ' 　']) {
        await partnerInput(page).fill(name);
        await page.getByRole('button', { name: '新規追加' }).click();
        await expect(modal(page).getByText('コラボ相手名を入力してください')).toBeVisible();
        await expect(modal(page).getByRole('heading', { level: 2 })).toHaveText(title);
      }
      await modal(page).getByRole('button', { name: '閉じる' }).click();
      await expect(rows(page).filter({ hasText: title })).toHaveCount(0);
    });

    test('AC-3: 入れた相手名と有効期限が、一覧とコピーのフォームに出る', async ({ page }) => {
      await page.setViewportSize(PC_VIEWPORT);
      await gotoCollabs(page);
      const title = uniqueTitle('E2E相手名');
      await fillCollabForm(page, title);
      await partnerInput(page).fill('テスト相手');
      await daysSelect(page).selectOption('7');
      await page.getByRole('button', { name: '新規追加' }).click();
      await expect(modal(page)).not.toBeVisible({ timeout: 10000 });

      const adjustRow = zoneRows(page, 'adjust').filter({ hasText: title });
      await expect(adjustRow).toContainText('テスト相手');
      await adjustRow.getByRole('button', { name: '詳細' }).click();
      await modal(page).getByRole('button', { name: '承諾' }).click();
      await modal(page).getByRole('button', { name: '調整を確定' }).click();
      await expect(modal(page)).not.toBeVisible({ timeout: 10000 });

      const fixedRow = zoneRows(page, 'fixed').filter({ hasText: title });
      await fixedRow.getByRole('button', { name: '詳細' }).click();
      await modal(page).getByRole('button', { name: 'コピーして新規作成' }).click();
      await expect(partnerInput(page)).toHaveValue('テスト相手');
      await expect(daysSelect(page)).toHaveValue('7');
    });

    test('AC-5: 既存のコラボの詳細画面に入力欄が無い', async ({ page }) => {
      await page.setViewportSize(PC_VIEWPORT);
      await gotoCollabs(page);
      await rows(page).first().click();
      await expect(modal(page)).toBeVisible();
      await expect(partnerInput(page)).toHaveCount(0);
      await expect(daysSelect(page)).toHaveCount(0);
    });
  });

  test.describe('SC-008: US3 ステータス変更→ゾーン移動', () => {
    test('SC-008: コラボ詳細で調整を確定すると予定確定ゾーンへ移る', async ({ page }) => {
      await page.setViewportSize(PC_VIEWPORT);
      await gotoCollabs(page);
      // シードを変えないよう、このテストで作ったコラボを確定する
      const title = uniqueTitle('E2E確定');
      await createCollab(page, title);
      const adjustRow = zoneRows(page, 'adjust').filter({ hasText: title });
      await adjustRow.getByRole('button', { name: '詳細' }).click();
      await expect(modal(page).getByRole('heading', { level: 2 })).toHaveText(title);

      await modal(page).getByRole('button', { name: '承諾' }).click();
      await modal(page).getByRole('button', { name: '調整を確定' }).click();
      await expect(modal(page)).not.toBeVisible({ timeout: 10000 });

      await expect(zoneRows(page, 'fixed').filter({ hasText: title })).toHaveCount(1);
      await expect(adjustRow).toHaveCount(0);
    });
  });
});

/**
 * コラボ詳細の「回答」の欄（CO-029 / CO-030）。
 * シード（scripts/seed.mjs）の collab006「回答つきコラボ調整」を使う。データは変更しない。
 */
test.describe('SC-013: コラボ詳細の「回答」の欄', () => {
  const SEEDED_TITLE = '回答つきコラボ調整';

  for (const user of [
    { role: 'メンバー', email: 'taro@example.com' },
    { role: 'スタッフ', email: 'kenta@example.com' },
  ]) {
    test(`SC-013: ${user.role}のコラボ詳細にコメントの入力欄が無く、回答者ごとの回答と回答コメントが出る`, async ({
      page,
    }) => {
      await page.setViewportSize(PC_VIEWPORT);
      await signIn(page, user.email);
      await page.goto('/collabs');

      await rows(page).filter({ hasText: SEEDED_TITLE }).first().click();
      await expect(modal(page)).toBeVisible({ timeout: 10000 });

      // コメント欄（見出し・入力欄・送信・返信）が無い
      await expect(modal(page).getByText('コメント / メモ')).toHaveCount(0);
      await expect(modal(page).locator('textarea[placeholder*="メモ"]')).toHaveCount(0);
      await expect(modal(page).getByRole('button', { name: '送信' })).toHaveCount(0);
      await expect(modal(page).getByRole('button', { name: '返信' })).toHaveCount(0);

      // 「回答」の欄: 回答者ごとに 1 行、回答者名の昇順
      const responseRows = modal(page)
        .getByTestId('collab-responses')
        .getByTestId('collab-response-row');
      await expect(responseRows).toHaveCount(2);

      // 回答コメントあり: 候補日程は日時の昇順（6/24 が NG、6/25 が OK）。同じ本文の 2 件もそのまま出る
      const withComments = responseRows.nth(0);
      await expect(withComments).toContainText('ゲスト歌い手G');
      await expect(withComments.getByRole('listitem').nth(0)).toContainText('NG');
      await expect(withComments.getByRole('listitem').nth(1)).toContainText('OK');
      await expect(withComments.getByTestId('collab-response-comment')).toHaveText([
        /マイクは持参します/,
        /21時半からなら参加できます/,
        /21時半からなら参加できます/,
      ]);

      // 回答コメントなし: 回答だけ（未定と、ok / ng / pending 以外の「—」）
      const withoutComments = responseRows.nth(1);
      await expect(withoutComments).toContainText('飛び入りH');
      await expect(withoutComments.getByRole('listitem').nth(0)).toContainText('未定');
      await expect(withoutComments.getByRole('listitem').nth(1)).toContainText('—');
      await expect(withoutComments.getByTestId('collab-response-comment')).toHaveCount(0);

      // チーム内から投稿された既存のコメントは表示しない
      await expect(modal(page).getByText('チーム内から投稿した既存のコメント')).toHaveCount(0);
    });
  }
});
