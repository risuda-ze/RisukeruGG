// 削除スクリプト（scripts/delete-legacy-task-data.mjs）を Firestore Emulator で確かめる。
// 実行方法は vitest.emulator.config.ts を参照。本番適用が済んだら、スクリプトと一緒に削除する。
import { spawnSync } from 'node:child_process';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';

import { run } from '../../scripts/delete-legacy-task-data.mjs';

// 全チームが対象のスクリプトなので、seed のある demo-risukeru とは別のプロジェクトで確かめる
const PROJECT = 'demo-legacy-task-data';
const SCRIPT = 'scripts/delete-legacy-task-data.mjs';
const SECRET = 'secret-title';
const record = { appliedAt: Timestamp.fromMillis(0) };
const data = { title: SECRET };

// 移行済みのチームと、解散したチーム（teams/gone のドキュメントは無い）の旧データ
const OLD: Record<string, Record<string, unknown>> = {
  'teams/done/tasks/t1': data,
  'teams/done/tasks/t1/comments/c1': data,
  'teams/done/briefs/b1': data,
  'teams/done/briefs/b1/steps/s1': data,
  'teams/done/briefs/b1/steps/s1/comments/c1': data,
  'teams/done/briefs/b1/briefEvents/e1': data,
  // 親のドキュメントが無く配下だけ残るもの
  'teams/done/briefs/lost/steps/s1': data,
  'teams/done/briefs/b1/steps/lost/comments/c1': data,
  'teams/done/migrations/taskItems': record,
  'teams/gone/tasks/t1': data,
  'teams/gone/briefs/b1/steps/s1': data,
};
const KEEP: Record<string, Record<string, unknown>> = {
  'teams/done': data,
  'teams/done/taskItems/t1': data,
  'teams/done/taskItems/t1/comments/c1': data,
  'teams/done/taskItemEvents/e1': data,
  'teams/done/playbooks/p1': data,
  'teams/done/categories/c1': data,
  'teams/done/taskStatuses/s1': data,
  'teams/done/members/m1': data,
  'teams/done/schedules/s1': data,
  'teams/done/videoRequests/v1': data,
  'teams/done/videoRequests/v1/discordEvents/e1': data,
  // teams/{teamId} の直下でない同じ名前のコレクション
  'teams/done/taskItems/t1/tasks/x': data,
  'teams/done/playbooks/p1/briefs/x': data,
  'users/u1/tasks/x': data,
  'tasks/x': data,
  'briefs/x': data,
  'migrations/taskItems': record,
};
// 移行の記録が無いチーム
const BLOCKED: Record<string, Record<string, unknown>> = {
  'teams/notyet': data,
  'teams/notyet/tasks/t1': data,
  'teams/notyet/briefs/b1/steps/s1': data,
};

let db: Firestore;
let lines: string[] = [];
const output = () => lines.join('\n');
const execute = (apply = false) => {
  lines = [];
  return run(db, { apply, log: (line: string) => lines.push(line) });
};
const cli = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GCLOUD_PROJECT: PROJECT, ...env },
  });
const seed = (docs: Record<string, Record<string, unknown>>) =>
  Promise.all(Object.entries(docs).map(([p, d]) => db.doc(p).set(d)));
const remaining = async (docs: Record<string, unknown>) => {
  const snaps = await db.getAll(...Object.keys(docs).map((p) => db.doc(p)));
  return snaps.filter((s) => s.exists).map((s) => s.ref.path);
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
  await seed({ ...OLD, ...KEEP });
});

afterEach(() => {
  vi.restoreAllMocks();
});

it('AC-1・AC-5: 引数なしは接続先と件数を出し、中身を出さず何も消さない', async () => {
  const res = cli([]);
  expect(res.status).toBe(0);
  expect(res.stdout).toContain(`プロジェクト ${PROJECT}`);
  expect(res.stdout).toContain('【dry-run】');
  expect(res.stdout).toContain(
    '[teams/done]: tasks 1 件 / tasks/comments 1 件 / briefs 1 件 / briefs/briefEvents 1 件 / briefs/steps 2 件 / briefs/steps/comments 2 件 / migrations 1 件'
  );
  expect(res.stdout).toContain(
    '[teams/gone] 解散したチーム（ドキュメント無し）: tasks 1 件 / briefs 0 件 / briefs/steps 1 件'
  );
  expect(res.stdout).toContain('対象: 11 件（チーム 2 件）');
  expect(res.stdout + res.stderr).not.toContain(SECRET);
  expect(await remaining(OLD)).toHaveLength(Object.keys(OLD).length);
  // 子プロセスでの firebase-admin の読み込みは、負荷があると 1 回で 30 秒を超える（起動 1 回あたり 60 秒）
}, 60_000);

it('AC-2・AC-3・AC-5・AC-6: --apply は旧データだけを消し、流し直すと対象は 0 件', async () => {
  expect(await execute(true)).toBe(0);
  expect(await remaining(OLD)).toEqual([]);
  expect(await remaining(KEEP)).toEqual(Object.keys(KEEP));

  expect(await execute()).toBe(0);
  expect(output()).toContain('対象: 0 件');
});

it('AC-4: 移行の記録が無いチームは消さず、パスと件数を出して終了コード 1', async () => {
  await seed(BLOCKED);

  for (const apply of [false, true]) {
    expect(await execute(apply)).toBe(1);
    expect(output()).toContain(
      '[teams/notyet] 移行の記録が無いため消さない: tasks 1 件 / briefs 0 件 / briefs/steps 1 件'
    );
  }
  expect(await remaining(BLOCKED)).toEqual(Object.keys(BLOCKED));
  expect(await remaining(OLD)).toEqual([]);
});

it('AC-7・AC-10: 削除に失敗したら成功と出さず、記録を残して流し直しで消し切る', async () => {
  const original = db.recursiveDelete.bind(db);
  vi.spyOn(db, 'recursiveDelete').mockImplementation((ref) =>
    ref.id === 'briefs' ? Promise.reject(new Error('削除の失敗')) : original(ref)
  );

  await expect(execute(true)).rejects.toThrow('削除の失敗');
  expect(output()).not.toContain('削除が終わりました');
  expect(await remaining({ 'teams/done/migrations/taskItems': 0 })).toHaveLength(1);

  vi.restoreAllMocks();
  expect(await execute(true)).toBe(0);
  expect(await remaining(OLD)).toEqual([]);
});

it('AC-8: 500 件を超える旧データもすべて消える', async () => {
  const many = Object.fromEntries(
    Array.from({ length: 600 }, (_, i) => [`teams/done/tasks/many${i}`, data])
  );
  const writer = db.bulkWriter();
  for (const [p, d] of Object.entries(many)) void writer.set(db.doc(p), d);
  await writer.close();

  expect(await execute(true)).toBe(0);
  expect(await remaining(many)).toEqual([]);
}, 60_000);

it('AC-9: 知らない引数と、接続先の設定が無いときは、終了コード 1 で何も消さない', async () => {
  const unknown = cli(['--aply']);
  expect(unknown.status).toBe(1);
  expect(unknown.stderr).toContain('知らない引数: --aply');

  const noTarget = cli(['--apply'], {
    FIRESTORE_EMULATOR_HOST: '',
    FIREBASE_SERVICE_ACCOUNT_KEY: '',
    GOOGLE_APPLICATION_CREDENTIALS: '',
  });
  expect(noTarget.status).toBe(1);
  expect(noTarget.stderr).toContain('FIREBASE_SERVICE_ACCOUNT_KEY 環境変数が設定されていません');
  expect(await remaining(OLD)).toHaveLength(Object.keys(OLD).length);
  // 子プロセスを 2 回起動する
}, 120_000);
