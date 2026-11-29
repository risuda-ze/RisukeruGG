import { test, expect, type Page } from '@playwright/test';
import { signInWithEmulator } from '../../tests/helpers/auth';

/* PR #325 の手動確認（AC-4・AC-7・AC-9・AC-3）。git 管理外 */
const FS = 'http://localhost:8080/v1/projects/demo-risukeru/databases/(default)/documents/teams/teamAlpha/collabSessions';
const OWNER = { Authorization: 'Bearer owner' };
const SHOT = 'review-artifacts/pr-325';

async function login(page: Page, email: string) {
  await page.goto('/');
  await page.waitForFunction(() => (window as Window & { __firebaseEmulatorsConnected?: boolean }).__firebaseEmulatorsConnected === true, { timeout: 15000 });
  await signInWithEmulator(page, email, 'password123');
  await page.goto('/collabs');
  await expect(page.getByTestId('collab-board')).toBeVisible({ timeout: 20000 });
}
const modal = (page: Page) => page.getByTestId('collab-detail-modal');
async function openDetail(page: Page, title: string) {
  await page.getByTestId('collab-row').filter({ hasText: title }).first().getByTitle('詳細').click();
  await expect(modal(page)).toBeVisible();
}
async function getDoc(page: Page, id: string) {
  return (await (await page.request.get(`${FS}/${id}`, { headers: OWNER })).json()) as { fields: Record<string, any> };
}

test('AC-4: 開いた後に回答が届いたら、候補日程を削除した保存は競合で止まり、回答は残る', async ({ page }) => {
  // 回答を受け付けられるよう collab001 の期限を延ばす
  await page.request.patch(`${FS}/collab001?updateMask.fieldPaths=expiresAt`, {
    headers: OWNER,
    data: { fields: { expiresAt: { timestampValue: '2027-01-01T00:00:00Z' } } },
  });
  await login(page, 'taro@example.com');
  await openDetail(page, 'ゲームコラボ企画');
  // 開いている間に外部の回答者が公開フォーム相当の callable で回答する
  const res = await page.request.post('http://localhost:5001/demo-risukeru/asia-northeast1/respondToCollab', {
    data: { data: { teamId: 'teamAlpha', sessionId: 'collab001', respondentName: '手動確認の回答者', dates: { '0': 'ok', '1': 'ng' } } },
  });
  expect(res.status(), await res.text()).toBe(200);
  // 候補日程を 1 件削除して保存
  await modal(page).getByTitle('削除').first().click();
  await modal(page).getByRole('button', { name: /保存/ }).click();
  await expect(modal(page).getByRole('alert')).toHaveText('開いている間にこのコラボが更新されました。開き直してから編集してください');
  await page.screenshot({ path: `${SHOT}/ac4-conflict.png` });
  const doc = await getDoc(page, 'collab001');
  expect(Object.keys(doc.fields.participantResponses.mapValue.fields)).toContain('手動確認の回答者');
  // 開き直せば保存できる
  await page.keyboard.press('Escape');
  await expect(modal(page)).toHaveCount(0);
  await openDetail(page, 'ゲームコラボ企画');
  const before = (await getDoc(page, 'collab001')).fields.proposedDates.arrayValue.values.length;
  await modal(page).getByTitle('削除').first().click();
  await modal(page).getByRole('button', { name: /保存/ }).click();
  await expect(modal(page)).toHaveCount(0);
  const after = await getDoc(page, 'collab001');
  expect(after.fields.proposedDates.arrayValue.values.length).toBe(before - 1);
  expect(Object.keys(after.fields.participantResponses.mapValue.fields)).toContain('手動確認の回答者');
});

test('AC-9: updatedAt の無い collab006 は候補日程を変える保存ができる', async ({ page }) => {
  const doc = await getDoc(page, 'collab006');
  expect(doc.fields.updatedAt).toBeUndefined();
  await login(page, 'taro@example.com');
  await openDetail(page, '回答つきコラボ調整');
  await modal(page).getByTitle('削除').first().click();
  await modal(page).getByRole('button', { name: /保存/ }).click();
  await expect(modal(page)).toHaveCount(0);
  const after = await getDoc(page, 'collab006');
  expect(after.fields.proposedDates.arrayValue.values).toHaveLength(1);
});

test('AC-7: 保存が済んで確定だけ失敗したら保存済みと出て止まり、開き直すと確定できる', async ({ page }) => {
  await login(page, 'taro@example.com');
  await page.route('**/confirmCollabDate', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { status: 'INTERNAL', message: 'internal' } }) })
  );
  await openDetail(page, 'アニメ感想コラボ動画');
  await modal(page).getByRole('button', { name: /承諾/ }).first().click();
  await modal(page).getByRole('button', { name: /調整を確定/ }).click();
  await expect(modal(page).getByRole('alert')).toContainText('変更は保存しました');
  await expect(modal(page).getByRole('button', { name: /調整を確定/ })).toBeDisabled();
  await expect(modal(page).getByRole('button', { name: /保存/ })).toBeDisabled();
  await page.screenshot({ path: `${SHOT}/ac7-saved-confirm-failed.png` });
  await page.unroute('**/confirmCollabDate');
  await page.keyboard.press('Escape');
  await openDetail(page, 'アニメ感想コラボ動画');
  await modal(page).getByRole('button', { name: /承諾/ }).first().click();
  await modal(page).getByRole('button', { name: /調整を確定/ }).click();
  await expect(modal(page)).toHaveCount(0, { timeout: 20000 });
  expect((await getDoc(page, 'collab002')).fields.status.stringValue).toBe('confirmed');
});

test('AC-1・AC-2 画面: スタッフの一覧に削除ボタンが無い', async ({ page }) => {
  await login(page, 'kenta@example.com');
  await expect(page.getByTestId('collab-board').locator('[title="削除"]')).toHaveCount(0);
  await page.screenshot({ path: `${SHOT}/ac1-staff-list.png` });
});
