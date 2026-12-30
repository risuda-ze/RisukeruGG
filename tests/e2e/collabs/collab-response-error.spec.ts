import { test, expect } from '@playwright/test';

/**
 * 公開回答フォームは、768px 未満でも送信の失敗の理由を Step3 に表示し、入力内容を残す（CO-035）。
 * Emulator + シード（scripts/seed.mjs）が必要。応答を差し替えるため、データは変更しない。
 */

test.use({ viewport: { width: 390, height: 844 } });

const MESSAGE = '候補日程が変更されました。ページを開き直して回答してください';

test('768px 未満で送信が拒否されると Step3 に理由を表示し、入力内容を残す', async ({ page }) => {
  const sent: unknown[] = [];
  await page.route('**/respondToCollab', (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({
      status: 400,
      headers: { 'Access-Control-Allow-Origin': '*' },
      json: { error: { status: 'INVALID_ARGUMENT', message: MESSAGE } },
    });
  });
  // シードの collab006 は期限が過ぎているため、期限前の時刻にして開く
  await page.clock.setFixedTime(new Date('2026-06-15T12:00:00+09:00'));
  await page.goto('/collab/teamAlpha__collab006');

  await page.getByRole('textbox', { name: 'お名前' }).fill('ゲスト');
  await page.getByRole('button', { name: '次へ' }).click();
  await page.getByRole('button', { name: '○ OK' }).first().click();
  await page.getByRole('button', { name: '次へ' }).click();
  const note = page.getByRole('textbox', { name: 'コメントがあればどうぞ（任意）' });
  await note.fill('よろしくお願いします');
  await page.getByRole('button', { name: '回答を送信する' }).click();
  await page.getByRole('button', { name: 'このまま送信する' }).click();

  await expect(page.getByText(MESSAGE).filter({ visible: true })).toBeVisible();
  await expect(note).toHaveValue('よろしくお願いします');
  await expect(page.getByText('回答を送信しました')).toHaveCount(0);

  // 名前・日程の回答が残っていれば、送り直す内容は 1 回目と同じになる
  // 失敗の後は確認が閉じ、送信ボタンに戻る
  await page.getByRole('button', { name: '回答を送信する' }).click();
  await page.getByRole('button', { name: 'このまま送信する' }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toEqual(sent[0]);
});
