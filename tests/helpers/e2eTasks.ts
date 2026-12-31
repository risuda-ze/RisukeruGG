// spec が作ったタスクを Firestore Emulator から直接消すヘルパー
import { expect } from '@playwright/test';
import type { APIRequestContext } from '@playwright/test';

const FIRESTORE_ROOT = 'http://localhost:8080/v1';
const TEAM_ALPHA = `${FIRESTORE_ROOT}/projects/demo-risukeru/databases/(default)/documents/teams/teamAlpha`;
const OWNER = { Authorization: 'Bearer owner' };

/**
 * 配信チームαの、タイトルが「E2E」で始まるタスクを消す（シードのタスクは始まらない）。
 * 残ると、タスクの件数や「締切が近いタスク」の並びを前提にする spec（gantt/list.spec.ts）が落ちる。
 */
export async function deleteE2ETaskItems(request: APIRequestContext) {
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
}
