// ownerResourceUrls → memberResourceUrls の移行スクリプト（scripts/migrate-member-resource-urls.mjs）を
// Firestore Emulator で確かめる（変更仕様 member-resource-urls の AC-6〜AC-8）。実行方法は vitest.emulator.config.ts を参照。
// 本番適用が済んだら、スクリプトと一緒に削除する。
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

import { run } from '../../scripts/migrate-member-resource-urls.mjs';

const PROJECT = 'demo-risukeru';
const T = 'team-a';

let db: Firestore;
let lines: string[] = [];
const ref = (id: string) => db.doc(`teams/${T}/videoRequests/${id}`);
const data = async (id: string) => (await ref(id).get()).data();
const all = async () =>
  Object.fromEntries(
    await Promise.all(['A', 'B', 'C', 'D', 'E'].map(async (id) => [id, await data(id)]))
  );
const output = () => lines.join('\n');

async function migrate(apply = false) {
  lines = [];
  return run(db, { apply, log: (line: string) => lines.push(line) });
}

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw new Error('FIRESTORE_EMULATOR_HOST が無い。firebase emulators:exec から実行する');
  db = getFirestore(getApps()[0] ?? initializeApp({ projectId: PROJECT }));
});

beforeEach(async () => {
  const res = await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  expect(res.ok).toBe(true);
  await ref('A').set({ title: 'A', ownerResourceUrls: ['https://a', 'https://b'] });
  await ref('B').set({ title: 'B', ownerResourceUrls: [] });
  await ref('C').set({
    title: 'C',
    ownerResourceUrls: ['https://a'],
    memberResourceUrls: ['https://c'],
  });
  await ref('D').set({ title: 'D', ownerResourceUrls: 'x' });
  await ref('E').set({ title: 'E', memberResourceUrls: [] });
});

describe('migrate-member-resource-urls', () => {
  it('AC-6: dry-run は件数と配列でない依頼のパスを出し、終了コード 1 で何も変えない', async () => {
    const before = await all();
    expect(await migrate()).toBe(1);
    expect(output()).toContain('対象: 4 件');
    expect(output()).toContain('移す URL: 3 件');
    expect(output()).toContain('旧項目だけ消す: 1 件');
    expect(output()).toContain('配列でない（書き換えません）: 1 件');
    expect(output()).toContain(`teams/${T}/videoRequests/D: "x"`);
    expect(await all()).toEqual(before);
  });

  it('AC-7・AC-8: --apply で A・B・C を移し、D・E は変えない。流し直すと対象は D だけ', async () => {
    const before = await all();
    expect(await migrate(true)).toBe(1);

    expect(await data('A')).toEqual({
      title: 'A',
      memberResourceUrls: ['https://a', 'https://b'],
    });
    expect(await data('B')).toEqual({ title: 'B' });
    expect(await data('C')).toEqual({
      title: 'C',
      memberResourceUrls: ['https://c', 'https://a'],
    });
    expect(await data('D')).toEqual(before.D);
    expect(await data('E')).toEqual(before.E);

    expect(await migrate()).toBe(1);
    expect(output()).toContain('対象: 1 件');
    expect(output()).toContain('移す URL: 0 件');
    expect(output()).toContain('旧項目だけ消す: 0 件');
    expect(output()).toContain(`teams/${T}/videoRequests/D: "x"`);
    expect(output()).not.toMatch(/videoRequests\/[ABC]/);
  });
});
