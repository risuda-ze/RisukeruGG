import { defined } from '../../helpers/defined';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * 状態（taskStatuses）の購読が失敗したとき、各画面が読み込み中のまま止まらず
 * 「タスクを読み込めませんでした」を出す（emulator プロジェクト専用）。
 *
 * Security Rules は変えない。この spec 専用の利用者とチーム（onUserCreate が作るソロチームに、
 * 状態 1 件・担当タスク 1 件・メンバー 1 人を足したもの）を作り、ほかの spec・シードデータには触れない。
 *
 * 失敗のさせ方: 画面の読み込みが終わってから、Emulator の owner 権限で
 * 1. teams/{teamId}/members/{uid} を消す（isTeamMember が偽になる）
 * 2. 状態のドキュメントを書き換える
 * Emulator は開いている購読のルールを、購読先のドキュメントが変わったときにだけ評価し直す。
 * 2 で評価し直されるのは状態の購読だけで、拒否される読み取りは taskStatuses だけになる。
 * タスク（taskItems）の購読・読み込みは 1 の前に済んでいて、変更が無いので拒否されない。
 * よってエラーの表示は、状態の購読の権限拒否からだけ出る。
 * （1 で members の購読も評価し直されて拒否されるが、タスクの表示には使わない）
 */

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1440, height: 900 } });
// Functions Emulator の onUserCreate を待つ
test.setTimeout(120000);

const PASSWORD = 'password123';
const FIRESTORE = 'http://localhost:8080/v1/projects/demo-risukeru/databases/(default)/documents';
const OWNER = { Authorization: 'Bearer owner' };

type Fields = Record<string, unknown>;
let user: { email: string; uid: string; teamId: string; member: Fields };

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
const statusFields = () => ({
  name: str('未着手'),
  order: { integerValue: '0' },
  color: str('#7c3aed'),
  role: NULL,
  createdAt: { timestampValue: new Date().toISOString() },
});

test.beforeAll(async ({ request }) => {
  const email = `status-error-${Date.now().toString(36)}@example.com`;
  const signUp = await request.post(
    'http://localhost:9098/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key',
    { data: { email, password: PASSWORD, displayName: 'status-error', returnSecureToken: true } }
  );
  expect(signUp.ok()).toBe(true);
  const uid = ((await signUp.json()) as { localId: string }).localId;
  let teamId = '';
  await expect
    .poll(
      async () =>
        (teamId =
          (
            (await readFields(request, `users/${uid}`))?.currentTeamId as
              | { stringValue?: string }
              | undefined
          )?.stringValue ?? ''),
      { timeout: 60000 }
    )
    .not.toBe('');
  let member: Fields | null = null;
  await expect
    .poll(async () => (member = await readFields(request, `teams/${teamId}/members/${uid}`)), {
      timeout: 60000,
    })
    .not.toBeNull();
  user = { email, uid, teamId, member: defined(member) };

  const team = `teams/${teamId}`;
  const now = { timestampValue: new Date().toISOString() };
  // ダッシュボードはメンバーが 1 人のチームではタスクの集計を出さないので、もう 1 人加える
  await writeDoc(request, `${team}/members/status-error-other`, {
    ...user.member,
    displayName: str('other'),
  });
  await writeDoc(request, `${team}/taskStatuses/todo`, statusFields());
  // 締切が近い担当タスク。ダッシュボード・ガント・一覧・所属者の画面のどれにも出る
  await writeDoc(request, `${team}/taskItems/assigned`, {
    title: str('状態の購読エラー確認用のタスク'),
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

/** メンバーに戻してからサインインし、画面を開く */
async function openAsMember(page: Page, path: string) {
  await writeDoc(page.request, `teams/${user.teamId}/members/${user.uid}`, user.member);
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, user.email, PASSWORD);
  await page.goto(path);
}

/** メンバーから外し、状態を書き換えて、状態の購読だけをルールで拒否させる */
async function denyStatuses(page: Page) {
  const res = await page.request.delete(`${FIRESTORE}/teams/${user.teamId}/members/${user.uid}`, {
    headers: OWNER,
  });
  expect(res.ok()).toBe(true);
  await writeDoc(page.request, `teams/${user.teamId}/taskStatuses/todo`, statusFields());
}

const loadError = (page: Page) =>
  page.getByRole('alert').filter({ hasText: 'タスクを読み込めませんでした' });

test('ダッシュボード: タスクの数字・締切が近いタスクを出さず、エラーを出す', async ({ page }) => {
  await openAsMember(page, '/dashboard');
  await expect(page.getByTestId('upcoming-task-item')).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('タスク完了率')).toBeVisible();
  await denyStatuses(page);
  await expect(loadError(page)).toBeVisible();
  await expect(page.getByText('タスク完了率')).toHaveCount(0);
  await expect(page.getByText('完了タスク数')).toHaveCount(0);
  await expect(page.getByTestId('upcoming-task-item')).toHaveCount(0);
});

test('/gantt: 読み込み中で止まらず、エラーを出す', async ({ page }) => {
  await openAsMember(page, '/gantt');
  await expect(page.getByTestId('gantt-row')).toBeVisible({ timeout: 30000 });
  await denyStatuses(page);
  await expect(loadError(page)).toBeVisible();
  await expect(page.getByTestId('gantt-row')).toHaveCount(0);
});

test('/gantt/list: 一覧を出さず、エラーを出す', async ({ page }) => {
  await openAsMember(page, '/gantt/list');
  await expect(page.getByTestId('task-item-row')).toBeVisible({ timeout: 30000 });
  await denyStatuses(page);
  await expect(loadError(page)).toBeVisible();
  await expect(page.getByTestId('task-item-row')).toHaveCount(0);
  await expect(page.getByText('タスクはありません')).toHaveCount(0);
});

test('/team/{uid}: 担当中のタスクの件数を出さず、エラーを出す', async ({ page }) => {
  await openAsMember(page, `/team/${user.uid}`);
  await expect(page.getByTestId('assigned-task-items')).toBeVisible({ timeout: 30000 });
  await denyStatuses(page);
  await expect(loadError(page)).toBeVisible();
  await expect(page.getByTestId('assigned-task-items')).toHaveCount(0);
  await expect(page.getByText('担当しているタスクはありません')).toHaveCount(0);
});
