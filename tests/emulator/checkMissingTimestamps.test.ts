// 日時の欠損の検査（scripts/check-missing-timestamps.mjs）を Firestore Emulator で確かめる。
// 実行方法は vitest.emulator.config.ts を参照。
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { checkMissingTimestamps } from '../../scripts/check-missing-timestamps.mjs';

const PROJECT = 'demo-risukeru';
const at = Timestamp.fromDate(new Date('2026-12-01T00:00:00+09:00'));
const both = { createdAt: at, updatedAt: at };
const NAMES = ['taskItems', 'taskItemEvents', 'videoRequests'];

let db: Firestore;

const put = (path: string, data: Record<string, unknown>) =>
  db.doc(`teams/check-missing/${path}`).set({ title: 't', ...data });

const readAll = async () => {
  const snaps = await Promise.all(NAMES.map((name) => db.collectionGroup(name).get()));
  return snaps.flatMap((snap) => snap.docs.map((d) => [d.ref.path, d.data()]));
};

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
  await put('taskItems/ok', both);
  await put('taskItemEvents/ok', { createdAt: at });
  await put('videoRequests/ok', both);
});

describe('日時の欠損の検査', () => {
  it('AC-30・AC-32: 欠損のパスと項目名・件数を返し、何も書き換えない', async () => {
    await put('taskItems/noCreated', { updatedAt: at });
    await put('taskItems/nullUpdated', { createdAt: at, updatedAt: null });
    await put('taskItemEvents/stringCreated', { createdAt: '2026-12-01' });
    await put('taskItemEvents/noCreated', {});
    await put('videoRequests/noUpdated', { createdAt: at });
    await put('videoRequests/noCreated', { updatedAt: at });
    const before = await readAll();

    const result = await checkMissingTimestamps(db);

    const missing = result.missing.map((m) => `${m.path} ${m.field}`).sort();
    expect(missing).toEqual(
      [
        'taskItems/noCreated createdAt',
        'taskItems/nullUpdated updatedAt',
        'taskItemEvents/stringCreated createdAt',
        'taskItemEvents/noCreated createdAt',
        'videoRequests/noUpdated updatedAt',
        'videoRequests/noCreated createdAt',
      ]
        .map((line) => `teams/check-missing/${line}`)
        .sort()
    );
    expect(result.counts).toEqual(
      Object.fromEntries(NAMES.map((name) => [name, { read: 3, missing: 2 }]))
    );
    expect(result.exitCode).toBe(1);
    expect(await readAll()).toEqual(before);
  });

  it('AC-31: 全件が日時を持てば、欠損は 0 件で終了コードは 0', async () => {
    const result = await checkMissingTimestamps(db);

    expect(result.missing).toEqual([]);
    expect(result.exitCode).toBe(0);
  });
});
