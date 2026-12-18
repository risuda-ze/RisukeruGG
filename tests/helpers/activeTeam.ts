/**
 * シードユーザーのアクティブチームを Firestore Emulator に直接置くヘルパー
 */
import { expect } from '@playwright/test';
import type { APIRequestContext } from '@playwright/test';

const FIRESTORE = 'http://localhost:8080/v1/projects/demo-risukeru/databases/(default)/documents';
const OWNER = { Authorization: 'Bearer owner' };

/**
 * アクティブチームを users/{uid}.currentTeamId に直接置く（Emulator は Bearer owner でルールを迂回できる）。
 * 切替の UI を使うと、switchActiveTeam の Functions Emulator の初回起動と再読み込みを待つことになる。
 */
export async function setActiveTeam(request: APIRequestContext, uid: string, teamId: string) {
  const res = await request.patch(`${FIRESTORE}/users/${uid}?updateMask.fieldPaths=currentTeamId`, {
    headers: OWNER,
    data: { fields: { currentTeamId: { stringValue: teamId } } },
  });
  expect(res.ok()).toBe(true);
}
