import { describe, it, expect } from 'vitest';
import {
  canManageCreated,
  compareMembersForDashboard,
  isLastMember,
  isMemberRole,
  sortMembersForDashboard,
  toTeamRole,
} from '@/lib/utils/teamRoles';
import type { TeamRole } from '@/types/entities';

describe('toTeamRole', () => {
  it('member は member（全権限）', () => {
    expect(toTeamRole('member')).toBe('member');
  });

  it.each([
    'staff',
    'operator',
    'owner',
    'rom',
    'editor',
    'viewer',
    'unknown',
    '',
    null,
    undefined,
  ])('%s は staff（管理者にしない）', (raw) => {
    expect(toTeamRole(raw)).toBe('staff');
  });
});

describe('isMemberRole', () => {
  it('member だけが全権限', () => {
    expect(isMemberRole('member')).toBe(true);
    expect(isMemberRole('staff')).toBe(false);
    expect(isMemberRole(null)).toBe(false);
  });
});

describe('canManageCreated（作成者かメンバー）', () => {
  it('メンバーは他人の作成物も扱える（作成者なしを含む）', () => {
    expect(canManageCreated('member', 'u_other', 'u_me')).toBe(true);
    expect(canManageCreated('member', null, 'u_me')).toBe(true);
  });

  it('スタッフは自分が作成したものだけ扱える', () => {
    expect(canManageCreated('staff', 'u_me', 'u_me')).toBe(true);
    expect(canManageCreated('staff', 'u_other', 'u_me')).toBe(false);
  });

  it.each(['discord-bot', 'system', null, undefined, ''])(
    'スタッフは作成者が %s のものを扱えない',
    (createdBy) => {
      expect(canManageCreated('staff', createdBy, 'u_me')).toBe(false);
    }
  );

  it('uid が無ければ扱えない', () => {
    expect(canManageCreated('staff', 'u_me', null)).toBe(false);
  });
});

describe('isLastMember（退出・アカウント削除の前に指名が要るか）', () => {
  const m = (userId: string, role: 'member' | 'staff') => ({ userId, role });

  it('自分以外にメンバーがいなければ最後のメンバー', () => {
    expect(isLastMember([m('me', 'member'), m('a', 'staff')], 'me')).toBe(true);
    expect(isLastMember([m('me', 'member')], 'me')).toBe(true);
  });

  it('自分以外にメンバーがいれば最後ではない（そのまま退出できる）', () => {
    expect(isLastMember([m('me', 'member'), m('b', 'member'), m('a', 'staff')], 'me')).toBe(false);
  });

  it('スタッフ、所属していない、uid なしは false', () => {
    expect(isLastMember([m('me', 'staff'), m('b', 'member')], 'me')).toBe(false);
    expect(isLastMember([m('b', 'member')], 'me')).toBe(false);
    expect(isLastMember([m('me', 'member')], null)).toBe(false);
  });
});

describe('compareMembersForDashboard（ダッシュボードのチームメンバー欄の並び）', () => {
  const m = (userId: string, role: TeamRole, joinedAt: string, displayName: string) => ({
    userId,
    role,
    joinedAt: new Date(joinedAt),
    displayName,
  });
  const ids = (list: ReturnType<typeof m>[]) => sortMembersForDashboard(list).map((x) => x.userId);

  it('AC-1: 参加日時よりロールが優先され、メンバーがスタッフより先', () => {
    const staff = m('s', 'staff', '2026-01-01T00:00:00Z', 'あ');
    const member = m('m', 'member', '2026-06-01T00:00:00Z', 'あ');
    expect(ids([staff, member])).toEqual(['m', 's']);
  });

  it('AC-2: 表示名より参加日時が優先され、古い方が先', () => {
    const older = m('o', 'staff', '2026-01-01T00:00:00Z', 'わ');
    const newer = m('n', 'staff', '2026-06-01T00:00:00Z', 'あ');
    expect(ids([newer, older])).toEqual(['o', 'n']);
  });

  it('AC-3: ロールと参加日時が同じなら表示名の五十音順', () => {
    const kana = m('k', 'member', '2026-01-01T00:00:00Z', 'かな');
    const ao = m('a', 'member', '2026-01-01T00:00:00Z', 'あお');
    expect(ids([kana, ao])).toEqual(['a', 'k']);
  });

  it('AC-4: すべて同じならユーザー ID のコード単位順（入力順に依らない）', () => {
    const a1 = m('a1', 'staff', '2026-01-01T00:00:00Z', '同名');
    const b1 = m('B1', 'staff', '2026-01-01T00:00:00Z', '同名');
    expect(ids([a1, b1])).toEqual(['B1', 'a1']);
    expect(ids([b1, a1])).toEqual(['B1', 'a1']);
  });

  it('比較関数を直接使っても同じ順（メンバー → スタッフ）', () => {
    const staff = m('s', 'staff', '2026-01-01T00:00:00Z', 'あ');
    const member = m('m', 'member', '2026-06-01T00:00:00Z', 'あ');
    expect(compareMembersForDashboard(member, staff)).toBeLessThan(0);
    expect(compareMembersForDashboard(staff, member)).toBeGreaterThan(0);
  });

  it('AC-5: 並べ替えても渡した配列の順は変わらない', () => {
    const list = [
      m('s', 'staff', '2026-01-01T00:00:00Z', 'あ'),
      m('m', 'member', '2026-06-01T00:00:00Z', 'あ'),
    ];
    const before = [...list];
    const sorted = sortMembersForDashboard(list);
    expect(sorted.map((x) => x.userId)).toEqual(['m', 's']);
    expect(list[0]).toBe(before[0]);
    expect(list[1]).toBe(before[1]);
  });
});
