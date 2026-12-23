import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* 参加前の確認ダイアログ: ほかに所属チームが無いときは、脱退すると新しいソロチームが作られることを案内する */

const state = vi.hoisted(() => ({ teamIds: [] as string[] }));

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) =>
    selector({ currentTeamId: 'teamAlpha', teamIds: state.teamIds }),
  leaveTeam: vi.fn(),
}));
vi.mock('@/lib/repositories/teams', () => ({ joinTeam: vi.fn() }));

import { TeamJoinForm } from '@/components/team/TeamJoinForm';

const NOTICE = '脱退すると新しいソロチームが作られ';

describe('TeamJoinForm の確認ダイアログの案内', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const openConfirm = () => {
    act(() => root.render(<TeamJoinForm />));
    const input = defined(container.querySelector<HTMLInputElement>('input'));
    act(() => {
      // React の onChange を発火させるため、ネイティブの setter で値を入れる
      defined(
        defined(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')).set
      ).call(input, 'BETA002');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      defined(container.querySelector('form')).dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true })
      );
    });
  };

  it('所属が現在のチームだけなら、ソロチームが作られることを案内する', () => {
    state.teamIds = ['teamAlpha'];
    openConfirm();
    expect(document.body.textContent).toContain('脱退して参加');
    expect(document.body.textContent).toContain(NOTICE);
  });

  it('ほかに所属チームがあれば、ソロチームの案内を出さない', () => {
    state.teamIds = ['teamAlpha', 'teamGamma'];
    openConfirm();
    expect(document.body.textContent).toContain('脱退して参加');
    expect(document.body.textContent).not.toContain(NOTICE);
  });
});
