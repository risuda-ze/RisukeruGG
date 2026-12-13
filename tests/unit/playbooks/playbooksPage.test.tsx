import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Playbook } from '@/types/briefs';

/* 進め方設定（/settings/playbooks）の画面: チームの切り替えと、編集する進め方の切り替え */

// ストアの値は参照を固定する（毎回作り直すと購読の effect が描画のたびに走り直す）
const state = vi.hoisted(() => ({
  teamId: 't1',
  subscribe: vi.fn(),
  members: [],
  categories: [],
  subscribeCategories: () => () => {},
}));

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) =>
    selector({ currentTeam: { id: state.teamId }, members: state.members }),
}));
vi.mock('@/stores/categories', () => ({
  useCategoryStore: (selector: (s: unknown) => unknown) =>
    selector({ categories: state.categories, subscribe: state.subscribeCategories }),
}));
vi.mock('@/hooks/useTaskItemContext', () => ({
  useTaskItemContext: () => ({ ctx: null, canWrite: true }),
}));
vi.mock('@/components/layout/TopBar', () => ({
  TopBar: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/lib/repositories/playbooks', () => ({
  subscribePlaybooks: state.subscribe,
  createPlaybook: vi.fn(),
  updatePlaybook: vi.fn(),
  deletePlaybook: vi.fn(),
}));

import PlaybooksPage from '@/app/(protected)/settings/playbooks/page';

const playbook = (id: string, name: string): Playbook => ({
  id,
  name,
  version: 1,
  origin: 'manual',
  headerFields: [],
  steps: [
    {
      key: `${id}_step`,
      title: `${name}の工程`,
      roleLabel: null,
      defaultAssigneeId: null,
      leadDays: 0,
      dependsOn: [],
      requiredFields: [],
      reminderDaysBefore: 1,
      optional: false,
    },
  ],
  createdAt: new Date(0),
  updatedAt: new Date(0),
  createdBy: null,
  updatedBy: null,
});

describe('PlaybooksPage', () => {
  let container: HTMLDivElement;
  let root: Root;

  const render = () => act(() => root.render(<PlaybooksPage />));
  const alertText = () => container.querySelector('[role="alert"]')?.textContent ?? null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    state.teamId = 't1';
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    state.subscribe.mockReset();
  });

  it('チームを切り替えると、前のチームのエラーと一覧を出さず、新しいチームの一覧を待つ', () => {
    let deliverT2: (p: Playbook[]) => void = () => {};
    state.subscribe.mockImplementation(
      (teamId: string, next: (p: Playbook[]) => void, onError: () => void) => {
        if (teamId === 't1') onError();
        else deliverT2 = next;
        return () => {};
      }
    );
    render();
    expect(alertText()).toBe('進め方を読み込めませんでした');

    // t2 の購読はまだ値を返していない: エラーは消え、読み込み中の表示になる
    state.teamId = 't2';
    render();
    expect(alertText()).toBeNull();
    expect(container.textContent).not.toContain('進め方がまだありません');

    act(() => deliverT2([playbook('p2', 'チーム2の進め方')]));
    expect(container.textContent).toContain('チーム2の進め方');
  });

  it('一覧を読み込んだ後にチームを切り替えると、前のチームの一覧を出さない', () => {
    state.subscribe.mockImplementation((teamId: string, next: (p: Playbook[]) => void) => {
      if (teamId === 't1') next([playbook('p1', 'チーム1の進め方')]);
      return () => {};
    });
    render();
    expect(container.textContent).toContain('チーム1の進め方');

    state.teamId = 't2';
    render();
    expect(container.textContent).not.toContain('チーム1の進め方');
  });

  it('A の編集を開いたまま B の「編集」を押すと、フォームが B の内容になる', () => {
    state.subscribe.mockImplementation((_t: string, next: (p: Playbook[]) => void) => {
      next([playbook('a', '進め方A'), playbook('b', '進め方B')]);
      return () => {};
    });
    render();
    const editButtons = () =>
      [...container.querySelectorAll<HTMLButtonElement>('button')].filter(
        (b) => b.textContent === '編集'
      );
    act(() => editButtons()[0]!.click());
    const nameInput = () => container.querySelector<HTMLInputElement>('input[maxlength="60"]')!;
    expect(nameInput().value).toBe('進め方A');

    act(() => editButtons()[1]!.click());
    expect(nameInput().value).toBe('進め方B');
    expect(container.querySelector<HTMLInputElement>('input[placeholder^="工程名"]')!.value).toBe(
      '進め方Bの工程'
    );
  });
});
