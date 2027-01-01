import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { defined } from '../helpers/defined';
import { signInWithEmulator } from '../helpers/auth';

/**
 * ソロチームのダッシュボード: ほかの欄を出し、「チームメンバー」欄の位置に参加・作成のカードを出す
 * （emulator プロジェクト専用）。
 *
 * この spec 専用の利用者と、onUserCreate が作るソロチーム（LIGHT プラン）を使う。
 * ほかの spec・シードデータには触れない。
 */

// Functions Emulator の onUserCreate を待つ
test.setTimeout(120000);

const PASSWORD = 'password123';
const FIRESTORE = 'http://localhost:8080/v1/projects/demo-risukeru/databases/(default)/documents';
const OWNER = { Authorization: 'Bearer owner' };

type Fields = Record<string, unknown>;
let user = { email: '', uid: '', teamId: '' };

async function readFields(request: APIRequestContext, path: string): Promise<Fields | null> {
  const res = await request.get(`${FIRESTORE}/${path}`, { headers: OWNER });
  if (!res.ok()) return null;
  return ((await res.json()) as { fields?: Fields }).fields ?? {};
}

async function writeDoc(request: APIRequestContext, path: string, fields: Fields) {
  const res = await request.patch(`${FIRESTORE}/${path}`, { headers: OWNER, data: { fields } });
  expect(res.ok()).toBe(true);
}

const str = (stringValue: string) => ({ stringValue });
const NULL = { nullValue: null };

test.beforeAll(async ({ request }) => {
  const email = `dashboard-solo-${Date.now().toString(36)}@example.com`;
  const signUp = await request.post(
    'http://localhost:9098/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key',
    { data: { email, password: PASSWORD, displayName: 'dashboard-solo', returnSecureToken: true } }
  );
  expect(signUp.ok()).toBe(true);
  const uid = ((await signUp.json()) as { localId: string }).localId;
  // この後で失敗しても afterAll が利用者を消せるように、先に入れる
  user = { ...user, email, uid };
  let teamId = '';
  await expect
    .poll(
      async () =>
        (teamId =
          (
            (await readFields(request, `users/${uid}`))?.currentTeamId as
              { stringValue?: string } | undefined
          )?.stringValue ?? ''),
      { timeout: 60000 }
    )
    .not.toBe('');
  await expect
    .poll(() => readFields(request, `teams/${teamId}/members/${uid}`), { timeout: 60000 })
    .not.toBeNull();
  user = { email, uid, teamId };

  const team = `teams/${teamId}`;
  const now = { timestampValue: new Date().toISOString() };
  await writeDoc(request, `${team}/taskStatuses/todo`, {
    name: str('未着手'),
    order: { integerValue: '0' },
    color: str('#7c3aed'),
    role: NULL,
    createdAt: now,
  });
  await writeDoc(request, `${team}/taskItems/due`, {
    title: str('ソロチームの確認用のタスク'),
    columnId: str('todo'),
    categoryId: NULL,
    description: NULL,
    assigneeId: str(uid),
    startAt: now,
    dueAt: { timestampValue: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() },
    allDay: { booleanValue: false },
    parentId: NULL,
    ancestorIds: { arrayValue: {} },
    order: { integerValue: '0' },
    playbookId: NULL,
    playbookVersion: NULL,
    linkedScheduleId: NULL,
    createdBy: str(uid),
    updatedBy: str(uid),
    createdAt: now,
    updatedAt: now,
  });
});

// 作った利用者とチームを消す
test.afterAll(async ({ request }) => {
  if (!user.uid) return;
  // teamId が取れる前に失敗したときは、利用者だけを消す
  if (user.teamId) {
    const team = `teams/${user.teamId}`;
    for (const sub of ['members', 'taskStatuses', 'taskItems', 'taskItemEvents']) {
      const res = await request.get(`${FIRESTORE}/${team}/${sub}`, { headers: OWNER });
      const { documents = [] } = (await res.json()) as { documents?: { name: string }[] };
      for (const { name } of documents) {
        await request.delete(`http://localhost:8080/v1/${name}`, { headers: OWNER });
      }
    }
    const code = (await readFields(request, team))?.teamCode as { stringValue: string } | undefined;
    if (code)
      await request.delete(`${FIRESTORE}/teamCodes/${code.stringValue}`, { headers: OWNER });
    await request.delete(`${FIRESTORE}/${team}`, { headers: OWNER });
  }
  await request.delete(`${FIRESTORE}/users/${user.uid}`, { headers: OWNER });
  await request.post(
    'http://localhost:9098/identitytoolkit.googleapis.com/v1/projects/demo-risukeru/accounts:delete',
    { headers: OWNER, data: { localId: user.uid } }
  );
});

const joinTitle = (page: Page) => page.getByRole('heading', { name: 'チームに参加または作成する' });
const upcomingTitle = (page: Page) => page.getByRole('heading', { name: '締切が近いタスク' });
const collabTitle = (page: Page) => page.getByRole('heading', { name: 'コラボ打診' });
const banner = (page: Page) => page.getByRole('link', { name: /^PARTYプランのお知らせ/ });
const box = async (page: Page, locator: ReturnType<Page['locator']>) => {
  const result = defined(await locator.boundingBox());
  const width = defined(page.viewportSize()).width;
  expect(result.x).toBeGreaterThanOrEqual(0);
  expect(result.x + result.width).toBeLessThanOrEqual(width);
  return result;
};

async function openDashboard(page: Page) {
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, user.email, PASSWORD);
  await expect(page.getByTestId('upcoming-task-item')).toHaveCount(1, { timeout: 30000 });
}

for (const { width, height } of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`幅 ${width}px: 「チームメンバー」欄の位置にカードを出す`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openDashboard(page);

    await expect(joinTitle(page)).toHaveCount(1);
    await expect(page.getByTestId('dashboard-members')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'チームメンバー', exact: true })).toHaveCount(0);

    const join = await box(page, joinTitle(page));
    await box(page, page.getByLabel('チームコードを入力'));
    await box(page, page.getByRole('button', { name: 'チームに参加する' }));
    await box(page, page.getByRole('button', { name: 'チームを作成する' }));
    const upcoming = await box(page, upcomingTitle(page));
    const collab = await box(page, collabTitle(page));
    expect(join.y).toBeGreaterThan(collab.y);

    if (width >= 768) {
      expect(join.x).toBeGreaterThan(upcoming.x + upcoming.width);
      await expect(banner(page)).toBeHidden();
    } else {
      expect(collab.y).toBeGreaterThan(upcoming.y);
      // LIGHT プランは、カードの下に告知バナーを出す
      const ad = await box(page, banner(page));
      expect(ad.y).toBeGreaterThan(
        (await box(page, page.getByRole('button', { name: 'チームを作成する' }))).y
      );
    }
  });
}

test('規約改定のお知らせを出し、閉じるとお知らせだけが消える', async ({ page }) => {
  await openDashboard(page);
  const notice = page.getByText('利用規約・プライバシーポリシーを改定しました');
  await expect(notice).toBeVisible();

  await page.getByRole('button', { name: 'この告知を閉じる' }).click();

  await expect(notice).toHaveCount(0);
  await expect(joinTitle(page)).toBeVisible();
  await expect(page.getByTestId('upcoming-task-item')).toBeVisible();
});
