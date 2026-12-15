import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* 退出ダイアログ: 新しいソロチームの案内は、退出後にほかの所属チームが残らないときだけ出す */

const state = vi.hoisted(() => ({ teamIds: [] as string[] }));

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector({ teamIds: state.teamIds }),
}));
vi.mock('@/lib/repositories/teams', () => ({ leaveSpecificTeam: vi.fn() }));

import { LeaveTeamDialog } from '@/components/team/LeaveTeamDialog';

describe('LeaveTeamDialog の案内', () => {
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

  const render = (isSoloMember: boolean) =>
    act(() =>
      root.render(
        <LeaveTeamDialog
          open
          onClose={() => {}}
          teamId="teamAlpha"
          isSoloMember={isSoloMember}
          isLastMemberWithOthers={false}
        />
      )
    );

  for (const isSoloMember of [false, true]) {
    const label = isSoloMember ? 'ソロチーム' : 'ほかに所属者がいるチーム';

    it(`${label}: 所属が退出するチームだけなら、新しいソロチームを案内する`, () => {
      state.teamIds = ['teamAlpha'];
      render(isSoloMember);
      expect(document.body.textContent).toMatch(
        /新しいソロチームが作成されます|ソロチームに自動移行します/
      );
      expect(document.body.textContent).not.toContain('ほかの所属チームに切り替わります');
    });

    it(`${label}: ほかに所属チームがあれば、そのチームへの切り替えを案内する`, () => {
      state.teamIds = ['teamAlpha', 'teamBeta'];
      render(isSoloMember);
      expect(document.body.textContent).toContain('ほかの所属チームに切り替わります');
      expect(document.body.textContent).not.toMatch(/新しいソロチーム|ソロチームに自動移行/);
    });
  }
});
