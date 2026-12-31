// 移行スクリプト（scripts/delete-discord-webhook-url.mjs）を Firestore Emulator で確かめる。
// 実行方法は vitest.emulator.config.ts を参照。本番適用が済んだら、スクリプトと一緒に削除する。
import { spawnSync } from 'node:child_process';
import { beforeAll, beforeEach, expect, it } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

import { run } from '../../scripts/delete-discord-webhook-url.mjs';

// 全チームが対象のスクリプトなので、seed のある demo-risukeru とは別のプロジェクトで確かめる
const PROJECT = 'demo-discord-webhook';
const SCRIPT = 'scripts/delete-discord-webhook-url.mjs';
const URL_VALUE = 'https://discord.com/api/webhooks/1/secret-token';
const config = (team: string) => `teams/${team}/discord/config`;
const DOCS: Record<string, Record<string, unknown>> = {
  [config('only1')]: { webhookUrl: URL_VALUE, notifyOnTaskCreate: false },
  [config('only2')]: { webhookUrl: URL_VALUE, channelId: '' },
  [config('bot')]: { webhookUrl: URL_VALUE, guildId: 'g1', channelId: 'c1' },
  [config('empty')]: { webhookUrl: '', channelId: 'c2' },
  [config('none')]: { guildId: 'g3', channelId: 'c3' },
  // 対象外のパス
  'teams/other/discord/another': { webhookUrl: URL_VALUE },
  'users/u1/discord/config': { webhookUrl: URL_VALUE },
};

let db: Firestore;
let lines: string[] = [];
const all = async () =>
  Object.fromEntries(
    await Promise.all(Object.keys(DOCS).map(async (p) => [p, (await db.doc(p).get()).data()]))
  );
const output = () => lines.join('\n');
const migrate = (apply = false) => {
  lines = [];
  return run(db, { apply, log: (line: string) => lines.push(line) });
};
const cli = (...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GCLOUD_PROJECT: PROJECT },
  });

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
  await Promise.all(Object.entries(DOCS).map(([p, data]) => db.doc(p).set(data)));
});

it('AC-14: 引数なしは件数と Webhook だけのパスを出し、URL を出さず何も変えない', async () => {
  const res = cli();
  expect(res.status).toBe(0);
  expect(res.stdout).toContain(`プロジェクト ${PROJECT}`);
  expect(res.stdout).toContain('対象: 4 件');
  expect(res.stdout).toContain('Webhook だけ: 2 件');
  expect(res.stdout).toContain('Bot 接続済み: 1 件');
  expect(res.stdout).toContain('空の値: 1 件');
  expect(res.stdout).toContain(config('only1'));
  expect(res.stdout).toContain(config('only2'));
  expect(res.stdout + res.stderr).not.toContain('secret-token');
  expect(await all()).toEqual(DOCS);
  // 子プロセスでの firebase-admin の読み込みは、既定の 5 秒を超えることがある
}, 30_000);

it('AC-15・AC-16: --apply は対象の webhookUrl だけを消し、対象外のパスは変えない', async () => {
  expect(await migrate(true)).toBe(0);
  expect(output()).toContain('対象: 4 件');
  expect(output()).not.toContain('secret-token');
  expect(await all()).toEqual({
    ...DOCS,
    [config('only1')]: { notifyOnTaskCreate: false },
    [config('only2')]: { channelId: '' },
    [config('bot')]: { guildId: 'g1', channelId: 'c1' },
    [config('empty')]: { channelId: 'c2' },
  });

  expect(await migrate()).toBe(0);
  expect(output()).toContain('対象: 0 件');
});

it('AC-17: 知らない引数は終了コード 1 で、書き込まない', async () => {
  const res = cli('--aply');
  expect(res.status).toBe(1);
  expect(res.stderr).toContain('知らない引数: --aply');
  expect(await all()).toEqual(DOCS);
}, 30_000);
