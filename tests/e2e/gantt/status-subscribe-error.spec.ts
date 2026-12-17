import { readFileSync } from 'node:fs';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * 状態（taskStatuses）の購読が失敗したとき、各画面が読み込み中のまま止まらず
 * 「タスクを読み込めませんでした」を出す（emulator プロジェクト専用）。
 * Firestore Emulator のルールを、taskStatuses の読み取りだけ拒否するものに差し替えて失敗させ、
 * 終わったら firestore.rules に戻す。ルールは Emulator 全体に効くので、ほかの spec と並べずに順に動かす。
 */

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1440, height: 900 } });

const EMAIL = 'taro@example.com';
const PASSWORD = 'password123';
const RULES_URL = 'http://localhost:8080/emulator/v1/projects/demo-risukeru:securityRules';
const RULES = readFileSync('firestore.rules', 'utf8');
const STATUS_READ =
  /(match \/taskStatuses\/\{columnId\} \{\s*allow read: )if isTeamMember\(teamId\);/;

async function putRules(request: APIRequestContext, content: string) {
  const res = await request.put(RULES_URL, {
    data: { rules: { files: [{ name: 'firestore.rules', content }] } },
  });
  expect(res.ok()).toBe(true);
}

async function signIn(page: Page) {
  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, EMAIL, PASSWORD);
}

const loadError = (page: Page) =>
  page.getByRole('alert').filter({ hasText: 'タスクを読み込めませんでした' });

test.beforeAll(async ({ request }) => {
  // ルールの書き方が変わって差し替えられないときは、失敗させずに通ってしまわないよう止める
  expect(RULES).toMatch(STATUS_READ);
  await putRules(request, RULES.replace(STATUS_READ, '$1if false;'));
});

test.afterAll(async ({ request }) => {
  await putRules(request, RULES);
});

test('ダッシュボード: タスクの数字・締切が近いタスクを出さず、エラーを出す', async ({ page }) => {
  await signIn(page);
  await page.goto('/dashboard');
  await expect(loadError(page)).toBeVisible();
  await expect(page.getByText('タスク完了率')).toHaveCount(0);
  await expect(page.getByText('完了タスク数')).toHaveCount(0);
  await expect(page.getByTestId('upcoming-task-item')).toHaveCount(0);
});

test('/gantt: 読み込み中で止まらず、エラーを出す', async ({ page }) => {
  await signIn(page);
  await page.goto('/gantt');
  await expect(loadError(page)).toBeVisible();
  await expect(page.getByTestId('gantt-row')).toHaveCount(0);
});

test('/gantt/list: 一覧を出さず、エラーを出す', async ({ page }) => {
  await signIn(page);
  await page.goto('/gantt/list');
  await expect(loadError(page)).toBeVisible();
  await expect(page.getByTestId('task-item-row')).toHaveCount(0);
  await expect(page.getByText('タスクはありません')).toHaveCount(0);
});

test('/team/{uid}: 担当中のタスクの件数を出さず、エラーを出す', async ({ page, request }) => {
  const res = await request.post(
    'http://localhost:9098/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key',
    { data: { email: EMAIL, password: PASSWORD, returnSecureToken: true } }
  );
  const { localId } = (await res.json()) as { localId: string };
  await signIn(page);
  await page.goto(`/team/${localId}`);
  await expect(loadError(page)).toBeVisible();
  await expect(page.getByTestId('assigned-task-items')).toHaveCount(0);
  await expect(page.getByText('担当しているタスクはありません')).toHaveCount(0);
});
