/**
 * emulator プロジェクトの実行開始時の前提づくり（playwright.config.ts の emulator-setup プロジェクト）
 *
 * 前の実行が途中で止まると、共有のデータ（シードのユーザー・チーム）が書き換わったまま残り、別の spec の前提を崩す。
 * 止まり方（失敗・タイムアウト・中断）に依らないよう、後片付けではなく実行の前に揃える。
 */
import { test as setup, expect } from '@playwright/test';
import { fetchEmulatorUser } from '../helpers/auth';
import { setActiveTeam } from '../helpers/activeTeam';

const FIRESTORE_ROOT = 'http://localhost:8080/v1';
const TEAM_ALPHA = `${FIRESTORE_ROOT}/projects/demo-risukeru/databases/(default)/documents/teams/teamAlpha`;
const OWNER = { Authorization: 'Bearer owner' };

setup('taro のアクティブチームを配信チームαに揃える', async ({ request }) => {
  const user = await fetchEmulatorUser(request, 'taro@example.com', 'password123');
  await setActiveTeam(request, user.localId, 'teamAlpha');
});

// spec が作るタスクのタイトルは「E2E」で始まる（シードのタスクは始まらない）。残ると、タスクの件数や
// 「締切が近いタスク」の並びを前提にする別の spec（gantt/list.spec.ts）が落ちる
setup('配信チームαに残った E2E のタスクを消す', async ({ request }) => {
  const title = (op: string, stringValue: string) => ({
    fieldFilter: { field: { fieldPath: 'title' }, op, value: { stringValue } },
  });
  const res = await request.post(`${TEAM_ALPHA}:runQuery`, {
    headers: OWNER,
    data: {
      structuredQuery: {
        from: [{ collectionId: 'taskItems' }],
        where: {
          compositeFilter: {
            op: 'AND',
            filters: [title('GREATER_THAN_OR_EQUAL', 'E2E'), title('LESS_THAN', 'E2F')],
          },
        },
      },
    },
  });
  expect(res.ok()).toBe(true);
  // 0 件のときは document の無い要素が 1 つ返る
  const rows = (await res.json()) as { document?: { name: string } }[];
  for (const { document } of rows) {
    if (!document) continue;
    const deleted = await request.delete(`${FIRESTORE_ROOT}/${document.name}`, { headers: OWNER });
    expect(deleted.ok()).toBe(true);
  }
});
