// @vitest-environment node
import { defined } from '../../helpers/defined';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 開始前リマインダーの送信先と重複防止（functions/src/notifications/scheduleReminders.ts、IN-003-3・IN-004）。
 * Firestore はインメモリの代替に、Discord の送信は記録するだけの関数に差し替える。claimOnce は実物を通す。
 */

const fake = vi.hoisted(() => {
  type Data = Record<string, unknown>;
  const store = new Map<string, Data>();
  const readSchedules = vi.fn();
  /** コレクション直下のドキュメント */
  const docsOf = (path: string) =>
    [...store.keys()]
      .filter((p) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/'))
      .map((p) => ({ id: p.slice(path.length + 1), data: () => store.get(p) }));
  const db = {
    doc: (path: string) => ({
      get: async () => ({ exists: store.has(path), data: () => store.get(path) }),
      /** 無いときだけ作る。あれば Firestore と同じく code 6（ALREADY_EXISTS）で失敗する */
      create: async (data: Data) => {
        if (store.has(path)) throw Object.assign(new Error(`ALREADY_EXISTS: ${path}`), { code: 6 });
        store.set(path, data);
      },
    }),
    collection: (path: string) => {
      const filters: Array<(d: Data) => boolean> = [];
      const query = {
        where: (field: string, op: string, value: { toDate: () => Date }) => {
          filters.push((d) => {
            const diff =
              (d[field] as { toDate: () => Date }).toDate().getTime() - value.toDate().getTime();
            if (op === '>=') return diff >= 0;
            if (op === '<') return diff < 0;
            throw new Error(`unsupported op ${op}`);
          });
          return query;
        },
        get: async () => {
          if (path.endsWith('/schedules')) readSchedules(path);
          return {
            docs: docsOf(path).filter((doc) => filters.every((f) => f(defined(doc.data())))),
          };
        },
      };
      return query;
    },
  };
  return { store, db, readSchedules, send: vi.fn(), warn: vi.fn() };
});

vi.mock('../../../functions/src/lib/admin', () => ({ db: fake.db }));
vi.mock('../../../functions/src/discord/rest', () => ({ sendMessage: fake.send }));
vi.mock('../../../functions/node_modules/firebase-functions/lib/esm/v2/index.mjs', () => ({
  logger: { warn: fake.warn, info: vi.fn() },
}));

import { scheduleReminders } from '../../../functions/src/notifications/scheduleReminders';

const URL_VALUE = 'https://discord.com/api/webhooks/1/abc';
const fetchMock = vi.fn();
/** 起動の予定時刻（JST の HH:mm、12/10） */
const run = (time = '12:00') =>
  scheduleReminders.run({ scheduleTime: new Date(`2026-12-10T${time}:00+09:00`).toISOString() });

const team = (teamId: string, config: Record<string, unknown> = { channelId: `ch-${teamId}` }) => {
  fake.store.set(`teams/${teamId}`, {});
  fake.store.set(`teams/${teamId}/discord/config`, config);
};
/** start は JST の 'yyyy-MM-ddTHH:mm[:ss]' */
const schedule = (
  id: string,
  start = '2026-12-10T13:00',
  data: Record<string, unknown> = {},
  teamId = 't1'
) => {
  const date = new Date(`${start}+09:00`);
  fake.store.set(`teams/${teamId}/schedules/${id}`, {
    title: id,
    startAt: { toDate: () => date },
    ...data,
  });
};
const records = (teamId = 't1') =>
  [...fake.store.keys()]
    .filter((p) => p.startsWith(`teams/${teamId}/discordReminderEvents/`))
    .map((p) => p.split('/').at(-1))
    .sort();
/** 送った順の [送信先, 見出し, タイトル, 開始時刻] */
const sent = () =>
  fake.send.mock.calls.map(([channelId, payload]) => [
    channelId,
    payload.embeds[0].title,
    ...payload.embeds[0].fields.map((f: { value: string }) => f.value),
  ]);
const HOUR = '⏰ 1時間後にスケジュールが始まります';
const QUARTER = '⏰ 15分後にスケジュールが始まります';

beforeEach(() => {
  fake.store.clear();
  fake.send.mockReset().mockResolvedValue('m1');
  fake.warn.mockReset();
  fake.readSchedules.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('送信先（IN-004）', () => {
  it('Webhook だけの設定のチームは、予定を読まず何も送らない', async () => {
    team('t1', { webhookUrl: URL_VALUE });
    schedule('s1');
    await run();
    expect(fake.readSchedules).not.toHaveBeenCalled();
    expect(fake.send).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('channelId と webhookUrl の両方があるチームは、Bot API で 1 通送る', async () => {
    team('t1', { webhookUrl: URL_VALUE, channelId: 'c1' });
    schedule('s1');
    await run();
    expect(sent()).toEqual([['c1', HOUR, 's1', '13:00']]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('重複防止（IN-003-3）', () => {
  beforeEach(() => team('t1'));

  it('AC-1: 同じ予定時刻で 2 回起動しても、送信は 1 回', async () => {
    schedule('s1');
    await run();
    await run();
    expect(sent()).toEqual([['ch-t1', HOUR, 's1', '13:00']]);
    expect(records()).toEqual(['s1_2026-12-10T13:00_notifyBefore1h']);
  });

  it('AC-2: 同じ予定時刻の起動が 2 つ同時に動いても、送信は 1 回', async () => {
    schedule('s1');
    await Promise.all([run(), run()]);
    expect(fake.send).toHaveBeenCalledTimes(1);
    expect(records()).toEqual(['s1_2026-12-10T13:00_notifyBefore1h']);
  });

  it('AC-3: 1 時間前と 15 分前を 1 通ずつ送る', async () => {
    schedule('s1');
    await run('12:00');
    await run('12:45');
    expect(sent()).toEqual([
      ['ch-t1', HOUR, 's1', '13:00'],
      ['ch-t1', QUARTER, 's1', '13:00'],
    ]);
    expect(records()).toEqual([
      's1_2026-12-10T13:00_notifyBefore15min',
      's1_2026-12-10T13:00_notifyBefore1h',
    ]);
  });

  it('AC-4: 開始日時を変えたら、新しい日時で送る', async () => {
    schedule('s1');
    await run('12:00');
    schedule('s1', '2026-12-10T15:00');
    await run('14:00');
    expect(sent()).toEqual([
      ['ch-t1', HOUR, 's1', '13:00'],
      ['ch-t1', HOUR, 's1', '15:00'],
    ]);
    expect(records()).toEqual([
      's1_2026-12-10T13:00_notifyBefore1h',
      's1_2026-12-10T15:00_notifyBefore1h',
    ]);
  });

  it('AC-5: 同じ開始日時の 2 件は、1 通ずつ送る', async () => {
    schedule('s1');
    schedule('s2');
    await run();
    await run();
    expect(sent().map((s) => s[2])).toEqual(['s1', 's2']);
    expect(records()).toEqual([
      's1_2026-12-10T13:00_notifyBefore1h',
      's2_2026-12-10T13:00_notifyBefore1h',
    ]);
  });

  it('AC-6: 開始日時の秒は、記録の ID に含めない', async () => {
    schedule('s1', '2026-12-10T13:00:30');
    await run();
    expect(fake.send).toHaveBeenCalledTimes(1);
    expect(records()).toEqual(['s1_2026-12-10T13:00_notifyBefore1h']);
  });

  it('AC-7: 記録の ID は JST の日付にする', async () => {
    schedule('s1', '2026-12-11T00:30');
    await run('23:30');
    expect(fake.send).toHaveBeenCalledTimes(1);
    expect(records()).toEqual(['s1_2026-12-11T00:30_notifyBefore1h']);
  });

  it.each([
    ['対象のスケジュールが無い', () => {}],
    ['終日予定だけ', () => schedule('s1', undefined, { allDay: true })],
    [
      'notifyBefore1h が false',
      () => {
        team('t1', { channelId: 'ch-t1', notifyBefore1h: false });
        schedule('s1');
      },
    ],
    [
      'channelId なし',
      () => {
        team('t1', {});
        schedule('s1');
      },
    ],
  ])('AC-8: %s ときは、送らず記録も作らない', async (_name, arrange) => {
    arrange();
    await run();
    expect(fake.send).not.toHaveBeenCalled();
    expect(records()).toEqual([]);
  });

  it('AC-13: 通知の処理済みの記録に同じ ID があっても送る', async () => {
    schedule('s1');
    fake.store.set('teams/t1/discordNotifiedEvents/s1_2026-12-10T13:00_notifyBefore1h', {});
    await run();
    expect(fake.send).toHaveBeenCalledTimes(1);
    expect(records()).toEqual(['s1_2026-12-10T13:00_notifyBefore1h']);
  });
});

describe('1 件の失敗（IN-003-3）', () => {
  beforeEach(() => {
    team('t1');
    team('t2');
    schedule('s1');
    schedule('s2');
    schedule('s3', undefined, {}, 't2');
  });
  const titles = () => sent().map((s) => s[2]);
  const warnedS1 = (cause: string) =>
    expect(fake.warn.mock.calls).toEqual([
      [
        '開始前リマインダーの送信に失敗しました',
        { teamId: 't1', scheduleId: 's1', err: expect.stringContaining(cause) },
      ],
    ]);

  it('AC-9: 記録の作成が別の理由で失敗したスケジュールは送らず、残りは送る', async () => {
    const original = fake.db.doc;
    const docSpy = vi.spyOn(fake.db, 'doc').mockImplementation((path: string) =>
      path.includes('/discordReminderEvents/s1_')
        ? {
            ...original(path),
            // 14 = UNAVAILABLE
            create: async () => {
              throw Object.assign(new Error('UNAVAILABLE'), { code: 14 });
            },
          }
        : original(path)
    );
    await expect(run()).resolves.toBeUndefined();
    docSpy.mockRestore();
    expect(titles()).toEqual(['s2', 's3']);
    warnedS1('UNAVAILABLE');
  });

  it('AC-10: 送信が例外を投げても残りは送り、2 回目は送り直さない', async () => {
    fake.send.mockRejectedValueOnce(new Error('boom'));
    await expect(run()).resolves.toBeUndefined();
    expect(titles()).toEqual(['s1', 's2', 's3']);
    warnedS1('boom');
    await run();
    expect(fake.send).toHaveBeenCalledTimes(3);
  });

  it('AC-11: 送信が null を返しても記録は残し、2 回目は送り直さない', async () => {
    fake.send.mockResolvedValueOnce(null);
    await expect(run()).resolves.toBeUndefined();
    expect(titles()).toEqual(['s1', 's2', 's3']);
    expect(records()).toContain('s1_2026-12-10T13:00_notifyBefore1h');
    await run();
    expect(fake.send).toHaveBeenCalledTimes(3);
  });
});
