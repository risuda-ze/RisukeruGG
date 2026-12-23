import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * チームから退出した直後に、旧チームの購読が permission-denied をコンソールに出さないこと。
 * 退出後は新しいアクティブチームが表示されること。
 *
 * 実行前提: Firebase Emulator が起動済み（pnpm emulators）。
 * シードのユーザーは変えないよう、使うユーザーとソロチームはテストの中で作る。
 */

const PASSWORD = 'password123';
const FIRESTORE = 'http://localhost:8080/v1/projects/demo-risukeru/databases/(default)/documents';
const OWNER = { Authorization: 'Bearer owner' };

test.use({ viewport: { width: 1440, height: 900 } });
// Functions Emulator の onUserCreate・退出・参加を複数回待つ
test.setTimeout(180000);

type Fields = Record<string, { stringValue?: string } | undefined>;

async function readDoc(request: APIRequestContext, path: string): Promise<Fields | null> {
  const res = await request.get(`${FIRESTORE}/${path}`, { headers: OWNER });
  if (!res.ok()) return null;
  return ((await res.json()) as { fields?: Fields }).fields ?? {};
}

async function currentTeamIdOf(request: APIRequestContext, uid: string) {
  return (await readDoc(request, `users/${uid}`))?.currentTeamId?.stringValue ?? '';
}

async function teamCodeOf(request: APIRequestContext, teamId: string) {
  return (await readDoc(request, `teams/${teamId}`))?.teamCode?.stringValue ?? '';
}

/** Auth Emulator にユーザーを作り、onUserCreate がソロチームを作るのを待つ */
async function createUser(request: APIRequestContext, label: string) {
  const email = `leave-${label}-${Date.now().toString(36)}@example.com`;
  const signUp = await request.post(
    'http://localhost:9098/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key',
    { data: { email, password: PASSWORD, displayName: label, returnSecureToken: true } }
  );
  expect(signUp.ok()).toBe(true);
  const uid = ((await signUp.json()) as { localId: string }).localId;
  await expect.poll(() => currentTeamIdOf(request, uid), { timeout: 60000 }).not.toBe('');
  const soloTeamId = await currentTeamIdOf(request, uid);
  await expect.poll(() => teamCodeOf(request, soloTeamId), { timeout: 60000 }).not.toBe('');
  return { email, uid, soloTeamId, teamCode: await teamCodeOf(request, soloTeamId) };
}

/** サインインしてチームタブを開く。コンソールの permission-denied を集める */
async function openTeamTab(page: Page, email: string) {
  const denied: string[] = [];
  page.on('console', (msg) => {
    if (msg.text().includes('permission-denied')) denied.push(msg.text());
  });
  page.on('pageerror', (err) => {
    if (err.message.includes('permission-denied')) denied.push(err.message);
  });
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, email, PASSWORD);
  await page.goto('/team?tab=team');
  return denied;
}

async function joinByCode(page: Page, teamCode: string, leaveFirst: boolean) {
  await page.getByLabel('チームコードを入力').fill(teamCode);
  await page.getByRole('button', { name: 'チームに参加する' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: leaveFirst ? 'いいえ（脱退して参加）' : 'はい（そのまま参加）' })
    .click();
}

async function leaveCurrentTeam(page: Page) {
  await page.getByRole('button', { name: '現在のチームから退出する' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '退出する' }).click();
}

/** currentTeamId が leftTeamId から切り替わり、そのチームのコードが表示されるのを待つ */
async function expectSwitchedFrom(
  page: Page,
  request: APIRequestContext,
  uid: string,
  leftTeamId: string
) {
  let teamId = '';
  await expect
    .poll(async () => (teamId = await currentTeamIdOf(request, uid)), { timeout: 60000 })
    .not.toBe(leftTeamId);
  const code = await teamCodeOf(request, teamId);
  await expect(page.getByRole('main').getByText(code, { exact: true })).toBeVisible({
    timeout: 60000,
  });
  return teamId;
}

test('スタッフ退出・ソロチーム退出の直後に旧チームの購読エラーが出ず、新しいアクティブチームを表示する', async ({
  page,
  request,
}) => {
  const owner = await createUser(request, 'owner');
  const staff = await createUser(request, 'staff');
  const denied = await openTeamTab(page, staff.email);
  await expect(page.getByRole('main').getByText(staff.teamCode, { exact: true })).toBeVisible({
    timeout: 60000,
  });

  // owner のソロチームにスタッフとして参加する（ソロチームにも所属したまま）
  await joinByCode(page, owner.teamCode, false);
  await expect
    .poll(() => currentTeamIdOf(request, staff.uid), { timeout: 60000 })
    .toBe(owner.soloTeamId);
  await expect(page.getByRole('main').getByText(owner.teamCode, { exact: true })).toBeVisible({
    timeout: 60000,
  });

  // スタッフとして退出 → 自分のソロチームに切り替わる
  await leaveCurrentTeam(page);
  expect(await expectSwitchedFrom(page, request, staff.uid, owner.soloTeamId)).toBe(
    staff.soloTeamId
  );

  // 唯一の所属であるソロチームから退出 → 新しいソロチームが作られる
  await leaveCurrentTeam(page);
  await expectSwitchedFrom(page, request, staff.uid, staff.soloTeamId);

  expect(denied).toEqual([]);
});

test('脱退して参加した直後に旧チームの購読エラーが出ず、参加したチームを表示する', async ({
  page,
  request,
}) => {
  const owner = await createUser(request, 'host');
  const joiner = await createUser(request, 'joiner');
  const denied = await openTeamTab(page, joiner.email);
  await expect(page.getByRole('main').getByText(joiner.teamCode, { exact: true })).toBeVisible({
    timeout: 60000,
  });

  await joinByCode(page, owner.teamCode, true);
  await expect
    .poll(() => currentTeamIdOf(request, joiner.uid), { timeout: 60000 })
    .toBe(owner.soloTeamId);
  await expect(page.getByRole('main').getByText(owner.teamCode, { exact: true })).toBeVisible({
    timeout: 60000,
  });

  expect(denied).toEqual([]);
});
