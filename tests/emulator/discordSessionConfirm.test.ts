// `/risukerugg` の「登録する」の提案の取り出しと書き戻し（IN-020-4）を Firestore Emulator で確かめる。
// 差し替えるのは Discord への返信だけ（割り込みを起こすときは registerSchedule も実物を包む）。実行方法は vitest.emulator.config.ts を参照。
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { handleButtonClick } from '@/app/api/discord/interactions/handlers/handleButtonClick';
import { handleAiConversation } from '@/app/api/discord/interactions/handlers/handleRisukerugg';
import { registerSchedule } from '@/app/api/discord/interactions/register/registerSchedule';
import type * as RegisterSchedule from '@/app/api/discord/interactions/register/registerSchedule';
import {
  restorePendingProposals,
  takePendingProposals,
  upsertSession,
  deleteSession,
  clearPendingProposals,
  deleteSessionUnlessPending,
} from '@/app/api/discord/interactions/sessionManager';

vi.mock('@/app/api/discord/interactions/register/registerSchedule', async (importOriginal) => {
  const actual = await importOriginal<typeof RegisterSchedule>();
  return { registerSchedule: vi.fn(actual.registerSchedule) };
});

const PROJECT = 'demo-risukeru';
// Emulator を他の作業と共有するため、固有の ID を使い、自分のデータだけを消す
const ID = `confirm-test-${Date.now()}`;
const SCHEDULE = {
  type: 'schedule',
  title: '配信',
  startAt: '2026-12-20T20:00:00+09:00',
  endAt: '2026-12-20T22:00:00+09:00',
};
const MISSING = { type: 'task_update', taskId: 'missing', changes: { title: '新' } };
const NEXT = { ...SCHEDULE, title: '収録' };
const INVALID = { type: 'unknown' };
const INVALID_REPLY = '登録データが無効です。もう一度 AI に依頼してみてください。';
const BEFORE = Timestamp.fromDate(new Date('2026-12-01T00:00:00+09:00'));

let db: Firestore;
const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));
const replies = () =>
  fetchMock.mock.calls.map(
    ([, init]) => (JSON.parse(init.body as string) as { content: string }).content
  );
const session = () => db.doc(`discord_sessions/${ID}`);
const data = async () => (await session().get()).data();
const schedules = async () => (await db.collection(`teams/${ID}/schedules`).get()).size;
const seed = (proposals: Array<Record<string, unknown>>) =>
  session().set({
    guildId: ID,
    teamId: ID,
    messages: [],
    pendingProposals: proposals,
    initiatorDiscordUserId: '42',
    updatedAt: BEFORE,
  });
const click = (action: 'confirm' | 'cancel', discordUserId = '42') =>
  handleButtonClick({
    action,
    guildId: ID,
    discordUserId,
    discordUsername: 'Taro_01',
    appId: 'app',
    token: 'tok',
  });
const confirm = (discordUserId = '42') => click('confirm', discordUserId);

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw new Error('FIRESTORE_EMULATOR_HOST が無い。firebase emulators:exec から実行する');
  // getAdminFirestore は初期化済みの app を使う
  db = getFirestore(getApps()[0] ?? initializeApp({ projectId: PROJECT }));
  await db.doc(`teams/${ID}/members/u_member`).set({
    displayName: 'メンバー',
    role: 'member',
    // 保存形式は小文字（TE-012-1）。押した人の名前（大文字あり）と違っても照合できる
    discordUsername: 'taro_01',
  });
});
beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await session().delete();
  await db.recursiveDelete(db.collection(`teams/${ID}/schedules`));
});
afterAll(() => db.recursiveDelete(db.doc(`teams/${ID}`)));

describe('「登録する」の提案の取り出し', () => {
  // Emulator はトランザクションが衝突すると 1 回約 3 秒待たせ、2 回続くと既定の 5 秒を超える（Issue #942）
  it('AC-1: 同時に 2 回押しても、スケジュールは 1 件で、完了メッセージは 1 通', async () => {
    await seed([SCHEDULE]);
    await Promise.all([confirm(), confirm()]);
    expect(await schedules()).toBe(1);
    expect(replies().filter((r) => r.startsWith('✅'))).toHaveLength(1);
  }, 30_000);

  it('AC-3: 発行者でない利用者が押しても、セッションは変わらない', async () => {
    await seed([SCHEDULE]);
    const before = await data();
    await confirm('99');
    expect(replies()).toEqual(['❌ この操作はプロポーザルを発行した本人のみが実行できます。']);
    expect(await data()).toEqual(before);
    expect(await schedules()).toBe(0);
  });

  it('AC-5: 途中で失敗すると、残りの提案だけを戻し、updatedAt を更新する', async () => {
    await seed([SCHEDULE, MISSING]);
    await confirm();
    const after = await data();
    expect(after?.pendingProposals).toEqual([MISSING]);
    expect((after?.updatedAt as Timestamp).toMillis()).toBeGreaterThan(BEFORE.toMillis());
    expect(await schedules()).toBe(1);
  });
});

describe('restorePendingProposals（AC-9）', () => {
  const restore = () => restorePendingProposals(ID, [SCHEDULE], '42');
  const take = async () => {
    await seed([SCHEDULE]);
    await takePendingProposals(ID, '42');
  };

  it('取り出したままなら戻す', async () => {
    await take();
    expect(await restore()).toBe(true);
    expect((await data())?.pendingProposals).toEqual([SCHEDULE]);
  });

  it('削除されたセッションは作り直さない', async () => {
    await take();
    await deleteSession(ID);
    expect(await restore()).toBe(false);
    expect((await session().get()).exists).toBe(false);
  });

  it('別の提案で置き換わったセッションは変えない', async () => {
    await take();
    await upsertSession(ID, { pendingProposals: [MISSING] });
    const before = await data();
    expect(await restore()).toBe(false);
    expect(await data()).toEqual(before);
  });

  it('削除後にできた発行者の無いセッションは変えない', async () => {
    await take();
    await deleteSession(ID);
    await clearPendingProposals(ID);
    const before = await data();
    expect(await restore()).toBe(false);
    expect(await data()).toEqual(before);
  });
});

/** /risukerugg が新しい提案を書くときと同じ形（提案・発行者・チーム・会話履歴をまとめて書く） */
const propose = (initiatorDiscordUserId: string) =>
  upsertSession(ID, {
    guildId: ID,
    teamId: ID,
    messages: [{ role: 'user', content: '次の依頼' }],
    pendingProposals: [NEXT],
    initiatorDiscordUserId,
  });
const replaceSession = async () => {
  await deleteSession(ID);
  await propose('99');
};

/**
 * 提案を取り出した後、セッションの削除より前に interrupt を行う「登録する」。
 * 有効な提案は登録の後、無効な提案は削除より前に送る返信の中で割り込む。割り込み直後のセッションを返す。
 */
async function confirmInterrupted(
  proposal: Record<string, unknown>,
  interrupt: () => Promise<void>
) {
  await seed([proposal]);
  let interrupted: Awaited<ReturnType<typeof data>>;
  const run = async () => {
    await interrupt();
    interrupted = await data();
  };
  if (proposal === INVALID) {
    fetchMock.mockImplementationOnce(async () => {
      await run();
      return new Response('{}');
    });
  } else {
    const { registerSchedule: actual } = await vi.importActual<typeof RegisterSchedule>(
      '@/app/api/discord/interactions/register/registerSchedule'
    );
    vi.mocked(registerSchedule).mockImplementationOnce(async (...args) => {
      const id = await actual(...args);
      await run();
      return id;
    });
  }
  await confirm();
  return interrupted;
}

/** A の完了メッセージ 1 通だけで、削除の失敗の案内（⚠️）が無い */
const expectCompletedOnly = () => {
  expect(replies()).toEqual([expect.stringMatching(/^✅ スケジュール「配信」を登録したよ！/)]);
  expect(replies()[0]).not.toContain('⚠️');
};

describe('処理中に出た新しい提案（IN-020-4 終わるときの削除）', () => {
  const interrupts: Array<[string, () => Promise<void>]> = [
    ['削除して作り直す', replaceSession],
    ['同じセッションへ書く', () => propose('42')],
  ];

  it.each(interrupts)('AC-1・AC-2: %sと、新しい提案のセッションは残る', async (_, interrupt) => {
    const interrupted = await confirmInterrupted(SCHEDULE, interrupt);
    expect(interrupted?.pendingProposals).toEqual([NEXT]);
    expect(await data()).toEqual(interrupted);
    expect(await schedules()).toBe(1);
    expectCompletedOnly();
  });

  it.each(interrupts)('AC-3: 無効な提案の処理中に%sと、新しい提案は残る', async (_, interrupt) => {
    const interrupted = await confirmInterrupted(INVALID, interrupt);
    expect(interrupted?.pendingProposals).toEqual([NEXT]);
    expect(await data()).toEqual(interrupted);
    expect(await schedules()).toBe(0);
    expect(replies()).toEqual([INVALID_REPLY]);
  });

  it('AC-4: 残った提案は、発行者がそのまま登録できる', async () => {
    await confirmInterrupted(SCHEDULE, replaceSession);
    await confirm('99');
    const docs = (await db.collection(`teams/${ID}/schedules`).get()).docs;
    expect(docs.map((d) => d.data().title as string).sort()).toEqual(['収録', '配信']);
    expect((await session().get()).exists).toBe(false);
  });

  const proposals: Array<[string, Record<string, unknown>]> = [
    ['有効な提案', SCHEDULE],
    ['無効な提案', INVALID],
  ];

  it.each(proposals)('AC-5: %sの処理中の、提案の無い新しい会話は削除する', async (_, p) => {
    const interrupted = await confirmInterrupted(p, async () => {
      await deleteSession(ID);
      await upsertSession(ID, { guildId: ID, teamId: ID, messages: [] });
    });
    expect(interrupted).toBeDefined();
    expect((await session().get()).exists).toBe(false);
  });

  it.each(proposals)('AC-6: %sで割り込みが無ければ、削除する', async (_, p) => {
    await seed([p]);
    await confirm();
    expect((await session().get()).exists).toBe(false);
    if (p === INVALID) expect(replies()).toEqual([INVALID_REPLY]);
    else expectCompletedOnly();
  });

  it('AC-7: 処理中に削除されたセッションは作り直さない', async () => {
    await confirmInterrupted(SCHEDULE, () => deleteSession(ID));
    expect((await session().get()).exists).toBe(false);
    expectCompletedOnly();
  });

  it('AC-8: 提案が空の配列のセッションは削除する', async () => {
    await seed([]);
    await deleteSessionUnlessPending(ID);
    expect((await session().get()).exists).toBe(false);
  });

  it('AC-9: 削除と同時に書かれた新しい提案は消えない', async () => {
    for (let i = 0; i < 20; i++) {
      await session().set({ guildId: ID, teamId: ID, messages: [], updatedAt: BEFORE });
      await Promise.all([deleteSessionUnlessPending(ID), propose('99')]);
      const after = await data();
      expect(after?.pendingProposals).toEqual([NEXT]);
      expect(after?.initiatorDiscordUserId).toBe('99');
    }
  }, 30_000);

  it('AC-10: 「キャンセル」は、提案があっても削除する', async () => {
    await seed([NEXT]);
    await click('cancel');
    expect((await session().get()).exists).toBe(false);
    expect(replies()).toEqual(['キャンセルしたよ！また何かあれば声をかけてね。']);
  });

  it('AC-10: 「リセット」は、提案があっても削除する', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'dummy');
    await seed([NEXT]);
    await handleAiConversation(ID, 'リセット', '42', 'app', 'tok');
    expect((await session().get()).exists).toBe(false);
    expect(replies()).toEqual(['会話をリセットしたよ！また気軽に話しかけてね。']);
  });
});
