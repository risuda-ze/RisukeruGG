// 開始前リマインダーの重複防止（IN-003-3）を、Firestore Emulator の実際の create の競合で確かめる。
// 差し替えるのは Discord への送信だけ。実行方法は vitest.emulator.config.ts を参照。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';

const send = vi.hoisted(() => vi.fn(async (_channelId: string, _payload: unknown) => 'm1'));
vi.mock('../../functions/src/discord/rest', () => ({ sendMessage: send }));

import { scheduleReminders } from '../../functions/src/notifications/scheduleReminders';

const TEAM = `reminder-test-${Date.now()}`;
let db: Firestore;

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw new Error('FIRESTORE_EMULATOR_HOST が無い。firebase emulators:exec から実行する');
  db = getFirestore(getApps()[0] ?? initializeApp({ projectId: 'demo-risukeru' }));
  // teams の一覧に出るのは、ドキュメントがあるチームだけ
  await db.doc(`teams/${TEAM}`).set({});
  await db.doc(`teams/${TEAM}/discord/config`).set({ channelId: TEAM });
  await db.doc(`teams/${TEAM}/schedules/s1`).set({
    title: '配信',
    startAt: Timestamp.fromDate(new Date('2026-12-10T13:00:00+09:00')),
  });
});
afterAll(() => db.recursiveDelete(db.doc(`teams/${TEAM}`)));

describe('開始前リマインダー', () => {
  it('同じ予定時刻の起動が 2 つ同時に動いても、送信は 1 回で、記録は 1 件', async () => {
    const run = () => scheduleReminders.run({ scheduleTime: '2026-12-10T03:00:00Z' });
    await Promise.all([run(), run()]);
    expect(send.mock.calls.filter(([channelId]) => channelId === TEAM)).toHaveLength(1);
    const records = await db.collection(`teams/${TEAM}/discordReminderEvents`).get();
    expect(records.docs.map((d) => d.id)).toEqual(['s1_2026-12-10T13:00_notifyBefore1h']);
  }, 30_000);
});
