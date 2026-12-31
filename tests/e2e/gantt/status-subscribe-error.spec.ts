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
 * （1 で members の購読も拒否される。ダッシュボードは画面全体が「チームの情報を読み込めませんでした」に
 * 替わるので、1 だけを行ってその表示を確かめる。ほかの画面のタスク・カテゴリの表示には影響しない）
 *
 * カテゴリ（categories）の購読の失敗も、同じ利用者・チームと同じやり方（2 でカテゴリを書き換える）で確かめる。
 *
 * 設定画面（/settings/categories）の追加フォームの無効と、並び替えの保存の失敗もここで確かめる。
 * 並び替えは 1 だけを行う。状態の購読は評価し直されず一覧が残り、書き込みだけが拒否される。
 *
 * 日時の欠けたドキュメントによる変換の失敗は、ルールではなくデータで起こし、直したら開き直さずに戻ることも確かめる。
 */

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1440, height: 900 } });
// Functions Emulator の onUserCreate を待つ
test.setTimeout(120000);

const PASSWORD = 'password123';
const FIRESTORE = 'http://localhost:8080/v1/projects/demo-risukeru/databases/(default)/documents';
const OWNER = { Authorization: 'Bearer owner' };

type Fields = Record<string, unknown>;
const noMember: Fields = {};
let user = { email: '', uid: '', teamId: '', member: noMember };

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

const CATEGORY_NAME = '購読エラー確認用のカテゴリ';
const categoryFields = () => ({
  name: str(CATEGORY_NAME),
  order: { integerValue: '0' },
  color: str('#7c3aed'),
  icon: NULL,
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
  let member: Fields | null = null;
  await expect
    .poll(async () => (member = await readFields(request, `teams/${teamId}/members/${uid}`)), {
      timeout: 60000,
    })
    .not.toBeNull();
  user = { email, uid, teamId, member: defined(member) };

  const team = `teams/${teamId}`;
  const now = { timestampValue: new Date().toISOString() };
  // 所属者 2 人以上のチームの表示で確かめるため、もう 1 人加える
  await writeDoc(request, `${team}/members/status-error-other`, {
    ...user.member,
    displayName: str('other'),
  });
  await writeDoc(request, `${team}/taskStatuses/todo`, statusFields());
  await writeDoc(request, `${team}/categories/cat`, categoryFields());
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

// 作った利用者とチームを消す
test.afterAll(async ({ request }) => {
  if (!user.uid) return;
  // teamId が取れる前に失敗したときは、利用者だけを消す
  if (user.teamId) {
    const team = `teams/${user.teamId}`;
    for (const sub of ['members', 'taskStatuses', 'categories', 'taskItems', 'taskItemEvents']) {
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

async function removeMember(page: Page) {
  const res = await page.request.delete(`${FIRESTORE}/teams/${user.teamId}/members/${user.uid}`, {
    headers: OWNER,
  });
  expect(res.ok()).toBe(true);
}

/** メンバーから外し、指定のドキュメントを書き換えて、その購読だけをルールで拒否させる */
async function deny(page: Page, path: string, fields: Fields) {
  await removeMember(page);
  await writeDoc(page.request, `teams/${user.teamId}/${path}`, fields);
}
const denyStatuses = (page: Page) => deny(page, 'taskStatuses/todo', statusFields());
const denyCategories = (page: Page) => deny(page, 'categories/cat', categoryFields());

const loadError = (page: Page) =>
  page.getByRole('alert').filter({ hasText: 'タスクを読み込めませんでした' });

test('ダッシュボード: 所属者の購読に失敗したら、画面全体をエラーに替える', async ({ page }) => {
  await openAsMember(page, '/dashboard');
  await expect(page.getByTestId('upcoming-task-item')).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('タスク完了率')).toBeVisible();
  await removeMember(page);
  await expect(
    page.getByRole('alert').filter({ hasText: 'チームの情報を読み込めませんでした' })
  ).toBeVisible();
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

test.describe('カテゴリの購読の失敗', () => {
  const categoryError = (page: Page) =>
    page.getByRole('alert').filter({ hasText: 'カテゴリを読み込めませんでした' });

  // 画面ごとに、読み込みが済んだことが分かる表示を待ってから失敗させる。タスクの表示は残る
  for (const { path, ready } of [
    { path: '/gantt', ready: (page: Page) => page.getByTestId('gantt-row') },
    { path: '/gantt/list', ready: (page: Page) => page.getByTestId('task-item-row') },
    { path: '/schedule', ready: (page: Page) => page.getByRole('button', { name: '予定を追加' }) },
    {
      path: '/settings/playbooks',
      ready: (page: Page) => page.getByText('進め方がまだありません'),
    },
  ]) {
    test(`${path}: エラーを出す`, async ({ page }) => {
      await openAsMember(page, path);
      await expect(ready(page).first()).toBeVisible({ timeout: 30000 });
      await expect(categoryError(page)).toHaveCount(0);
      await denyCategories(page);
      await expect(categoryError(page)).toBeVisible();
    });
  }

  test('/settings/categories: 「カテゴリがありません」で代えず、エラーを出す', async ({ page }) => {
    await openAsMember(page, '/settings/categories');
    await expect(page.getByText(CATEGORY_NAME).first()).toBeVisible({ timeout: 30000 });
    await denyCategories(page);
    await expect(categoryError(page)).toBeVisible();
    await expect(page.getByText(CATEGORY_NAME)).toHaveCount(0);
    await expect(page.getByText('カテゴリがありません')).toHaveCount(0);
  });
});

test.describe('設定画面の追加フォームと並び替え', () => {
  const addForm = (page: Page, placeholder: string) =>
    page.locator('form').filter({ has: page.getByPlaceholder(placeholder) });

  for (const { kind, other, deny: denyList } of [
    { kind: 'ステータス', other: 'カテゴリ', deny: denyStatuses },
    { kind: 'カテゴリ', other: 'ステータス', deny: denyCategories },
  ]) {
    test(`${kind}の一覧の購読に失敗している間は、追加フォームを無効にする`, async ({ page }) => {
      await openAsMember(page, '/settings/categories');
      const form = addForm(page, `${kind}名`);
      const name = form.getByPlaceholder(`${kind}名`);
      const submit = form.getByRole('button', { name: '追加する' });
      await name.fill('追加しない名前', { timeout: 30000 });
      await expect(submit).toBeEnabled();

      await denyList(page);
      await expect(
        page.getByRole('alert').filter({ hasText: `${kind}を読み込めませんでした` })
      ).toBeVisible();
      await expect(name).toBeDisabled();
      await expect(submit).toBeDisabled();
      await expect(form.getByTitle('flag')).toBeDisabled();
      await expect(addForm(page, `${other}名`).getByPlaceholder(`${other}名`)).toBeEnabled();

      // 開き直して購読できれば、使える状態に戻る
      await openAsMember(page, '/settings/categories');
      await expect(name).toBeEnabled({ timeout: 30000 });
    });
  }

  test('幅 375px で長い名前を入れても、追加フォームの入力欄は広がらない', async ({ page }) => {
    await openAsMember(page, '/settings/categories');
    await page.setViewportSize({ width: 375, height: 812 });
    for (const kind of ['カテゴリ', 'ステータス']) {
      const form = addForm(page, `${kind}名`);
      const name = form.getByPlaceholder(`${kind}名`);
      await name.fill('W'.repeat(30), { timeout: 30000 });
      const formWidth = defined(await form.boundingBox()).width;
      expect(defined(await name.boundingBox()).width).toBeLessThanOrEqual(formWidth);
    }
  });

  test('並び替えの保存に失敗したら、並びを操作の前に戻してエラーを出す', async ({ page }) => {
    const second = `teams/${user.teamId}/taskStatuses/second`;
    await writeDoc(page.request, second, {
      ...statusFields(),
      name: str('確認中'),
      order: { integerValue: '1' },
    });
    try {
      await openAsMember(page, '/settings/categories');
      const moveUp = page.getByRole('button', { name: '上へ移動' });
      // 「上へ移動」を持つ行は状態の一覧の行だけ
      const rows = page.locator('div.gap-3').filter({ has: moveUp });
      const error = page.getByText('ステータスの並び替えに失敗しました');
      await expect(rows).toHaveText([/未着手/, /確認中/], { timeout: 30000 });

      await moveUp.nth(1).click();
      await expect(rows).toHaveText([/確認中/, /未着手/]);
      // 保存の完了を待ってから権限を外す
      await expect
        .poll(async () => (await readFields(page.request, second))?.order)
        .toEqual({ integerValue: '0' });
      await expect(error).toHaveCount(0);

      await removeMember(page);
      await moveUp.nth(1).click();
      await expect(error).toBeVisible();
      await expect(rows).toHaveText([/確認中/, /未着手/]);
      expect((await readFields(page.request, second))?.order).toEqual({ integerValue: '0' });
    } finally {
      const res = await page.request.delete(`${FIRESTORE}/${second}`, { headers: OWNER });
      expect(res.ok()).toBe(true);
    }
  });
});

test.describe('日時の欠損による変換の失敗', () => {
  const BROKEN_TITLE = '日時の欠損の確認用のタスク';
  const now = () => ({ timestampValue: new Date().toISOString() });

  const brokenTask = () => ({
    title: str(BROKEN_TITLE),
    columnId: str('todo'),
    categoryId: NULL,
    description: NULL,
    assigneeId: str(user.uid),
    startAt: now(),
    dueAt: { timestampValue: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() },
    allDay: { booleanValue: false },
    parentId: NULL,
    ancestorIds: { arrayValue: {} },
    order: { integerValue: '1' },
    createdBy: str(user.uid),
    updatedBy: str(user.uid),
    createdAt: now(),
  });

  /** 欠損のドキュメントを置いて run を動かし、終わりに消す */
  async function withDoc(
    page: Page,
    path: string,
    fields: Fields,
    run: (path: string) => Promise<void>
  ) {
    const full = `teams/${user.teamId}/${path}`;
    await writeDoc(page.request, full, fields);
    try {
      await run(full);
    } finally {
      const res = await page.request.delete(`${FIRESTORE}/${full}`, { headers: OWNER });
      expect(res.ok()).toBe(true);
    }
  }

  const spinner = (page: Page) => page.locator('[data-slot="spinner"]');

  for (const { path, rows } of [
    { path: () => '/gantt', rows: 'gantt-row' },
    { path: () => '/gantt/list', rows: 'task-item-row' },
    { path: () => `/team/${user.uid}`, rows: 'assigned-task-items' },
  ]) {
    test(`${rows}: updatedAt の無いタスクはエラーを出し、直すと戻る`, async ({ page }) => {
      await withDoc(page, 'taskItems/broken', brokenTask(), async (doc) => {
        await openAsMember(page, path());
        await expect(loadError(page)).toBeVisible({ timeout: 30000 });
        await expect(spinner(page)).toHaveCount(0);
        await expect(page.getByTestId(rows)).toHaveCount(0);

        await writeDoc(page.request, doc, { ...brokenTask(), updatedAt: now() });
        await expect(loadError(page)).toHaveCount(0);
        await expect(page.getByText(BROKEN_TITLE).first()).toBeVisible();
      });
    });
  }

  test('タスク詳細: createdAt が null の記録はエラーを出し、直すと消える', async ({ page }) => {
    const event = (createdAt: Fields[string]) => ({
      itemId: str('assigned'),
      rootId: str('assigned'),
      type: str('item.created'),
      before: NULL,
      after: NULL,
      actorId: str(user.uid),
      source: str('web'),
      seq: { integerValue: '0' },
      createdAt,
    });
    await withDoc(page, 'taskItemEvents/broken', event(NULL), async (doc) => {
      await openAsMember(page, '/gantt/list?item=assigned');
      const error = page
        .getByRole('alert')
        .filter({ hasText: '子タスクと変更の記録を読み込めませんでした' });
      await expect(error).toBeVisible({ timeout: 30000 });
      await expect(spinner(page)).toHaveCount(0);

      await writeDoc(page.request, doc, event(now()));
      await expect(error).toHaveCount(0);
      await expect(page.getByTestId('task-item-events').getByRole('listitem')).toHaveCount(1);
    });
  });

  test('動画依頼: updatedAt の無い依頼はエラーを出し、直すと戻る', async ({ page }) => {
    const request = () => ({
      teamId: str(user.teamId),
      title: str('日時の欠損の確認用の動画依頼'),
      createdBy: str(user.uid),
      createdAt: now(),
    });
    await withDoc(page, 'videoRequests/broken', request(), async (doc) => {
      await openAsMember(page, '/video-requests');
      const failed = page.getByText('動画依頼の読み込みに失敗しました。');
      await expect(failed).toBeVisible({ timeout: 30000 });
      await expect(failed.locator('..')).toContainText('動画依頼 broken の updatedAt');
      await expect(spinner(page)).toHaveCount(0);

      await writeDoc(page.request, doc, { ...request(), updatedAt: now() });
      await expect(failed).toHaveCount(0);
      await expect(page.getByText('日時の欠損の確認用の動画依頼')).toBeVisible();
    });
  });
});
