import { defined } from '../../helpers/defined';
import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * アカウント削除の確認ダイアログは、自分が最後のメンバーで、ほかに所属者がいるチームを
 * アクティブかどうかを問わずすべて出し、全チーム分の指名を送る（TE-010-3）。
 *
 * 実行前提: Firebase Emulator が起動済み（pnpm emulators）、node scripts/seed.mjs でシード投入済み。
 * 最初の 2 件は deleteAccount の呼び出しを横取りして成功を返すため、シードのアカウントは削除しない。
 * teamBeta のサポート里奈のロールは一時的に staff にし、最後に member へ戻す。
 * 最後の 1 件は、テストの中で作るユーザーを Functions Emulator の deleteAccount で実際に削除する。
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
  return defined(uid);
}

async function setRole(request: APIRequestContext, teamId: string, uid: string, role: string) {
  const url = `${FIRESTORE}/teams/${teamId}/members/${uid}?updateMask.fieldPaths=role`;
  const res = await request.patch(url, {
    headers: OWNER,
    data: { fields: { role: { stringValue: role } } },
  });
  expect(res.ok()).toBe(true);
}

/**
 * ログインしてアカウントタブを開く。intercept のときは deleteAccount に送る内容を記録し、
 * 呼び出しは横取りして成功を返す（実際には削除しない）
 */
async function openAccountTab(page: Page, email: string, intercept = true) {
  const sent: unknown[] = [];
  if (intercept) {
    await page.route('**/deleteAccount', async (route) => {
      sent.push(route.request().postDataJSON());
      await route.fulfill({ json: { result: { success: true } } });
    });
  }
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

test('アクティブでないチームで指名して削除すると、指名した所属者がメンバーになり、アカウントが削除される', async ({
  page,
  request,
}) => {
  // ほかの spec と共有しないよう、削除するユーザーとチームはこのテストで作る
  const suffix = Date.now().toString(36);
  const email = `delete-account-${suffix}@example.com`;
  const teamId = `deleteAccountTeam-${suffix}`;
  const signUp = await request.post(
    'http://localhost:9098/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key',
    { data: { email, password: PASSWORD, displayName: '削除確認', returnSecureToken: true } }
  );
  expect(signUp.ok()).toBe(true);
  const uid = ((await signUp.json()) as { localId: string }).localId;

  // onUserCreate（Functions Emulator）が users/{uid} とソロチームを作るのを待つ
  let soloTeamId = '';
  await expect
    .poll(
      async () => {
        const res = await request.get(`${FIRESTORE}/users/${uid}`, { headers: OWNER });
        if (!res.ok()) return '';
        const doc = (await res.json()) as {
          fields: { currentTeamId?: { stringValue: string } };
        };
        soloTeamId = doc.fields.currentTeamId?.stringValue ?? '';
        return soloTeamId;
      },
      { timeout: 15000 }
    )
    .not.toBe('');

  // アクティブでないチーム: 自分が唯一のメンバー、マネージャー健太（シード）がスタッフ。
  // 健太の users/{uid} は変えない（所属者ドキュメントだけ置く）
  const kenta = await uidOf(request, 'teamAlpha', 'マネージャー健太');
  const now = { timestampValue: new Date().toISOString() };
  const str = (v: string) => ({ stringValue: v });
  const put = async (path: string, fields: Record<string, unknown>) =>
    expect(
      (await request.patch(`${FIRESTORE}/${path}`, { headers: OWNER, data: { fields } })).ok()
    ).toBe(true);
  try {
    await put(`teams/${teamId}`, { name: str('削除確認チーム'), createdAt: now });
    await put(`teams/${teamId}/members/${uid}`, {
      role: str('member'),
      displayName: str('削除確認'),
      plan: str('light'),
      joinedAt: now,
    });
    await put(`teams/${teamId}/members/${kenta}`, {
      role: str('staff'),
      displayName: str('マネージャー健太'),
      plan: str('party'),
      joinedAt: now,
    });
    const teamIds = `${FIRESTORE}/users/${uid}?updateMask.fieldPaths=teamIds`;
    const ids = { arrayValue: { values: [str(soloTeamId), str(teamId)] } };
    expect(
      (await request.patch(teamIds, { headers: OWNER, data: { fields: { teamIds: ids } } })).ok()
    ).toBe(true);

    await openAccountTab(page, email, false);
    await page.getByRole('button', { name: '削除する' }).click();
    const assignment = page.getByTestId('new-member-assignment');
    await expect(assignment).toHaveCount(1, { timeout: 15000 });
    await expect(assignment).toContainText('削除確認チーム');
    await page.getByRole('dialog').getByRole('button', { name: '削除する' }).click();
    await expect(page).toHaveURL(/\/login/, { timeout: 30000 });

    // 指名した健太がメンバーになり、自分の所属者ドキュメントは消える
    const kentaDoc = (await (
      await request.get(`${FIRESTORE}/teams/${teamId}/members/${kenta}`, { headers: OWNER })
    ).json()) as { fields: { role: { stringValue: string } } };
    expect(kentaDoc.fields.role.stringValue).toBe('member');
    const myMember = await request.get(`${FIRESTORE}/teams/${teamId}/members/${uid}`, {
      headers: OWNER,
    });
    expect(myMember.status()).toBe(404);
    // ソロチームはチームごと消え、users/{uid} はゴーストになる（US-008〜US-010）
    expect(
      (await request.get(`${FIRESTORE}/teams/${soloTeamId}`, { headers: OWNER })).status()
    ).toBe(404);
    const ghost = (await (
      await request.get(`${FIRESTORE}/users/${uid}`, { headers: OWNER })
    ).json()) as { fields: Record<string, { booleanValue?: boolean } | undefined> };
    expect(ghost.fields.deleted?.booleanValue).toBe(true);
    expect(ghost.fields).not.toHaveProperty('teamIds');
    // 認証アカウントも消えている（US-007）
    const signIn = await request.post(
      'http://localhost:9098/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key',
      { data: { email, password: PASSWORD, returnSecureToken: true } }
    );
    expect(signIn.ok()).toBe(false);
  } finally {
    // このテストで作ったものを消す（健太の所属者ドキュメントもこのチームのものだけ）
    for (const path of [
      `teams/${teamId}/members/${kenta}`,
      `teams/${teamId}/members/${uid}`,
      `teams/${teamId}`,
      `users/${uid}`,
    ]) {
      await request.delete(`${FIRESTORE}/${path}`, { headers: OWNER });
    }
  }
});
