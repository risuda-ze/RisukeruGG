import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test';
import { setActiveTeam } from '../../helpers/activeTeam';
import { signInWithEmulator } from '../../helpers/auth';
import { selectDropdownOption } from '../../helpers/dropdown';

/**
 * 編集のダイアログを開いた後にアクティブチームが変わると、ダイアログが閉じ、どちらのチームにも保存しない（UI-045）。
 *
 * 実行前提: Firebase Emulator が起動済み（pnpm emulators）。
 * シードは変えないよう、ユーザー・2 チームはテストごとに作り、最後に消す。
 */

const PASSWORD = 'password123';
const FIRESTORE = 'http://localhost:8080/v1/projects/demo-risukeru/databases/(default)/documents';
const AUTH = 'http://localhost:9098/identitytoolkit.googleapis.com/v1';
const OWNER = { Authorization: 'Bearer owner' };

const str = (v: string) => ({ stringValue: v });

async function readFields(request: APIRequestContext, path: string) {
  const res = await request.get(`${FIRESTORE}/${path}`, { headers: OWNER });
  if (!res.ok()) return null;
  return ((await res.json()) as { fields: Record<string, { stringValue?: string } | undefined> })
    .fields;
}

async function write(request: APIRequestContext, path: string, fields: object, query = '') {
  const res = await request.patch(`${FIRESTORE}/${path}${query}`, {
    headers: OWNER,
    data: { fields },
  });
  expect(res.ok()).toBe(true);
}

async function removeTeam(request: APIRequestContext, teamId: string) {
  for (const sub of ['taskStatuses', 'categories', 'members']) {
    const res = await request.get(`${FIRESTORE}/teams/${teamId}/${sub}`, { headers: OWNER });
    const body = (await res.json()) as { documents?: { name: string }[] };
    for (const { name } of body.documents ?? []) {
      await request.delete(`http://localhost:8080/v1/${name}`, { headers: OWNER });
    }
  }
  const code = (await readFields(request, `teams/${teamId}`))?.teamCode?.stringValue;
  if (code) await request.delete(`${FIRESTORE}/teamCodes/${code}`, { headers: OWNER });
  await request.delete(`${FIRESTORE}/teams/${teamId}`, { headers: OWNER });
}

interface Fixture {
  uid: string;
  email: string;
  /** 元のチーム（onUserCreate が作るソロチーム）と切替先 */
  teamIds: [string, string];
}

// 片付けは fixture の後処理に置く（テストが時間切れでも動く）
const test = base.extend<{ account: Fixture }>({
  account: async ({ request }, provide) => {
    const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const email = `edit-switch-${suffix}@example.com`;
    const otherTeamId = `editSwitchTeam-${suffix}`;
    const signUp = await request.post(`${AUTH}/accounts:signUp?key=demo-api-key`, {
      data: { email, password: PASSWORD, displayName: '編集切替', returnSecureToken: true },
    });
    expect(signUp.ok()).toBe(true);
    const { localId: uid, idToken } = (await signUp.json()) as { localId: string; idToken: string };
    let teamId = '';

    try {
      // onUserCreate（Functions Emulator）が users/{uid} とソロチームを作るのを待つ
      await expect
        .poll(
          async () =>
            (teamId =
              (await readFields(request, `users/${uid}`))?.currentTeamId?.stringValue ?? ''),
          { timeout: 60000 }
        )
        .not.toBe('');

      const now = { timestampValue: new Date().toISOString() };
      await write(request, `teams/${otherTeamId}`, {
        name: str('切替先チーム'),
        teamCode: str(`ES${suffix}`.toUpperCase()),
        createdAt: now,
      });
      await write(request, `teams/${otherTeamId}/members/${uid}`, {
        role: str('member'),
        displayName: str('編集切替'),
        plan: str('light'),
        joinedAt: now,
      });
      // 相手・カテゴリ・ステータスは両方のチームに同じ ID で置く（切替先への保存が成功してしまう状態にする）
      for (const [id, label] of [
        [teamId, '元'],
        [otherTeamId, '切替先'],
      ]) {
        await write(request, `teams/${id}/members/other-${suffix}`, {
          role: str('member'),
          displayName: str(`${label}の相手`),
          plan: str('light'),
          joinedAt: now,
        });
        await write(request, `teams/${id}/categories/category`, {
          name: str(`${label}のカテゴリ`),
          color: str('#534AB7'),
          order: { integerValue: '0' },
          icon: { nullValue: null },
          createdAt: now,
        });
        await write(request, `teams/${id}/taskStatuses/status`, {
          name: str(`${label}のステータス`),
          color: str('#3b82f6'),
          order: { integerValue: '0' },
          icon: { nullValue: null },
          role: { nullValue: null },
          createdAt: now,
        });
      }
      await write(
        request,
        `users/${uid}`,
        { teamIds: { arrayValue: { values: [str(teamId), str(otherTeamId)] } } },
        '?updateMask.fieldPaths=teamIds'
      );

      await provide({ uid, email, teamIds: [teamId, otherTeamId] });
    } finally {
      // このテストで作ったものだけを消す
      for (const id of [teamId, otherTeamId].filter(Boolean)) await removeTeam(request, id);
      await request.delete(`${FIRESTORE}/users/${uid}`, { headers: OWNER });
      await request.post(`${AUTH}/accounts:delete?key=demo-api-key`, { data: { idToken } });
    }
  },
});

test.use({ viewport: { width: 1440, height: 900 } });
// Functions Emulator の onUserCreate を待つ
test.setTimeout(120000);

interface Case {
  label: string;
  path: string;
  /** ダイアログを開いて入力を変える */
  open: (page: Page) => Promise<void>;
  dialogName: string | RegExp;
  /** 切替先だけにある表示 */
  switched: string;
  /** 保存すると書き換わるドキュメント */
  target: (teamId: string, account: Fixture) => string;
}

const otherMember = (teamId: string, { email }: Fixture) =>
  `teams/${teamId}/members/other-${email.slice('edit-switch-'.length, email.indexOf('@'))}`;

const row = (page: Page, name: string) =>
  page.locator('div.flex.items-center').filter({ hasText: name }).last();

const CASES: Case[] = [
  {
    label: 'D1 ロール変更',
    path: '/team',
    open: async (page) => {
      const item = page.getByRole('listitem').filter({ hasText: '元の相手' });
      await selectDropdownOption(item.getByRole('combobox'), 'スタッフ');
    },
    dialogName: 'ロールを変更',
    switched: '切替先の相手',
    target: otherMember,
  },
  {
    label: 'D2 Discord ユーザー名の編集',
    path: '/team',
    open: async (page) => {
      await page.getByRole('button', { name: '元の相手 の Discord ユーザー名を編集' }).click();
      await page.getByRole('textbox', { name: 'Discord ユーザー名' }).fill('e2e_switch');
    },
    dialogName: /の Discord ユーザー名$/,
    switched: '切替先の相手',
    target: otherMember,
  },
  {
    label: 'D3 チーム名の編集',
    path: '/team?tab=team',
    open: async (page) => {
      await page.getByRole('button', { name: 'チーム名を編集' }).click();
      await page.getByRole('dialog').getByLabel('チーム名').fill('E2E変更後の名前');
    },
    dialogName: 'チーム名を編集',
    switched: '切替先チーム',
    target: (teamId) => `teams/${teamId}`,
  },
  {
    label: 'D4 カテゴリの編集',
    path: '/settings/categories',
    open: async (page) => {
      await row(page, '元のカテゴリ').getByRole('button', { name: '編集' }).click();
      await page.getByLabel('カテゴリ名').last().fill('E2E変更後');
    },
    dialogName: 'カテゴリを編集',
    switched: '切替先のカテゴリ',
    target: (teamId) => `teams/${teamId}/categories/category`,
  },
  {
    label: 'D5 ステータスの編集',
    path: '/settings/categories',
    open: async (page) => {
      await row(page, '元のステータス').getByRole('button', { name: '編集' }).click();
      await page.getByLabel('ステータス名').last().fill('E2E変更後');
    },
    dialogName: 'ステータスを編集',
    switched: '切替先のステータス',
    target: (teamId) => `teams/${teamId}/taskStatuses/status`,
  },
  {
    label: 'AC-2 個人設定の Discord ユーザー名の編集',
    path: '/settings/profile',
    open: async (page) => {
      await page.getByRole('button', { name: '登録する' }).click();
      await page.getByRole('textbox', { name: 'Discord ユーザー名' }).fill('e2e_switch');
    },
    dialogName: /の Discord ユーザー名$/,
    switched: '切替先チーム',
    target: (teamId, { uid }) => `teams/${teamId}/members/${uid}`,
  },
];

for (const { label, path, open, dialogName, switched, target } of CASES) {
  test(`${label}を開いた後にアクティブチームが変わると、閉じて何も保存しない`, async ({
    page,
    request,
    account,
  }) => {
    const paths = account.teamIds.map((id) => target(id, account));
    const read = () => Promise.all(paths.map((p) => readFields(request, p)));

    await page.goto('/');
    await page.waitForFunction(
      () =>
        (window as Window & { __firebaseEmulatorsConnected?: boolean })
          .__firebaseEmulatorsConnected === true,
      { timeout: 10000 }
    );
    await signInWithEmulator(page, account.email, PASSWORD);
    await page.goto(path);

    const before = await read();
    expect(before).not.toContain(null);
    await open(page);
    const dialog = page.getByRole('dialog', { name: dialogName });
    await expect(dialog).toBeVisible();

    // 別のタブでのチーム切り替えと同じく、users/{uid}.currentTeamId を書き換える
    await setActiveTeam(request, account.uid, account.teamIds[1]);

    // 切替先だけの表示が出た（チームの変更を画面が処理した）後で、ダイアログと保存内容を確かめる
    await expect(page.getByText(switched).filter({ visible: true }).first()).toBeVisible({
      timeout: 15000,
    });
    await expect(dialog).toBeHidden();
    expect(await read()).toEqual(before);
  });
}
