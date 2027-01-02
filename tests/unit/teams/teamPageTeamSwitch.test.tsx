import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defined } from '../../helpers/defined';
import { button, click, deferred, dialog, dialogInput, typeInDialog } from '../../helpers/dom';

/* /team の画面で、編集と確認のダイアログはアクティブチームが変わったら閉じる（UI-045）。
   画面がダイアログの部品を置く条件も対象なので、画面ごと描画する */

const mocks = vi.hoisted(() => ({
  state: {} as {
    currentTeamId: string;
    currentTeam: { id: string; name: string; teamCode: string } | null;
    members: unknown[];
    teamIds: string[];
    currentUser: { uid: string };
  },
  updateName: vi.fn(),
  updateRole: vi.fn(),
  updateDiscord: vi.fn(),
  remove: vi.fn(),
  leave: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector(mocks.state),
  leaveTeam: mocks.leave,
}));
vi.mock('@/lib/repositories/teams', () => ({
  createTeam: vi.fn(),
  updateTeamName: mocks.updateName,
  updateMemberRole: mocks.updateRole,
  updateMemberDiscordUsername: mocks.updateDiscord,
  removeTeamMember: mocks.remove,
}));
vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/components/layout/TopBar', () => ({ TopBar: () => null }));
vi.mock('@/components/team/TeamJoinForm', () => ({ TeamJoinForm: () => null }));
// ロールの選択は、押すと「スタッフ」を選ぶボタンに置き換える
vi.mock('@/components/ui/Dropdown', () => ({
  Dropdown: ({ onChange }: { onChange: (v: string) => void }) => (
    <button onClick={() => onChange('staff')}>ロール選択</button>
  ),
}));

import TeamPage from '@/app/(protected)/team/page';

const MEMBERS = [
  { userId: 'u_me', role: 'member', displayName: '自分', duties: [] },
  { userId: 'u2', role: 'member', displayName: '相手', duties: [] },
];
const team = (id: string, name: string) => ({ id, name, teamCode: `CODE-${id}` });
const T1 = team('t1', '元のチーム');
const T2 = team('t2', '切替先');

let root: Root;
let container: HTMLDivElement;

const render = () => act(async () => root.render(<TeamPage />));
const setTeam = async (
  currentTeamId: string,
  currentTeam: typeof T1 | null,
  members: unknown[] = currentTeam ? MEMBERS : []
) => {
  Object.assign(mocks.state, { currentTeamId, currentTeam, members });
  await render();
};
const switchTeam = async () => {
  await setTeam('t2', T1);
  await setTeam('t2', T2);
};
const openTeamTab = (label: string) => async () => {
  await click('チーム');
  await click(label);
};

const CASES = [
  {
    label: 'チーム名の編集',
    open: openTeamTab('チーム名を編集'),
    submit: '保存',
    run: mocks.updateName,
    args: ['t1', '変更後'],
    message: 'チーム名の更新に失敗しました',
    input: true,
  },
  {
    label: 'ロール変更',
    open: () => click('ロール選択'),
    submit: '変更する',
    run: mocks.updateRole,
    args: ['t1', 'u2', 'staff'],
    message: '呼び出しのエラー',
    input: false,
  },
  {
    label: 'Discord ユーザー名の編集',
    open: () => click('相手 の Discord ユーザー名を編集'),
    submit: '保存する',
    run: mocks.updateDiscord,
    args: ['t1', 'u2', 'risu_gg'],
    message: '保存に失敗しました。時間をおいて再度お試しください',
    input: true,
  },
  {
    label: '所属者の削除',
    open: () => click('相手 をチームから削除'),
    submit: '削除する',
    run: mocks.remove,
    args: [{ teamId: 't1', targetUserId: 'u2' }],
    message: '呼び出しのエラー',
    input: false,
  },
  {
    label: '退出',
    open: openTeamTab('現在のチームから退出する'),
    submit: '退出する',
    run: mocks.leave,
    args: ['t1'],
    message: 'チームの脱退に失敗しました。もう一度お試しください',
    input: false,
  },
];

/** D3 の入力は「変更後」、Discord はユーザー名の形式に合う値にする */
const valueOf = (run: unknown) => (run === mocks.updateDiscord ? 'risu_gg' : '変更後');

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.resetAllMocks();
  Object.assign(mocks.state, { currentUser: { uid: 'u_me' }, teamIds: ['t1', 't2'] });
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await setTeam('t1', T1);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const expectClosed = () => vi.waitFor(() => expect(dialog()).toBeNull());

describe.each(CASES)('#929・#1002: $label', ({ open, submit, run, args, message, input }) => {
  const openAndType = async () => {
    await open();
    if (input) await typeInDialog(valueOf(run));
  };
  /** 実行を押し、応答の前の状態にする */
  const submitAndWait = async () => {
    const response = deferred();
    run.mockReturnValueOnce(response.promise);
    await openAndType();
    await click(submit);
    return response;
  };

  it('AC-13: 切替先を読めなくなったら閉じ、読めた後も開かない', async () => {
    await setTeam('t2', T1);
    await openAndType();
    expect(dialog()).not.toBeNull();
    await setTeam('t2', null);
    await expectClosed();
    await setTeam('t2', T2);
    expect(dialog()).toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it.each(['成功', '失敗'])(
    'AC-14・AC-15: 実行中に切替先を読めなくなって%sしたら閉じ、読めた後も開かない',
    async (result) => {
      const response = await submitAndWait();
      await setTeam('t2', null);
      expect(dialog()).not.toBeNull();
      await act(async () =>
        result === '成功' ? response.resolve() : response.reject(new Error('呼び出しのエラー'))
      );
      await expectClosed();
      await setTeam('t2', T2);
      expect(dialog()).toBeNull();
      expect(run.mock.calls).toEqual([args]);
      expect(mocks.toastError.mock.calls).toEqual(result === '成功' ? [] : [[message]]);
    }
  );
});

describe.each(CASES.slice(1, 4))('AC-16: $label', ({ open }) => {
  it('currentTeam が届く前の操作では、届いた後も開かない', async () => {
    await setTeam('t1', null, MEMBERS);
    await open();
    expect(dialog()).toBeNull();
    await setTeam('t1', T1);
    expect(dialog()).toBeNull();
  });
});

describe('#929: チーム名の編集', () => {
  const { open, submit, run, args, message } = defined(CASES[0]);
  const openAndType = async () => {
    await open();
    await typeInDialog('変更後');
  };

  it('AC-1: 保存せずに閉じる', async () => {
    await openAndType();
    await switchTeam();
    await expectClosed();
    expect(run).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it('AC-3: currentTeam が届く前に開いた編集も、届いたら閉じる', async () => {
    await setTeam('t2', T1);
    await openAndType();
    expect(dialog()).not.toBeNull();
    await setTeam('t2', T2);
    await expectClosed();
    expect(run).not.toHaveBeenCalled();
  });

  it.each(['成功', '失敗'])(
    'AC-4・AC-5: 保存中に切り替えて%sしたら、応答の後に閉じる',
    async (result) => {
      const response = deferred();
      run.mockReturnValueOnce(response.promise);
      await openAndType();
      await click(submit);
      await switchTeam();
      expect(dialog()).not.toBeNull();
      await act(async () =>
        result === '成功' ? response.resolve() : response.reject(new Error())
      );
      await expectClosed();
      expect(run.mock.calls).toEqual([args]);
      expect(mocks.toastError.mock.calls).toEqual(result === '成功' ? [] : [[message]]);
    }
  );

  it('AC-10・AC-6・AC-11: 失敗はダイアログに出し、切り替えで toast に移す。開き直すと残らない', async () => {
    run.mockRejectedValueOnce(new Error());
    await openAndType();
    await click(submit);
    expect(dialog()?.textContent).toContain(message);
    expect(dialogInput().value).toBe('変更後');
    expect(mocks.toastError).not.toHaveBeenCalled();

    await switchTeam();
    await expectClosed();
    expect(mocks.toastError.mock.calls).toEqual([[message]]);

    await click('チーム名を編集');
    expect(dialogInput().value).toBe('切替先');
    expect(dialog()?.textContent).not.toContain(message);
  });

  it('AC-9: チームが変わらない更新では、入力が残る', async () => {
    await openAndType();
    await setTeam('t1', team('t1', '改名後'), [{ ...MEMBERS[0] }]);
    expect(dialogInput().value).toBe('変更後');
  });

  it('AC-12: 保存中に切り替えて元に戻した後の失敗では、閉じない', async () => {
    const response = deferred();
    run.mockReturnValueOnce(response.promise);
    await openAndType();
    await click(submit);
    await switchTeam();
    await setTeam('t1', T1);
    await act(async () => response.reject(new Error()));
    expect(dialog()?.textContent).toContain(message);
    expect(dialogInput().value).toBe('変更後');
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(button(submit)).toBeDefined();
  });
});
