import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LeaveTeamDialog } from '@/components/team/LeaveTeamDialog';
import { RemoveMemberDialog } from '@/components/team/RemoveMemberDialog';
import { TeamJoinForm } from '@/components/team/TeamJoinForm';
import type { TeamMember } from '@/types/entities';
import { defined } from '../../helpers/defined';

/* 退出・メンバー削除・コードでの参加の確認は、開いた後にアクティブチームが変わったら何も実行せずに閉じる */

const mocks = vi.hoisted(() => ({
  currentTeamId: 't1',
  currentTeam: { id: 't1', name: '元のチーム' },
  leave: vi.fn(),
  remove: vi.fn(),
  join: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) =>
    selector({
      currentTeamId: mocks.currentTeamId,
      currentTeam: mocks.currentTeam,
      teamIds: ['t1', 't2'],
    }),
  leaveTeam: mocks.leave,
}));
vi.mock('@/lib/repositories/teams', () => ({
  joinTeam: mocks.join,
  removeTeamMember: mocks.remove,
}));
vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }));

const MEMBER = { userId: 'u2', displayName: '相手' } as TeamMember;

/** 開閉は親（チームの画面）が持つので、同じ形で持つ。teamId は画面と同じく現在のチーム */
function Harness({ kind }: { kind: 'leave' | 'remove' }) {
  const [open, setOpen] = useState(true);
  const close = () => setOpen(false);
  const teamId = mocks.currentTeam.id;
  if (kind === 'leave') {
    return (
      <LeaveTeamDialog
        open={open}
        onClose={close}
        teamId={teamId}
        isSoloMember={false}
        isLastMemberWithOthers={false}
      />
    );
  }
  return (
    open && (
      <RemoveMemberDialog
        teamId={teamId}
        member={MEMBER}
        pendingTaskCount={0}
        onClose={close}
        onSuccess={close}
      />
    )
  );
}

const CASES = [
  { kind: 'leave', button: '退出する', run: mocks.leave, args: 't1' },
  {
    kind: 'remove',
    button: '削除する',
    run: mocks.remove,
    args: { teamId: 't1', targetUserId: 'u2' },
  },
] as const;

describe.each(CASES)('#842: 確認中にチームが変わる（$kind）', ({ kind, button, run, args }) => {
  let root: Root;
  let container: HTMLDivElement;

  const render = () => act(async () => root.render(<Harness kind={kind} />));
  const confirmButton = () =>
    Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent === button);
  const click = () => act(async () => defined(confirmButton()).click());
  const switchTeam = async () => {
    mocks.currentTeamId = 't2';
    await render();
    mocks.currentTeam = { id: 't2', name: '切替先' };
    await render();
  };

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    vi.clearAllMocks();
    mocks.currentTeamId = 't1';
    mocks.currentTeam = { id: 't1', name: '元のチーム' };
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('何も実行せずに閉じる', async () => {
    await render();
    await switchTeam();
    await vi.waitFor(() => expect(confirmButton()).toBeUndefined());
    expect(run).not.toHaveBeenCalled();
  });

  it('currentTeam が届く前に開いた確認も、届いたら閉じる', async () => {
    mocks.currentTeamId = 't2';
    await render();
    expect(confirmButton()).toBeDefined();
    mocks.currentTeam = { id: 't2', name: '切替先' };
    await render();
    await vi.waitFor(() => expect(confirmButton()).toBeUndefined());
  });

  it('チームが変わらない更新では閉じない', async () => {
    await render();
    mocks.currentTeam = { id: 't1', name: '改名後' };
    await render();
    expect(confirmButton()).toBeDefined();
  });

  it('実行中にチームが変わっても元のチームに対して実行し、成功したら閉じる', async () => {
    let resolve = () => {};
    run.mockReturnValueOnce(new Promise<void>((r) => (resolve = r)));
    await render();
    await click();
    await switchTeam();
    expect(confirmButton()).toBeDefined();
    await act(async () => resolve());
    await vi.waitFor(() => expect(confirmButton()).toBeUndefined());
    expect(run.mock.calls).toEqual([[args]]);
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it('実行中にチームが変わって失敗したら、閉じてエラーを toast に出す', async () => {
    let reject = (_: Error) => {};
    run.mockReturnValueOnce(new Promise<void>((_, r) => (reject = r)));
    await render();
    await click();
    await switchTeam();
    await act(async () => reject(new Error('失敗')));
    await vi.waitFor(() => expect(confirmButton()).toBeUndefined());
    expect(mocks.toastError).toHaveBeenCalledOnce();
    expect(run.mock.calls).toEqual([[args]]);
  });

  it('チームが変わらない失敗は、確認の中にエラーを出したままにする', async () => {
    run.mockRejectedValueOnce(new Error('失敗しました'));
    await render();
    await click();
    expect(document.body.textContent).toContain(
      kind === 'leave' ? 'チームの脱退に失敗しました' : '失敗しました'
    );
    expect(confirmButton()).toBeDefined();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });
});

describe('#842: 参加の確認中にチームが変わる', () => {
  let root: Root;
  let container: HTMLDivElement;
  const onSuccess = vi.fn();

  const render = () => act(async () => root.render(<TeamJoinForm onSuccess={onSuccess} />));
  const input = () => defined(container.querySelector<HTMLInputElement>('input'));
  const button = (text: string) =>
    Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent === text);
  const openConfirm = async () => {
    await act(async () => {
      // React の onChange を発火させるため、ネイティブの setter で値を入れる
      defined(
        defined(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')).set
      ).call(input(), 'BETA002');
      input().dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      defined(container.querySelector('form')).dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true })
      );
    });
  };
  const switchTeam = async () => {
    mocks.currentTeamId = 't2';
    await render();
    mocks.currentTeam = { id: 't2', name: '切替先' };
    await render();
  };

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    vi.resetAllMocks();
    mocks.currentTeamId = 't1';
    mocks.currentTeam = { id: 't1', name: '元のチーム' };
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('何も実行せずに閉じる', async () => {
    await render();
    await openConfirm();
    await switchTeam();
    await vi.waitFor(() => expect(button('いいえ（脱退して参加）')).toBeUndefined());
    expect(mocks.leave).not.toHaveBeenCalled();
    expect(mocks.join).not.toHaveBeenCalled();
  });

  it('currentTeam が届く前に開いた確認も、届いたら閉じる', async () => {
    mocks.currentTeamId = 't2';
    await render();
    await openConfirm();
    expect(button('いいえ（脱退して参加）')).toBeDefined();
    mocks.currentTeam = { id: 't2', name: '切替先' };
    await render();
    await vi.waitFor(() => expect(button('いいえ（脱退して参加）')).toBeUndefined());
  });

  it('チームが変わらない更新では閉じない', async () => {
    await render();
    await openConfirm();
    mocks.currentTeam = { id: 't1', name: '改名後' };
    await render();
    expect(button('いいえ（脱退して参加）')).toBeDefined();
  });

  describe.each([
    { choice: 'いいえ（脱退して参加）', leaveCalls: [['t1']] },
    { choice: 'はい（そのまま参加）', leaveCalls: [] },
  ])('実行中のチーム変更（$choice）', ({ choice, leaveCalls }) => {
    /** 退出（はい の側は参加）の応答前にチームを切り替え、戻り値で応答させる */
    const run = async (joinError?: Error) => {
      let finish = () => {};
      const gate = new Promise<void>((r) => (finish = r));
      mocks.leave.mockReturnValue(gate);
      mocks.join.mockImplementation(async () => {
        await gate;
        if (joinError) throw joinError;
        return { data: { teamId: 't3' } };
      });
      await render();
      await openConfirm();
      await act(async () => defined(button(choice)).click());
      await switchTeam();
      await act(async () => finish());
    };

    it('元のチームに対して参加まで実行し、成功後の表示は変わらない', async () => {
      await run();
      expect(mocks.leave.mock.calls).toEqual(leaveCalls);
      expect(mocks.join.mock.calls).toEqual([[{ teamCode: 'BETA002' }]]);
      expect(onSuccess).toHaveBeenCalledWith('t3');
      expect(input().value).toBe('');
    });

    it('参加に失敗したら、エラーが見える', async () => {
      await run(Object.assign(new Error(), { code: 'internal' }));
      expect(container.textContent).toContain('チームへの参加に失敗しました');
      expect(onSuccess).not.toHaveBeenCalled();
    });
  });
});
