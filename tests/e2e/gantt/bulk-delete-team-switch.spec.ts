import { test, expect, type APIRequestContext } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';
import { defined } from '../../helpers/defined';

/**
 * 一括削除の確認を開いた後にアクティブチームが変わると、確認が閉じ、何も削除されない（TA-060）。
 *
 * 実行前提: Firebase Emulator が起動済み（pnpm emulators）。
 * シードは変えないよう、ユーザー・2 チーム・タスクはテストの中で作り、最後に消す。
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

test('一括削除の確認を開いた後にアクティブチームが変わると、確認が閉じ、何も削除されない', async ({
  page,
  request,
}) => {
  const suffix = Date.now().toString(36);
  const email = `bulk-delete-${suffix}@example.com`;
  const otherTeamId = `bulkDeleteTeam-${suffix}`;
  const title = `E2E切替前 ${suffix}`;
  const otherTitle = `E2E切替後 ${suffix}`;

  const signUp = await request.post(`${AUTH}/accounts:signUp?key=demo-api-key`, {
    data: { email, password: PASSWORD, displayName: '一括削除', returnSecureToken: true },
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
    await writeDoc(request, `teams/${otherTeamId}`, { name: str('切替先'), createdAt: now });
    await writeDoc(request, `teams/${otherTeamId}/members/${uid}`, {
      role: str('member'),
      displayName: str('一括削除'),
      plan: str('light'),
      joinedAt: now,
    });
    await writeDoc(
      request,
      `users/${uid}`,
      { teamIds: { arrayValue: { values: [str(teamId), str(otherTeamId)] } } },
      'teamIds'
    );
    // テストで作るチームには状態が無く、状態が無いとタスクを作れない
    for (const id of [teamId, otherTeamId]) {
      await writeDoc(request, `teams/${id}/taskStatuses/todo`, {
        name: str('未着手'),
        order: { integerValue: '0' },
        color: str('#7c3aed'),
        createdAt: now,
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
    await page.goto('/gantt');

    await page.getByRole('button', { name: 'タスクを追加' }).click();
    await page.locator('#task-item-new-title').fill(title);
    await page.getByRole('button', { name: '追加する' }).click();
    const row = page.getByTestId('gantt-row').filter({ hasText: title });
    await expect(row).toBeVisible();

    // 切替先に同じ ID のタスクを置く（切替先に対して削除を実行すると消える）
    let itemPath = '';
    await expect
      .poll(
        async () => (itemPath = (await docPaths(request, `teams/${teamId}/taskItems`))[0] ?? '')
      )
      .not.toBe('');
    const otherItemPath = itemPath.replace(teamId, otherTeamId);
    await writeDoc(request, otherItemPath, {
      ...(await readDoc(request, itemPath)),
      title: str(otherTitle),
    });

    await page.getByRole('button', { name: '編集', exact: true }).click();
    await row.getByRole('checkbox', { name: `${title}を選択` }).check();
    await page.getByRole('button', { name: '削除', exact: true }).click();
    const confirm = page.getByRole('dialog', { name: 'タスクの削除' });
    await expect(confirm.getByRole('button', { name: '削除する' })).toBeEnabled();

    // 別のタブでのチーム切り替えと同じく、users/{uid}.currentTeamId を書き換える
    await writeDoc(request, `users/${uid}`, { currentTeamId: str(otherTeamId) }, 'currentTeamId');

    // 切替先のタスクが出た（チームの変更を画面が処理した）後で、確認と保存内容を確かめる
    await expect(page.getByTestId('gantt-row').filter({ hasText: otherTitle })).toBeVisible({
      timeout: 15000,
    });
    await expect(confirm).toBeHidden();
    expect((await readDoc(request, itemPath))?.title?.stringValue).toBe(title);
    expect((await readDoc(request, otherItemPath))?.title?.stringValue).toBe(otherTitle);
  } finally {
    // このテストで作ったものだけを消す
    for (const id of [teamId, otherTeamId].filter(Boolean)) {
      for (const sub of ['taskItems', 'taskItemEvents', 'taskStatuses', 'members']) {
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
