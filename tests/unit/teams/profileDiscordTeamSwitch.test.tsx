import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, deferred, dialog, typeInDialog } from '../../helpers/dom';

/* /settings/profile の Discord ユーザー名の編集は、アクティブチームが変わったら閉じる（UI-045）。
   画面がダイアログの部品を置く条件も対象なので、画面ごと描画する */

const mocks = vi.hoisted(() => ({
  state: {
    currentUser: { uid: 'u_me', displayName: '自分', photoURL: null },
    currentTeamId: 't1',
    currentTeam: null as { id: string; name: string } | null,
    members: [] as unknown[],
    teamIds: ['t1', 't2'],
    signOut: () => {},
  },
  updateDiscord: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector(mocks.state),
}));
vi.mock('@/lib/repositories/teams', () => ({
  updateMemberDiscordUsername: mocks.updateDiscord,
  deleteAccount: vi.fn(),
  getTeamsWithMembers: vi.fn(),
}));
vi.mock('@/lib/firebase/client', () => ({ auth: {}, storage: {} }));
vi.mock('@/lib/repositories/users', () => ({ updateUserProfile: vi.fn() }));
vi.mock('@/lib/repositories/billing', () => ({
  createStripeCheckoutSession: vi.fn(),
  createStripePortalSession: vi.fn(),
}));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));
vi.mock('@/components/layout/TopBar', () => ({ TopBar: () => null }));

import ProfileSettingsPage from '@/app/(protected)/settings/profile/page';

const MEMBERS = [{ userId: 'u_me', role: 'member', displayName: '自分' }];
const T1 = { id: 't1', name: '元のチーム' };
const T2 = { id: 't2', name: '切替先' };
const MESSAGE = '保存に失敗しました。時間をおいて再度お試しください';

describe('#929・#1002: 個人設定の Discord ユーザー名の編集', () => {
  let root: Root;
  let container: HTMLDivElement;

  const render = () => act(async () => root.render(<ProfileSettingsPage />));
  const setTeam = async (currentTeamId: string, currentTeam: typeof T1 | null) => {
    Object.assign(mocks.state, {
      currentTeamId,
      currentTeam,
      members: currentTeam ? MEMBERS : [],
    });
    await render();
  };
  const openAndType = async () => {
    await click('登録する');
    await typeInDialog('risu_gg');
  };
  const expectClosed = () => vi.waitFor(() => expect(dialog()).toBeNull());

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    vi.resetAllMocks();
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    await setTeam('t1', T1);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('AC-2: 保存せずに閉じる', async () => {
    await openAndType();
    await setTeam('t2', T1);
    await setTeam('t2', T2);
    await expectClosed();
    expect(mocks.updateDiscord).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it('AC-13: 切替先を読めなくなったら閉じ、読めた後も開かない', async () => {
    await setTeam('t2', T1);
    await openAndType();
    await setTeam('t2', null);
    await expectClosed();
    await setTeam('t2', T2);
    expect(dialog()).toBeNull();
    expect(mocks.updateDiscord).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it.each(['成功', '失敗'])(
    'AC-14・AC-15: 保存中に切替先を読めなくなって%sしたら閉じ、読めた後も開かない',
    async (result) => {
      const response = deferred();
      mocks.updateDiscord.mockReturnValueOnce(response.promise);
      await openAndType();
      await click('保存する');
      await setTeam('t2', null);
      expect(dialog()).not.toBeNull();
      await act(async () =>
        result === '成功' ? response.resolve() : response.reject(new Error())
      );
      await expectClosed();
      await setTeam('t2', T2);
      expect(dialog()).toBeNull();
      expect(mocks.updateDiscord.mock.calls).toEqual([['t1', 'u_me', 'risu_gg']]);
      expect(mocks.toastError.mock.calls).toEqual(result === '成功' ? [] : [[MESSAGE]]);
    }
  );
});
