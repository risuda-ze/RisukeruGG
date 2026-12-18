import { test, expect } from '@playwright/test';
import { signInWithEmulator } from '../helpers/auth';

const FIRESTORE = 'http://localhost:8080/v1/projects/demo-risukeru/databases/(default)/documents';
const OWNER = { Authorization: 'Bearer owner' };
const LONG_REQUEST = 'teams/teamAlpha/videoRequests/e2eLongTitle';
const TITLE_LIMIT_ERROR = 'タイトルは91文字以内で入力してください';

test('動画依頼のチーム設定と初稿・完パケの入力順を確認できる', async ({ page }) => {
  await page.goto('/login');
  await signInWithEmulator(page, 'taro@example.com', 'password123');
  await page.goto('/settings/categories');
  await expect(page.getByRole('combobox', { name: '納品確認待ち' })).toBeEnabled();
  await expect(page.getByLabel('サムネ制作も依頼する')).toBeEnabled();

  await page.goto('/video-requests');
  await page.getByRole('button', { name: '動画を依頼する' }).click();
  await page.getByLabel('編集開始日').fill('2026-12-10');
  await page.getByLabel('初稿納期').fill('2026-12-09');
  await page.getByLabel('完パケ納期').fill('2026-12-11');
  await expect(page.getByText('初稿納期は編集開始日以降の日付を指定してください')).toBeVisible();
  const submit = page.getByRole('button', { name: '依頼を作成してDiscordへ送る' });
  await expect(submit).toBeDisabled();
  await page.getByLabel('初稿納期').fill('2026-12-10');
  await expect(submit).toBeEnabled();
});

test('AC-1: 作成フォームのタイトル欄は 91 文字で止まる', async ({ page }) => {
  await page.goto('/login');
  await signInWithEmulator(page, 'taro@example.com', 'password123');
  await page.goto('/video-requests');
  await page.getByRole('button', { name: '動画を依頼する' }).click();
  const title = page.getByLabel('タイトル', { exact: true });
  await title.fill('あ'.repeat(92));
  await expect(title).toHaveValue('あ'.repeat(91));
});

test('AC-5: 92 文字以上の既存の依頼は、タイトルを変えずに保存すると Callable を呼ばずに拒む', async ({
  page,
  request,
}) => {
  // 上限より前に作られた長いタイトルの依頼。discord.status が created なので Discord 送信のトリガーは何もしない
  const longTitle = `E2E長いタイトル${'い'.repeat(90)}`;
  const str = (v: string) => ({ stringValue: v });
  const time = (v: string) => ({ timestampValue: v });
  const res = await request.patch(`${FIRESTORE}/${LONG_REQUEST}`, {
    headers: OWNER,
    data: {
      fields: {
        teamId: str('teamAlpha'),
        title: str(longTitle),
        editorDiscordIds: { arrayValue: { values: [str('400000000000000001')] } },
        videoType: str('long'),
        summary: str('E2E用'),
        projectManagementUrl: str('https://example.com/pm'),
        titleIdea: str('仮'),
        startAt: time('2026-12-09T15:00:00Z'),
        firstDraftDueAt: time('2026-12-14T15:00:00Z'),
        finalPackageDueAt: time('2026-12-19T15:00:00Z'),
        status: str('in_progress'),
        discordTransport: str('integrated'),
        discord: { mapValue: { fields: { status: str('created') } } },
        createdBy: str('e2e'),
        createdAt: time('2026-12-01T00:00:00Z'),
        updatedAt: time('2026-12-01T00:00:00Z'),
      },
    },
  });
  expect(res.ok()).toBe(true);
  try {
    let callableCalls = 0;
    page.on('request', (req) => {
      if (req.url().includes('updateVideoRequest')) callableCalls++;
    });
    await page.goto('/login');
    await signInWithEmulator(page, 'taro@example.com', 'password123');
    await page.goto('/video-requests');
    const card = page.locator('.space-y-3', {
      has: page.getByRole('heading', { name: longTitle }),
    });
    await card.getByRole('button', { name: '依頼内容を編集' }).click();

    const form = page.locator('form', { has: page.getByText('動画依頼を編集する') });
    await expect(form.getByLabel('タイトル', { exact: true })).toHaveValue(longTitle);
    await form.getByRole('button', { name: '変更を保存してDiscordへ通知' }).click();
    await expect(form.getByText(TITLE_LIMIT_ERROR)).toBeVisible();
    await expect(form).toBeVisible();
    expect(callableCalls).toBe(0);
  } finally {
    await request.delete(`${FIRESTORE}/${LONG_REQUEST}`, { headers: OWNER });
  }
});

// 動画もサムネも確認待ちの依頼で、メンバーのみの操作がすべて出る状態にする
const MEMBER_ONLY_BUTTONS = [
  '依頼内容を編集',
  'メンバー共有資料URLを追加',
  '動画の修正を依頼',
  '動画を承認して完了',
  'サムネの修正を依頼',
  'サムネを承認して完了',
];
for (const user of [
  { role: 'スタッフ', email: 'kenta@example.com', id: 'e2eButtonsStaff', shown: false },
  { role: 'メンバー', email: 'taro@example.com', id: 'e2eButtonsMember', shown: true },
]) {
  test(`${user.role}の依頼カードに、メンバーのみの操作ボタンが${user.shown ? '出る' : '出ない'}`, async ({
    page,
    request,
  }) => {
    const path = `teams/teamAlpha/videoRequests/${user.id}`;
    const title = `E2E操作ボタン${user.role}`;
    const str = (v: string) => ({ stringValue: v });
    const time = (v: string) => ({ timestampValue: v });
    // discord.status が created なので Discord 送信のトリガーは何もしない
    const res = await request.patch(`${FIRESTORE}/${path}`, {
      headers: OWNER,
      data: {
        fields: {
          teamId: str('teamAlpha'),
          title: str(title),
          editorDiscordIds: { arrayValue: { values: [str('400000000000000001')] } },
          videoType: str('long'),
          summary: str('E2E用'),
          projectManagementUrl: str('https://example.com/pm'),
          titleIdea: str('仮'),
          firstDraftDueAt: time('2026-12-14T15:00:00Z'),
          finalPackageDueAt: time('2026-12-19T15:00:00Z'),
          status: str('review_requested'),
          thumbnailStatus: str('review_requested'),
          discordTransport: str('integrated'),
          discord: { mapValue: { fields: { status: str('created') } } },
          createdBy: str('e2e'),
          createdAt: time('2026-12-01T00:00:00Z'),
          updatedAt: time('2026-12-01T00:00:00Z'),
        },
      },
    });
    expect(res.ok()).toBe(true);
    try {
      await page.goto('/login');
      await signInWithEmulator(page, user.email, 'password123');
      await page.goto('/video-requests');
      const card = page.locator('.space-y-3', {
        has: page.getByRole('heading', { name: title }),
      });
      // カードの表示を待ってから、ボタンの有無を見る
      await expect(card.getByRole('heading', { name: title })).toBeVisible();
      for (const name of MEMBER_ONLY_BUTTONS) {
        const button = card.getByRole('button', { name });
        if (user.shown) await expect(button).toBeVisible();
        else await expect(button).toHaveCount(0);
      }
    } finally {
      await request.delete(`${FIRESTORE}/${path}`, { headers: OWNER });
    }
  });
}

test('AC-1・AC-2a: メンバーがメンバー共有資料URLを登録すると、見出しと共有資料1のリンクが出る', async ({
  page,
  request,
}) => {
  const path = 'teams/teamAlpha/videoRequests/e2eMemberResource';
  const title = 'E2Eメンバー共有資料';
  const url = 'https://drive.google.com/x';
  const str = (v: string) => ({ stringValue: v });
  const time = (v: string) => ({ timestampValue: v });
  // 未完了で共有資料 0 件の依頼。discord.status が created なので Discord 送信のトリガーは何もしない
  const res = await request.patch(`${FIRESTORE}/${path}`, {
    headers: OWNER,
    data: {
      fields: {
        teamId: str('teamAlpha'),
        title: str(title),
        editorDiscordIds: { arrayValue: { values: [str('400000000000000001')] } },
        videoType: str('long'),
        summary: str('E2E用'),
        projectManagementUrl: str('https://example.com/pm'),
        titleIdea: str('仮'),
        firstDraftDueAt: time('2026-12-14T15:00:00Z'),
        finalPackageDueAt: time('2026-12-19T15:00:00Z'),
        memberResourceUrls: { arrayValue: {} },
        status: str('in_progress'),
        discordTransport: str('integrated'),
        discord: { mapValue: { fields: { status: str('created') } } },
        createdBy: str('e2e'),
        createdAt: time('2026-12-01T00:00:00Z'),
        updatedAt: time('2026-12-01T00:00:00Z'),
      },
    },
  });
  expect(res.ok()).toBe(true);
  try {
    await page.goto('/login');
    await signInWithEmulator(page, 'taro@example.com', 'password123');
    await page.goto('/video-requests');
    const card = page.locator('.space-y-3', { has: page.getByRole('heading', { name: title }) });
    const add = card.getByRole('button', { name: 'メンバー共有資料URLを追加' });
    await expect(add).toBeVisible();
    await expect(card.getByText('オーナー')).toHaveCount(0);

    await add.click();
    await card.getByLabel('共有資料URL（プロジェクトファイル・素材など）').fill(url);
    await card.getByRole('button', { name: '登録する' }).click();
    await expect(card.getByText('メンバー共有資料（1件）')).toBeVisible();
    await expect(card.getByRole('link', { name: /共有資料1/ })).toHaveAttribute('href', url);
  } finally {
    await request.delete(`${FIRESTORE}/${path}`, { headers: OWNER });
  }
});
