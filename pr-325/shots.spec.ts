import { test, expect, type Page } from '@playwright/test';
import { signInWithEmulator } from '../../tests/helpers/auth';

/* PR #325 一次レビューの変更前・変更後スクリーンショット。TAG=before|after。git 管理外。シードを変える */
const TAG = process.env.TAG ?? 'after';
const FS = 'http://localhost:8080/v1/projects/demo-risukeru/databases/(default)/documents/teams/teamAlpha/collabSessions';
const OWNER = { Authorization: 'Bearer owner' };
const DIR = 'review-artifacts/pr-325';
const shot = (page: Page, name: string) => page.screenshot({ path: `${DIR}/${name}-${TAG}.png` });
const DENIED = { status: 403, contentType: 'application/json', body: JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: 'permission denied' } }) };

async function login(page: Page, email: string, path = '/collabs') {
  await page.goto('/');
  await page.waitForFunction(() => (window as Window & { __firebaseEmulatorsConnected?: boolean }).__firebaseEmulatorsConnected === true, { timeout: 15000 });
  await signInWithEmulator(page, email, 'password123');
  await page.goto(path);
}
const board = (page: Page) => page.getByTestId('collab-board');
const modal = (page: Page) => page.getByTestId('collab-detail-modal');
async function openDetail(page: Page, title: string) {
  await page.getByTestId('collab-row').filter({ hasText: title }).first().getByTitle('詳細').click();
  await expect(modal(page)).toBeVisible();
}
async function getDoc(page: Page, id: string) {
  return (await (await page.request.get(`${FS}/${id}`, { headers: OWNER })).json()) as { fields: Record<string, any> };
}
const note = (s: string) => console.log(`[${TAG}] ${test.info().title}: ${s}`);

test('AC-1 スタッフ一覧 PC', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, 'kenta@example.com');
  await expect(board(page).getByText('回答つきコラボ調整').first()).toBeVisible({ timeout: 20000 });
  note(`削除ボタン数=${await board(page).locator('[title="削除"]').count()}`);
  await shot(page, 'ac1-staff-list-pc');
});

test('AC-1 スタッフ一覧 モバイル', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'kenta@example.com');
  await expect(board(page).getByText('回答つきコラボ調整').first()).toBeVisible({ timeout: 20000 });
  note(`削除ボタン数=${await board(page).locator('[title="削除"]').count()}`);
  await shot(page, 'ac1-staff-list-mobile');
});

test('AC-2 一覧の削除失敗（メンバー、cancelCollabSession を 403）', async ({ page }) => {
  await login(page, 'taro@example.com');
  await expect(board(page)).toBeVisible({ timeout: 20000 });
  await page.route('**/cancelCollabSession', (r) => r.fulfill(DENIED));
  page.on('dialog', (d) => d.accept());
  await page.getByTestId('collab-row').filter({ hasText: 'アニメ感想コラボ動画' }).first().getByTitle('削除').click();
  await page.waitForTimeout(1500); // 撮影用: トーストの表示を待つ（変更前は何も出ないため要素で待てない）
  note(`トースト=${await page.locator('[data-sonner-toast]').allInnerTexts()}`);
  await shot(page, 'ac2-list-delete-failed');
});

test('AC-3 詳細の削除失敗（cancelCollabSession を 403）', async ({ page }) => {
  await login(page, 'taro@example.com');
  await expect(board(page)).toBeVisible({ timeout: 20000 });
  await page.route('**/cancelCollabSession', (r) => r.fulfill(DENIED));
  page.on('dialog', (d) => d.accept());
  await openDetail(page, 'アニメ感想コラボ動画');
  await modal(page).locator('button').filter({ hasText: '削除' }).click();
  await page.waitForTimeout(1500); // 撮影用
  note(`alert=${await modal(page).getByRole('alert').allInnerTexts()}`);
  await shot(page, 'ac3-modal-delete-failed');
});

test('AC-3 /collabs/[id] のキャンセル失敗（cancelCollabSession を 403）', async ({ page }) => {
  await page.route('**/cancelCollabSession', (r) => r.fulfill(DENIED));
  page.on('dialog', (d) => d.accept());
  await login(page, 'taro@example.com', '/collabs/collab002');
  await page.getByRole('button', { name: 'キャンセル' }).click();
  await page.waitForTimeout(1500); // 撮影用
  note(`url=${page.url()} alert=${await page.getByRole('alert').allInnerTexts()}`);
  await shot(page, 'ac3-idpage-cancel-failed');
});

test('AC-4 開いた後に回答が届いてから候補日程を削除して保存', async ({ page }) => {
  await page.request.patch(`${FS}/collab001?updateMask.fieldPaths=expiresAt`, {
    headers: OWNER,
    data: { fields: { expiresAt: { timestampValue: '2027-01-01T00:00:00Z' } } },
  });
  await login(page, 'taro@example.com');
  await expect(board(page)).toBeVisible({ timeout: 20000 });
  await openDetail(page, 'ゲームコラボ企画');
  const res = await page.request.post('http://localhost:5001/demo-risukeru/asia-northeast1/respondToCollab', {
    data: { data: { teamId: 'teamAlpha', sessionId: 'collab001', respondentName: 'レビュー確認の回答者', dates: { '0': 'ok', '1': 'ng' } } },
  });
  expect(res.status()).toBe(200);
  await modal(page).getByTitle('削除').first().click();
  await modal(page).getByRole('button', { name: /保存/ }).click();
  await page.waitForTimeout(1500); // 撮影用
  const doc = await getDoc(page, 'collab001');
  note(`モーダル表示=${await modal(page).count()} 回答者キー=${Object.keys(doc.fields.participantResponses?.mapValue?.fields ?? {})}`);
  await shot(page, 'ac4-conflict');
});

test('AC-7 保存が済んで確定だけ失敗（confirmCollabDate を 500）', async ({ page }) => {
  await login(page, 'taro@example.com');
  await expect(board(page)).toBeVisible({ timeout: 20000 });
  await page.route('**/confirmCollabDate', (r) =>
    r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { status: 'INTERNAL', message: 'internal' } }) })
  );
  await openDetail(page, 'アニメ感想コラボ動画');
  await modal(page).getByRole('button', { name: /承諾/ }).first().click();
  await modal(page).getByRole('button', { name: /調整を確定/ }).click();
  await page.waitForTimeout(2000); // 撮影用
  note(
    `alert=${await modal(page).getByRole('alert').allInnerTexts()} 確定disabled=${await modal(page).getByRole('button', { name: /調整を確定/ }).isDisabled()} 保存disabled=${await modal(page).getByRole('button', { name: /保存/ }).isDisabled()}`
  );
  await shot(page, 'ac7-saved-confirm-failed');
});

/* 未処理の例外・コンソールエラーを記録する */
test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => console.log(`[${TAG}] pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') console.log(`[${TAG}] console.error: ${m.text().slice(0, 200)}`); });
});
