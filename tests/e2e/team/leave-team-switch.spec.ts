import { test, expect, type APIRequestContext } from '@playwright/test';
import { setActiveTeam } from '../../helpers/activeTeam';
import { signInWithEmulator } from '../../helpers/auth';
import { defined } from '../../helpers/defined';

/**
 * 退出の確認を開いた後にアクティブチームが変わると、確認が閉じ、どちらのチームからも退出しない。
 *
 * 実行前提: Firebase Emulator が起動済み（pnpm emulators）。
 * シードは変えないよう、ユーザー・2 チームはテストの中で作り、最後に消す。
 */

const PASSWORD = 'password123';
const FIRESTORE = 'http://localhost:8080/v1/projects/demo-risukeru/databases/(default)/documents';
const AUTH = 'http://localhost:9098/identitytoolkit.googleapis.com/v1';
const OWNER = { Authorization: 'Bearer owner' };

test.use({ viewport: { width: 1440, height: 900 } });
// Functions Emulator の onUserCreate を待つ
test.setTimeout(120000);

type Fields = Record<string, { stringValue?: string } | undefined>;

async function readDoc(request: APIRequestContext, path: string): Promise<Fields | null> {
  const res = await request.get(`${FIRESTORE}/${path}`, { headers: OWNER });
  if (!res.ok()) return null;
  return ((await res.json()) as { fields?: Fields }).fields ?? {};
}

/** mask を指定すると、そのフィールドだけを書き換える */
async function writeDoc(request: APIRequestContext, path: string, fields: object, mask?: string) {
  const query = mask ? `?updateMask.fieldPaths=${mask}` : '';
  const res = await request.patch(`${FIRESTORE}/${path}${query}`, {
    headers: OWNER,
    data: { fields },
  });
  expect(res.ok()).toBe(true);
}

async function docPaths(request: APIRequestContext, collectionPath: string) {
  const res = await request.get(`${FIRESTORE}/${collectionPath}`, { headers: OWNER });
  const body = (await res.json()) as { documents?: { name: string }[] };
  return (body.documents ?? []).map((d) => defined(d.name.split('/documents/')[1]));
}

const str = (v: string) => ({ stringValue: v });

test('退出の確認を開いた後にアクティブチームが変わると、確認が閉じ、どちらのチームからも退出しない', async ({
  page,
  request,
}) => {
  const suffix = Date.now().toString(36);
  const email = `leave-switch-${suffix}@example.com`;
  const otherTeamId = `leaveSwitchTeam-${suffix}`;
  const otherTeamCode = `LS${suffix}`.toUpperCase();

  const signUp = await request.post(`${AUTH}/accounts:signUp?key=demo-api-key`, {
    data: { email, password: PASSWORD, displayName: '退出切替', returnSecureToken: true },
  });
  expect(signUp.ok()).toBe(true);
  const { localId: uid, idToken } = (await signUp.json()) as { localId: string; idToken: string };
  let teamId = '';

  try {
    // onUserCreate（Functions Emulator）が users/{uid} とソロチームを作るのを待つ
    await expect
      .poll(
        async () =>
          (teamId = (await readDoc(request, `users/${uid}`))?.currentTeamId?.stringValue ?? ''),
        { timeout: 60000 }
      )
      .not.toBe('');

    const now = { timestampValue: new Date().toISOString() };
    await writeDoc(request, `teams/${otherTeamId}`, {
      name: str('切替先'),
      teamCode: str(otherTeamCode),
      createdAt: now,
    });
    await writeDoc(request, `teams/${otherTeamId}/members/${uid}`, {
      role: str('member'),
      displayName: str('退出切替'),
      plan: str('light'),
      joinedAt: now,
    });
    await writeDoc(
      request,
      `users/${uid}`,
      { teamIds: { arrayValue: { values: [str(teamId), str(otherTeamId)] } } },
      'teamIds'
    );

    await page.goto('/');
    await page.waitForFunction(
      () =>
        (window as Window & { __firebaseEmulatorsConnected?: boolean })
          .__firebaseEmulatorsConnected === true,
      { timeout: 10000 }
    );
    await signInWithEmulator(page, email, PASSWORD);
    await page.goto('/team?tab=team');

    await page.getByRole('button', { name: '現在のチームから退出する' }).click();
    const confirm = page.getByRole('dialog', { name: '現在のチームから退出する' });
    await expect(confirm.getByRole('button', { name: '退出する' })).toBeVisible();

    // 別のタブでのチーム切り替えと同じく、users/{uid}.currentTeamId を書き換える
    await setActiveTeam(request, uid, otherTeamId);

    // 切替先のチームコードが出た（チームの変更を画面が処理した）後で、確認と保存内容を確かめる
    await expect(page.getByText(otherTeamCode, { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(confirm).toBeHidden();
    for (const id of [teamId, otherTeamId]) {
      expect(await readDoc(request, `teams/${id}/members/${uid}`)).not.toBeNull();
    }
  } finally {
    // このテストで作ったものだけを消す
    for (const id of [teamId, otherTeamId].filter(Boolean)) {
      for (const sub of ['taskStatuses', 'categories', 'members']) {
        for (const path of await docPaths(request, `teams/${id}/${sub}`)) {
          await request.delete(`${FIRESTORE}/${path}`, { headers: OWNER });
        }
      }
      const code = (await readDoc(request, `teams/${id}`))?.teamCode?.stringValue;
      if (code) await request.delete(`${FIRESTORE}/teamCodes/${code}`, { headers: OWNER });
      await request.delete(`${FIRESTORE}/teams/${id}`, { headers: OWNER });
    }
    await request.delete(`${FIRESTORE}/users/${uid}`, { headers: OWNER });
    await request.post(`${AUTH}/accounts:delete?key=demo-api-key`, { data: { idToken } });
  }
});
