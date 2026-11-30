import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * アカウント削除の確認ダイアログは、自分が最後のメンバーで、ほかに所属者がいるチームを
 * アクティブかどうかを問わずすべて出し、全チーム分の指名を送る（TE-010-3）。
 *
 * 実行前提: Firebase Emulator が起動済み（pnpm emulators）、node scripts/seed.mjs でシード投入済み。
 * deleteAccount の呼び出しは横取りして成功を返すため、アカウントは削除しない。
 * teamBeta のサポート里奈のロールは一時的に staff にし、最後に member へ戻す。
 */

const PASSWORD = 'password123';
const FIRESTORE = 'http://localhost:8080/v1/projects/demo-risukeru/databases/(default)/documents';
const OWNER = { Authorization: 'Bearer owner' };

test.use({ viewport: { width: 1440, height: 900 } });

/** チームの所属者の uid を表示名から引く（Emulator は Bearer owner でルールを迂回できる） */
async function uidOf(request: APIRequestContext, teamId: string, displayName: string) {
  const res: {
    documents: { name: string; fields: { displayName: { stringValue: string } } }[];
  } = await (await request.get(`${FIRESTORE}/teams/${teamId}/members`, { headers: OWNER })).json();
  const uid = res.documents
    .find((d) => d.fields.displayName.stringValue === displayName)
    ?.name.split('/')
    .pop();
  expect(uid).toBeTruthy();
  return uid!;
}

async function setRole(request: APIRequestContext, teamId: string, uid: string, role: string) {
  const url = `${FIRESTORE}/teams/${teamId}/members/${uid}?updateMask.fieldPaths=role`;
  const res = await request.patch(url, {
    headers: OWNER,
    data: { fields: { role: { stringValue: role } } },
  });
  expect(res.ok()).toBe(true);
}

/** ログインしてアカウントタブを開き、deleteAccount に送る内容を記録する（呼び出しは成功を返す） */
async function openAccountTab(page: Page, email: string) {
  const sent: unknown[] = [];
  await page.route('**/deleteAccount', async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ json: { result: { success: true } } });
  });
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, email, PASSWORD);
  await page.goto('/settings/profile');
  await page.getByRole('button', { name: 'アカウント', exact: true }).click();
  return sent;
}

test('アクティブでないチームで最後のメンバーなら、そのチームの指名欄を出して指名を送る', async ({
  page,
  request,
}) => {
  const rina = await uidOf(request, 'teamBeta', 'サポート里奈');
  const hanako = await uidOf(request, 'teamBeta', '運営花子');
  const taro = await uidOf(request, 'teamBeta', '配信太郎');
  await setRole(request, 'teamBeta', rina, 'staff');
  try {
    // 運営花子: アクティブは teamAlpha（ほかにメンバーがいる）。teamBeta では唯一のメンバーになる
    const sent = await openAccountTab(page, 'hanako@example.com');
    await expect(page.getByText('削除前に新しいメンバーを選択してください。')).toBeVisible({
      timeout: 15000,
    });
    await page.getByRole('button', { name: '削除する' }).click();

    const assignments = page.getByTestId('new-member-assignment');
    await expect(assignments).toHaveCount(1);
    await expect(assignments.first()).toContainText('編集チームβ');

    await page.getByRole('dialog').getByRole('button', { name: '削除する' }).click();
    await expect(page).toHaveURL(/\/login/, { timeout: 15000 });
    // 先頭の候補（teamBeta の自分以外の所属者のどちらか）が初期選択されて送られる
    const sentData = (
      sent[0] as { data: { memberAssignments: { teamId: string; newMemberId: string }[] } }
    ).data;
    expect(sentData.memberAssignments).toHaveLength(1);
    expect(sentData.memberAssignments[0].teamId).toBe('teamBeta');
    expect([rina, taro]).toContain(sentData.memberAssignments[0].newMemberId);
    expect(sentData.memberAssignments[0].newMemberId).not.toBe(hanako);
  } finally {
    await setRole(request, 'teamBeta', rina, 'member');
  }
});

test('指名が必要なチームが無ければ指名欄を出さず、空で送る', async ({ page }) => {
  // 配信太郎: teamAlpha は花子もメンバー、teamBeta ではスタッフ
  const sent = await openAccountTab(page, 'taro@example.com');
  await page.getByRole('button', { name: '削除する' }).click();
  const confirm = page.getByRole('dialog').getByRole('button', { name: '削除する' });
  await expect(confirm).toBeEnabled({ timeout: 15000 });
  await expect(page.getByTestId('new-member-assignment')).toHaveCount(0);

  await confirm.click();
  await expect(page).toHaveURL(/\/login/, { timeout: 15000 });
  expect(sent[0]).toEqual({ data: { memberAssignments: [] } });
});
