import { test, expect } from '@playwright/test';
import { signInWithEmulator } from '../../helpers/auth';
import { deleteE2ETaskItems } from '../../helpers/e2eTasks';

// AI 相談の応答に読み取れない提案があるときの表示（emulator 専用。AI-011-1〜AI-011-4）。AI は呼ばず固定の応答を返す
// Emulator + シード（scripts/seed.mjs）が必要。作ったタスクは最後に消す（タイトルは「E2E」で始める）

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ timeout: 90_000 });

test.afterEach(async ({ request }) => deleteE2ETaskItems(request));

const TITLE = 'E2E 有効タスク';
const block = (p: object) => `%%PROPOSAL%%${JSON.stringify(p)}%%/PROPOSAL%%`;
const valid = block({ type: 'task', title: TITLE });
const invalid = block({
  type: 'schedule',
  title: '無効予定',
  startAt: '2026-12-15',
  endAt: '2026-12-15',
});

test('読み取れない提案は文言で伝えてカードに出さず、その後の「OK」で前の提案を登録しない', async ({
  page,
}) => {
  const replies = [`本文\n${invalid}\n${valid}`, valid, invalid, 'どの提案のこと？'];
  let calls = 0;
  await page.route('**/api/ai/chat', (route) =>
    route.fulfill({ status: 200, contentType: 'text/plain', body: replies[calls++] })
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

  const textarea = page.locator('textarea');
  const send = page.locator('button[type="submit"]');
  const register = page.getByRole('button', { name: '登録する' });
  const unreadable = page.getByText(
    '❌ 読み取れなかった提案があるよ。その分は登録できないから、もう一度頼んでね。',
    { exact: true }
  );
  async function say(text: string) {
    await textarea.fill(text);
    // タスクを読み終えるまで送信ボタンは押せない
    await expect(send).toBeEnabled({ timeout: 15000 });
    await send.click();
  }

  // AC-2: 本文・文言・カードの順に出て、読み取れた提案だけを登録できる
  await say('まとめて登録したい');
  await expect(register).toBeEnabled();
  await expect(unreadable).toHaveCount(1);
  await expect(page.getByText('無効予定')).toHaveCount(0);
  const top = async (text: string) =>
    (await page.getByText(text, { exact: true }).boundingBox())?.y ?? NaN;
  const noticeTop = (await unreadable.boundingBox())?.y ?? NaN;
  expect(await top('本文')).toBeLessThan(noticeTop);
  expect(noticeTop).toBeLessThan(await top(TITLE));
  await register.click();
  await expect(page.getByText(`「${TITLE}」をタスクに追加したよ`)).toBeVisible({ timeout: 15000 });

  // AC-12: 読み取れない提案だけの応答で、確認待ちのカードが消える。「OK」は登録せず AI に送る
  await say('もう一つ');
  await expect(register).toBeEnabled();
  await say('直して');
  await expect(unreadable).toHaveCount(2);
  await expect(register).toHaveCount(0);
  await expect(textarea).toHaveAttribute('placeholder', 'メッセージを入力...');
  await say('OK');
  await expect(page.getByText('どの提案のこと？')).toBeVisible();
  expect(calls).toBe(4);
  await expect(page.getByText(/をタスクに追加したよ/)).toHaveCount(1);
});
