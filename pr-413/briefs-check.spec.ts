// レビュー用（git 管理外）: AC-95 後半。旧ブリーフ画面でブリーフの作成・工程の完了ができることを操作して確かめる
import { test, expect } from '@playwright/test';
import { signInWithEmulator } from '../../tests/helpers/auth';

const TAG = process.env.SHOT_TAG ?? 'after';
const TITLE = `PR413 一次レビュー確認 ${TAG}`;
const FS = 'http://localhost:8080/v1/projects/demo-risukeru/databases/(default)/documents';
const OWNER = { headers: { Authorization: 'Bearer owner' } };

test.use({ viewport: { width: 1440, height: 900 } });

test('旧ブリーフの作成・工程の完了', async ({ page, request }) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('response', (r) => {
    if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${r.url()}`);
  });
  page.on('requestfailed', (r) => /Firestore\/Listen\/channel/.test(r.url()) && r.failure()?.errorText === 'net::ERR_ABORTED' ? 0 : problems.push(`failed ${r.url()} ${r.failure()?.errorText}`));
  page.on('dialog', (d) => d.accept());

  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, 'taro@example.com', 'password123');
  const before = problems.length;

  await page.goto('/briefs');
  await page.getByRole('button', { name: '新しいブリーフ' }).first().click();
  await page.getByLabel('タイトル').fill(TITLE);
  await page.getByRole('button', { name: '作成する' }).click();
  await page.waitForURL(/\/briefs\/[^/]+$/);
  await expect(page.getByText(TITLE).first()).toBeVisible({ timeout: 15000 });
  const briefId = page.url().split('/').pop()!;
  await page.screenshot({ path: `review-artifacts/pr-413/${TAG}-briefs-1-created.png` });

  await page.getByRole('button', { name: '工程', exact: true }).click();
  await page.getByLabel('工程名').fill('撮影');
  await page.getByRole('button', { name: '追加する' }).click();
  await expect(page.getByRole('button', { name: '完了にする', exact: true })).toBeVisible();
  await page.screenshot({ path: `review-artifacts/pr-413/${TAG}-briefs-2-step-added.png` });

  // Firestore の値（チーム ID は collectionGroup で探さず、ブリーフのパスを画面の ID から引く）
  const teams = await (await request.get(`${FS}/teams?pageSize=50`, OWNER)).json();
  let teamPath = '';
  for (const t of teams.documents ?? []) {
    const r = await request.get(`${FS}/${t.name.split('/documents/')[1]}/briefs/${briefId}`, OWNER);
    if (r.ok()) teamPath = t.name.split('/documents/')[1];
  }
  expect(teamPath).not.toBe('');
  const stepsOf = async () =>
    (await (await request.get(`${FS}/${teamPath}/briefs/${briefId}/steps`, OWNER)).json())
      .documents as { fields: Record<string, { stringValue?: string; nullValue?: null }> }[];
  const statusBefore = (await stepsOf())[0]!.fields.status!.stringValue;

  await page.getByRole('button', { name: '完了にする', exact: true }).click();
  const doneButton = page.getByRole('button', { name: '完了済み', exact: true });
  await expect(doneButton).toBeVisible();
  // 表示が落ち着いてから撮る: チェックの表示、進捗バーが端まで、動いている transition が無い
  await expect(doneButton.locator('svg')).toBeVisible();
  await expect(page.getByRole('progressbar').first()).toHaveAttribute('aria-valuenow', /.+/);
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  await page.mouse.move(700, 700);
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  await page.screenshot({ path: `review-artifacts/pr-413/${TAG}-briefs-3-step-done.png` });

  const step = (await stepsOf())[0]!;
  const brief = await (await request.get(`${FS}/${teamPath}/briefs/${briefId}`, OWNER)).json();
  console.log(
    JSON.stringify({
      tag: TAG,
      teamPath,
      briefId,
      stepStatus: `${statusBefore} -> ${step.fields.status!.stringValue}`,
      stepDiscordMessageId: step.fields.discordMessageId ?? '(項目なし)',
      briefDiscord: brief.fields.discord ?? '(項目なし)',
    })
  );

  // 後片付け: 画面の「削除」で消す
  await page.getByRole('button', { name: '削除', exact: true }).click();
  await page.waitForURL(/\/briefs$/);
  const gone = await request.get(`${FS}/${teamPath}/briefs/${briefId}`, OWNER);
  expect(gone.status()).toBe(404);
  expect((await stepsOf()) ?? []).toEqual([]);

  console.log(JSON.stringify({ tag: TAG, problems: problems.slice(before) }));
  expect(problems.slice(before)).toEqual([]);
});
