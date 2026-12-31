// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defined } from '../../helpers/defined';
import type * as NotifyDiscord from '../../../functions/src/discord/notifyDiscord';
import { DISCORD_ACTOR } from '../../../src/lib/firebase/auditAdmin';

/**
 * コラボ調整の作成通知のトリガー（functions/src/notifications/collabNotifications.ts）。
 * Firestore は functions/src/lib/admin の db をインメモリの代替に、Discord への送信は記録するだけの関数に差し替える。
 * notifyDiscord と claimOnce は実物を通す。
 */

const fake = vi.hoisted(() => {
  type Data = Record<string, unknown>;
  const store = new Map<string, Data>();
  const set = (ref: { path: string }, data: Data) => void store.set(ref.path, data);
  const db = {
    doc: (path: string) => ({
      path,
      get: async () => ({ exists: store.has(path), data: () => store.get(path) }),
      /** 無いときだけ作る。あれば Firestore と同じく code 6（ALREADY_EXISTS）で失敗する */
      create: async (data: Data) => {
        if (store.has(path)) throw Object.assign(new Error(`ALREADY_EXISTS: ${path}`), { code: 6 });
        store.set(path, data);
      },
    }),
    runTransaction: async (fn: (tx: { set: typeof set }) => Promise<void>) => fn({ set }),
  };
  return { store, db };
});

const send = vi.hoisted(() =>
  vi.fn(async (_channelId: string, _payload: { embeds?: unknown[] }) => {})
);
const warn = vi.hoisted(() => vi.fn());
const notifySpy = vi.hoisted(() => vi.fn());

vi.mock('../../../functions/src/lib/admin', () => ({ db: fake.db }));
vi.mock('../../../functions/src/discord/rest', () => ({ sendMessage: send }));
vi.mock('../../../functions/src/discord/notifyDiscord', async (importOriginal) => {
  const actual = await importOriginal<typeof NotifyDiscord>();
  notifySpy.mockImplementation(actual.notifyDiscord);
  return { ...actual, notifyDiscord: notifySpy };
});
vi.mock(
  '../../../functions/node_modules/firebase-functions/lib/esm/v2/index.mjs',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    logger: { warn, info: vi.fn(), error: vi.fn() },
  })
);

import { notifyCollabCreation } from '../../../functions/src/notifications/collabNotifications';
import { createCollabSessionDraft } from '../../../functions/src/collab/createCollabSessionDraft';
import { notifyCollabSessionCreated } from '../../../functions/src/index';

const T = 'teams/t1';
const notified = () =>
  [...fake.store.keys()].filter((k) => k.startsWith(`${T}/discordNotifiedEvents/`));
const sentEmbeds = () =>
  send.mock.calls.map(
    ([, payload]) =>
      payload.embeds?.[0] as {
        title: string;
        color: number;
        fields: { name: string; value: string; inline: boolean }[];
      }
  );
const fields = () => defined(sentEmbeds()[0]).fields.map((f) => `${f.name}: ${f.value}`);

/** createCollabSession が書く形（participants なし） */
const shared = (over: Record<string, unknown> = {}) => ({
  title: '週末コラボ',
  partnerName: 'ゲストA',
  proposedDates: [{}, {}],
  createdBy: 'me',
  ...over,
});
const member = (id: string) => ({ id, name: id, type: 'member' });

beforeEach(() => {
  fake.store.clear();
  send.mockReset();
  warn.mockReset();
  notifySpy.mockClear();
  fake.store.set(`${T}/discord/config`, { channelId: 'ch1' });
});

describe('コラボ調整の作成通知', () => {
  it('AC-1: 共有リンク型の文書は、タイトル・コラボ相手・候補日程を 1 通で送る', async () => {
    await notifyCollabCreation('t1', 's1', shared());
    expect(send).toHaveBeenCalledTimes(1);
    expect(fields()).toEqual(['タイトル: 週末コラボ', 'コラボ相手: ゲストA', '候補日程: 2件']);
  });

  it('AC-2: 参加者のある文書は、参加者の人数を出す', async () => {
    await notifyCollabCreation(
      't1',
      's1',
      shared({
        participants: [member('a'), member('b'), member('c')],
        partnerName: '',
        proposedDates: [{}],
      })
    );
    expect(sentEmbeds()).toEqual([
      {
        title: '🤝 コラボ調整が作成されました',
        color: 0x5865f2,
        fields: [
          { name: 'タイトル', value: '週末コラボ', inline: true },
          { name: '参加者', value: '3名', inline: true },
          { name: '候補日程', value: '1件', inline: true },
        ],
      },
    ]);
  });

  it('AC-3: 参加者がいれば、相手の名前があっても出さない', async () => {
    await notifyCollabCreation('t1', 's1', shared({ participants: [member('a')] }));
    expect(fields()).toEqual(['タイトル: 週末コラボ', '参加者: 1名', '候補日程: 2件']);
  });

  it('AC-4: 参加者が空の配列なら、コラボ相手を出す', async () => {
    await notifyCollabCreation('t1', 's1', shared({ participants: [] }));
    expect(fields()).toEqual(['タイトル: 週末コラボ', 'コラボ相手: ゲストA', '候補日程: 2件']);
  });

  it.each([undefined, '', ' 　'])(
    'AC-5: 参加者が無く相手の名前が %j なら、その項目を出さない',
    async (partnerName) => {
      await notifyCollabCreation('t1', 's1', shared({ partnerName }));
      expect(send).toHaveBeenCalledTimes(1);
      expect(fields()).toEqual(['タイトル: 週末コラボ', '候補日程: 2件']);
    }
  );

  it('AC-6: Discord からの作成は送らず、処理済みの記録を作らない', async () => {
    await notifyCollabCreation('t1', 's1', shared({ createdBy: DISCORD_ACTOR }));
    expect(send).not.toHaveBeenCalled();
    expect(notified()).toEqual([]);
  });

  it('AC-7: 同じコラボの作成が 2 回届いても 1 通だけ送る', async () => {
    await Promise.all([
      notifyCollabCreation('t1', 's1', shared()),
      notifyCollabCreation('t1', 's1', shared()),
    ]);
    await notifyCollabCreation('t1', 's1', shared());
    expect(send).toHaveBeenCalledTimes(1);
    expect(notified()).toEqual([`${T}/discordNotifiedEvents/s1`]);
  });

  it('AC-8: ID が違う 2 件のコラボは 2 通送る', async () => {
    await notifyCollabCreation('t1', 's1', shared());
    await notifyCollabCreation('t1', 's2', shared());
    expect(send).toHaveBeenCalledTimes(2);
    expect(notified()).toHaveLength(2);
  });

  it.each([
    ['(a) 連携の設定が無い', undefined],
    ['(b) 送信先が無い', { guildId: 'g1' }],
    ['(c) トグルが false', { channelId: 'ch1', notifyOnCollabCreate: false }],
  ])('AC-9: %s チームには送らず、処理済みの記録を作らない', async (_label, config) => {
    fake.store.delete(`${T}/discord/config`);
    if (config) fake.store.set(`${T}/discord/config`, config);
    await notifyCollabCreation('t1', 's1', shared());
    expect(send).not.toHaveBeenCalled();
    expect(notified()).toEqual([]);
  });

  it('AC-10: 処理済みの記録を作れなければ送らず、warn を残して例外を投げない', async () => {
    const failure = Object.assign(new Error('UNAVAILABLE'), { code: 14 });
    const original = fake.db.doc;
    const spy = vi.spyOn(fake.db, 'doc').mockImplementation((path: string) => ({
      ...original(path),
      ...(path.includes('/discordNotifiedEvents/')
        ? { create: async () => Promise.reject(failure) }
        : {}),
    }));
    try {
      await expect(notifyCollabCreation('t1', 's1', shared())).resolves.toBeUndefined();
    } finally {
      spy.mockRestore();
    }
    expect(send).not.toHaveBeenCalled();
    expect(warn.mock.calls).toEqual([
      ['コラボ作成 Discord 通知に失敗しました', { teamId: 't1', sessionId: 's1', err: failure }],
    ]);
  });

  it('AC-11: 送信に失敗しても例外を投げず、2 回目では送り直さない', async () => {
    send.mockRejectedValueOnce(new Error('Discord 500'));
    await expect(notifyCollabCreation('t1', 's1', shared())).resolves.toBeUndefined();
    await expect(notifyCollabCreation('t1', 's1', shared())).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('AC-12: createCollabSessionDraft はコラボを書くだけで、通知を呼ばない', async () => {
    fake.store.set(`${T}/members/me`, { role: 'member' });
    fake.store.set('users/me', { plan: 'party' });
    notifySpy.mockImplementationOnce(async () => {});
    const result = await createCollabSessionDraft.run({
      auth: { uid: 'me' },
      data: {
        teamId: 't1',
        title: '週末コラボ',
        participants: [member('a')],
        proposedDates: ['2026-12-31T12:00:00.000Z'],
        partnerName: 'ゲストA',
        expiresInDays: 30,
      },
    } as never);
    const sessions = [...fake.store.keys()].filter((k) => k.startsWith(`${T}/collabSessions/`));
    expect(sessions).toEqual([`${T}/collabSessions/${result.sessionId}`]);
    expect(notifySpy).not.toHaveBeenCalled();
  });

  it('AC-13: コラボの作成をきっかけにするトリガーを公開する', async () => {
    const endpoint = notifyCollabSessionCreated.__endpoint;
    expect(endpoint.eventTrigger?.eventType).toBe('google.cloud.firestore.document.v1.created');
    expect(endpoint.eventTrigger?.eventFilterPathPatterns?.document).toBe(
      'teams/{teamId}/collabSessions/{sessionId}'
    );
    expect(endpoint.region).toEqual(['asia-northeast1']);
    expect(endpoint.secretEnvironmentVariables).toEqual([{ key: 'DISCORD_BOT_TOKEN' }]);
  });
});
