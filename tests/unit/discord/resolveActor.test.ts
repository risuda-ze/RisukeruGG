import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { resolveDiscordActor } from '@/lib/discord/resolveActor';

type Member = { role: string; discordUserId: string | null; discordUsername: string | null };

/** members の `where(field, '==', value).get()` だけを持つ Firestore の代役 */
function fakeDb(members: Record<string, Member>): Firestore {
  const collection = (path: string) => ({
    where: (field: keyof Member, _op: '==', value: string) => ({
      get: async () => {
        const docs = Object.entries(path === 'teams/t1/members' ? members : {})
          .filter(([, m]) => m[field] === value)
          .map(([id, m]) => ({ id, get: (key: keyof Member) => m[key] }));
        return { size: docs.length, docs };
      },
    }),
  });
  return { collection } as unknown as Firestore;
}

const db = fakeDb({
  u_id: { role: 'member', discordUserId: '111', discordUsername: 'hanako' },
  u_name: { role: 'staff', discordUserId: null, discordUsername: 'taro_01' },
  u_dup1: { role: 'member', discordUserId: null, discordUsername: 'dup' },
  u_dup2: { role: 'staff', discordUserId: null, discordUsername: 'dup' },
  u_dupid1: { role: 'member', discordUserId: '222', discordUsername: null },
  u_dupid2: { role: 'member', discordUserId: '222', discordUsername: null },
});

describe('resolveDiscordActor', () => {
  it('AC-20 (1): ID が所属者 1 人の discordUserId と一致すれば、その所属者の UID とロールを返す', async () => {
    expect(await resolveDiscordActor(db, 't1', '111', 'someone')).toEqual({
      ok: true,
      uid: 'u_id',
      role: 'member',
    });
  });

  it('AC-20 (2): ID が不一致でも、ユーザー名を小文字にして discordUsername と一致すれば、その所属者を返す', async () => {
    expect(await resolveDiscordActor(db, 't1', '999', 'Taro_01')).toEqual({
      ok: true,
      uid: 'u_name',
      role: 'staff',
    });
  });

  it('AC-20 (3): どちらも一致しなければ unregistered。ユーザー名が届かないときも同じ', async () => {
    const unregistered = { ok: false, reason: 'unregistered' };
    expect(await resolveDiscordActor(db, 't1', '999', 'nobody')).toEqual(unregistered);
    expect(await resolveDiscordActor(db, 't1', '999', undefined)).toEqual(unregistered);
    expect(await resolveDiscordActor(db, 't1', '', undefined)).toEqual(unregistered);
  });

  it('AC-20 (4): ユーザー名か ID が所属者 2 人と一致すれば ambiguous', async () => {
    const ambiguous = { ok: false, reason: 'ambiguous' };
    expect(await resolveDiscordActor(db, 't1', '999', 'dup')).toEqual(ambiguous);
    expect(await resolveDiscordActor(db, 't1', '222', 'hanako')).toEqual(ambiguous);
  });

  it('別のチームの所属者とは照合しない', async () => {
    expect(await resolveDiscordActor(db, 't2', '111', 'hanako')).toEqual({
      ok: false,
      reason: 'unregistered',
    });
  });
});
