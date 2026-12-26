import { test, expect } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';

/**
 * AI 相談の提案の登録が途中で失敗したときの表示（emulator プロジェクト専用。ai-chat-partial-register AC-1・AC-2）
 *
 * Emulator + シード（scripts/seed.mjs）が必要。AI は呼ばず、固定の応答を返す。
 * スケジュールを 1 件足す。ほかの spec の画面に出ないよう、過去の日時にする。
 */

test.use({ viewport: { width: 1440, height: 900 } });
// ログインと Functions（createSchedule）の初回呼び出しを待つため、既定の 30 秒では足りないことがある
test.describe.configure({ timeout: 90_000 });

test('メンバー: まとめて登録の途中で失敗すると、登録できた分・理由・残りが出て、残りを登録し直せる', async ({
  page,
}) => {
  const title = `[E2E] AI相談 ${Date.now()}`;
  const proposals = [
    {
      type: 'schedule',
      title,
      startAt: '2020-01-15T20:00:00',
      endAt: '2020-01-15T22:00:00',
    },
    // 存在しないタスクの更新（操作層が失敗する）
    { type: 'task_update', taskId: 'e2e-missing-task', changes: { title: '変更後' } },
  ];
  await page.route('**/api/ai/chat', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/plain',
      body: `提案だよ\n${proposals
        .map((p) => `%%PROPOSAL%%${JSON.stringify(p)}%%/PROPOSAL%%`)
        .join('\n')}`,
    })
  );

  await page.goto('/');
  await page.waitForFunction(
    () =>
      (window as Window & { __firebaseEmulatorsConnected?: boolean })
        .__firebaseEmulatorsConnected === true,
    { timeout: 10000 }
  );
  await signInWithEmulator(page, 'taro@example.com', 'password123');
  await page.goto('/chat');

  await page.locator('textarea').fill('まとめて登録したい');
  // タスクを読み終えるまで送信ボタンは押せない
  await expect(page.locator('button[type="submit"]')).toBeEnabled({ timeout: 15000 });
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'まとめて登録する（2件）' }).click();

  // AC-1: 登録できた分・理由・残りの 3 行が、この順で 1 通のメッセージに出る
  const reason = '❌ 更新対象のタスクが見つかりません';
  const rest =
    '残りの提案 1 件は「もう一度登録する」で登録できるよ。直すなら「修正する」を押してね。';
  const retry = page.getByRole('button', { name: 'もう一度登録する（1件）' });
  // 保存は Functions（createSchedule）経由。Emulator の初回呼び出しは起動待ちで数十秒かかることがある
  await expect(retry).toBeVisible({ timeout: 45_000 });
  // 改行は空白 1 つとして比べる（toHaveText の既定）
  const lastMessage = page.locator('span.whitespace-pre-wrap').last();
  await expect(lastMessage).toHaveText(
    `「${title}」をスケジュールに追加したよ。 ${reason} ${rest}`
  );
  await expect(page.getByRole('button', { name: '修正する' })).toBeVisible();
  const registered = page.getByText('登録済み', { exact: true });
  await expect(registered).toHaveCount(1);
  await expect(page.getByText(title, { exact: true }).locator('xpath=../..')).toContainText(
    '登録済み'
  );
  await expect(page.getByText('登録に失敗しました。もう一度お試しください。')).toHaveCount(0);
  await expect(page.locator('textarea')).toHaveAttribute(
    'placeholder',
    '「OK」で登録、修正内容も話せます'
  );

  // AC-2: 残りだけを登録し直す。足されるメッセージは理由と残りの 2 行
  await retry.click();
  await expect(lastMessage).toHaveText(`${reason} ${rest}`);
  await expect(retry).toBeVisible();
  await expect(registered).toHaveCount(1);
});
