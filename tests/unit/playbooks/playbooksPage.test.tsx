import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Playbook } from '@/types/playbooks';

/* 進め方設定（/settings/playbooks）の画面: チームの切り替えと、編集する進め方の切り替え */

// ストアの値は参照を固定する（毎回作り直すと購読の effect が描画のたびに走り直す）
const state = vi.hoisted(() => ({
  teamId: 't1',
  subscribe: vi.fn(),
  members: [],
  categories: [],
  categoriesError: false,
  subscribeCategories: () => () => {},
}));

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) =>
    selector({ currentTeam: { id: state.teamId }, members: state.members }),
}));
vi.mock('@/stores/categories', () => ({
  CATEGORY_LOAD_ERROR: 'カテゴリを読み込めませんでした',
  useCategoryStore: (selector: (s: unknown) => unknown) =>
    selector({
      categories: state.categories,
      error: state.categoriesError,
      subscribe: state.subscribeCategories,
    }),
}));
vi.mock('@/hooks/useTaskItemContext', () => ({
  useTaskItemContext: () => ({ ctx: null, canWrite: true }),
}));
vi.mock('@/components/layout/TopBar', () => ({
  TopBar: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));
const repo = vi.hoisted(() => ({
  createPlaybook: vi.fn(),
  updatePlaybook: vi.fn(),
  deletePlaybook: vi.fn(),
}));
vi.mock('@/lib/repositories/playbooks', () => ({
  subscribePlaybooks: state.subscribe,
  createPlaybook: repo.createPlaybook,
  updatePlaybook: repo.updatePlaybook,
  deletePlaybook: repo.deletePlaybook,
}));

import PlaybooksPage from '@/app/(protected)/settings/playbooks/page';

const playbook = (id: string, name: string): Playbook => ({
  id,
  name,
  version: 1,
  origin: 'manual',
  steps: [
    {
      key: `${id}_step`,
      title: `${name}の工程`,
      defaultAssigneeId: null,
      leadDays: 0,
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
    state.categoriesError = false;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    state.subscribe.mockReset();
    repo.createPlaybook.mockReset();
    repo.updatePlaybook.mockReset();
    repo.deletePlaybook.mockReset();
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

  it('カテゴリの購読に失敗したら、エラーを表示する', () => {
    state.subscribe.mockImplementation((_t: string, next: (p: Playbook[]) => void) => {
      next([playbook('a', '進め方A')]);
      return () => {};
    });
    render();
    expect(alertText()).toBeNull();

    state.categoriesError = true;
    render();
    expect(alertText()).toBe('カテゴリを読み込めませんでした');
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
    act(() => editButtons()[0].click());
    const nameInput = () =>
      defined(container.querySelector<HTMLInputElement>('input[maxlength="60"]'));
    expect(nameInput().value).toBe('進め方A');

    act(() => editButtons()[1].click());
    expect(nameInput().value).toBe('進め方B');
    expect(
      defined(container.querySelector<HTMLInputElement>('input[placeholder^="工程名"]')).value
    ).toBe('進め方Bの工程');
  });
  describe('保存の完了とフォームの開閉', () => {
    const buttons = (text: string) =>
      [...container.querySelectorAll<HTMLButtonElement>('button')].filter(
        (b) => b.textContent === text
      );
    const nameInput = () => container.querySelector<HTMLInputElement>('input[maxlength="60"]');
    const typeInto = (input: HTMLInputElement, value: string) => {
      defined(
        defined(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')).set
      ).call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    /** 呼ばれると、resolve / reject を外から呼ぶまで終わらない保存 */
    const deferred = () => {
      const d = { resolve: () => {}, reject: (_e: Error) => {} };
      const promise = new Promise<void>((res, rej) => {
        d.resolve = res;
        d.reject = rej;
      });
      return { ...d, promise };
    };

    beforeEach(() => {
      state.subscribe.mockImplementation((_t: string, next: (p: Playbook[]) => void) => {
        next([playbook('a', '進め方A'), playbook('b', '進め方B')]);
        return () => {};
      });
    });

    it('A の保存中に B の編集を開くと、A の保存が終わっても B のフォームと入力が残る', async () => {
      const save = deferred();
      repo.updatePlaybook.mockReturnValue(save.promise);
      render();
      act(() => buttons('編集')[0].click());
      await act(async () => buttons('保存する（版を上げる）')[0].click());
      expect(repo.updatePlaybook).toHaveBeenCalledWith('t1', 'a', expect.anything());

      act(() => buttons('編集')[1].click());
      act(() => typeInto(defined(nameInput()), '進め方B改'));
      await act(async () => save.resolve());

      expect(nameInput()?.value).toBe('進め方B改');
      expect(container.textContent).toContain('「進め方B」を編集');
    });

    it('新規作成の保存中に B の編集を開くと、作成が終わっても B のフォームと入力が残る', async () => {
      const save = deferred();
      repo.createPlaybook.mockReturnValue(save.promise);
      render();
      act(() => buttons('進め方を作る')[0].click());
      act(() => typeInto(defined(nameInput()), '新しい進め方'));
      act(() => buttons('工程を追加')[0].click());
      act(() =>
        typeInto(
          defined(container.querySelector<HTMLInputElement>('input[placeholder^="工程名"]')),
          '工程1'
        )
      );
      await act(async () => buttons('作成する')[0].click());
      expect(repo.createPlaybook).toHaveBeenCalledTimes(1);

      act(() => buttons('編集')[1].click());
      act(() => typeInto(defined(nameInput()), '進め方B改'));
      await act(async () => save.resolve());

      expect(nameInput()?.value).toBe('進め方B改');
    });

    it('他の操作をしなければ、編集の保存が終わるとフォームが閉じる', async () => {
      repo.updatePlaybook.mockResolvedValue(undefined);
      render();
      act(() => buttons('編集')[0].click());
      await act(async () => buttons('保存する（版を上げる）')[0].click());
      expect(nameInput()).toBeNull();
    });

    it('他の操作をしなければ、新規作成が終わるとフォームが閉じる', async () => {
      repo.createPlaybook.mockResolvedValue(undefined);
      render();
      act(() => buttons('進め方を作る')[0].click());
      act(() => typeInto(defined(nameInput()), '新しい進め方'));
      act(() => buttons('工程を追加')[0].click());
      act(() =>
        typeInto(
          defined(container.querySelector<HTMLInputElement>('input[placeholder^="工程名"]')),
          '工程1'
        )
      );
      await act(async () => buttons('作成する')[0].click());
      expect(repo.createPlaybook).toHaveBeenCalledTimes(1);
      expect(nameInput()).toBeNull();
    });

    it('保存に失敗すると、フォームは開いたままエラーを出す', async () => {
      repo.updatePlaybook.mockRejectedValue(new Error('書き込みに失敗'));
      render();
      act(() => buttons('編集')[0].click());
      await act(async () => buttons('保存する（版を上げる）')[0].click());
      expect(nameInput()?.value).toBe('進め方A');
      // フォーム内に 1 回だけ出す（ページ側には出さない）
      expect(container.textContent.split('書き込みに失敗')).toHaveLength(2);
      expect(alertText()).toBeNull();
    });

    it('A の保存中に B の編集を開いた後で A の保存が失敗すると、A の保存失敗をページに出し、B のフォームは残る', async () => {
      const save = deferred();
      repo.updatePlaybook.mockReturnValue(save.promise);
      render();
      act(() => buttons('編集')[0].click());
      await act(async () => buttons('保存する（版を上げる）')[0].click());

      act(() => buttons('編集')[1].click());
      act(() => typeInto(defined(nameInput()), '進め方B改'));
      await act(async () => save.reject(new Error('書き込みに失敗')));

      expect(alertText()).toBe('「進め方A」の保存に失敗しました（書き込みに失敗）');
      expect(nameInput()?.value).toBe('進め方B改');
    });

    it('新規作成の保存中に A の編集を開いた後で作成が失敗すると、作成の失敗をページに出す', async () => {
      const save = deferred();
      repo.createPlaybook.mockReturnValue(save.promise);
      render();
      act(() => buttons('進め方を作る')[0].click());
      act(() => typeInto(defined(nameInput()), '新しい進め方'));
      act(() => buttons('工程を追加')[0].click());
      act(() =>
        typeInto(
          defined(container.querySelector<HTMLInputElement>('input[placeholder^="工程名"]')),
          '工程1'
        )
      );
      await act(async () => buttons('作成する')[0].click());

      act(() => buttons('編集')[0].click());
      await act(async () => save.reject(new Error('書き込みに失敗')));

      expect(alertText()).toBe('新しい進め方の保存に失敗しました（書き込みに失敗）');
      expect(nameInput()?.value).toBe('進め方A');
    });

    describe('ページ側のエラーを消すタイミング', () => {
      const DELETE_ERROR = '削除に失敗しました';
      const clickDelete = () =>
        act(async () =>
          defined(container.querySelector<HTMLButtonElement>('[aria-label="削除"]')).click()
        );
      const fillNewForm = () => {
        act(() => buttons('進め方を作る')[0].click());
        act(() => typeInto(defined(nameInput()), '新しい進め方'));
        act(() => buttons('工程を追加')[0].click());
        act(() =>
          typeInto(
            defined(container.querySelector<HTMLInputElement>('input[placeholder^="工程名"]')),
            '工程1'
          )
        );
      };
      const saves = [
        {
          kind: '編集の保存',
          save: repo.updatePlaybook,
          open: () => act(() => buttons('編集')[0].click()),
          submit: '保存する（版を上げる）',
        },
        { kind: '作成', save: repo.createPlaybook, open: fillNewForm, submit: '作成する' },
      ];

      /** 削除を 1 回失敗させて、ページ側のエラーが出た状態にする */
      beforeEach(async () => {
        vi.stubGlobal(
          'confirm',
          vi.fn(() => true)
        );
        repo.deletePlaybook.mockRejectedValueOnce(new Error('書き込みに失敗'));
        render();
        await clickDelete();
        expect(alertText()).toBe(DELETE_ERROR);
      });

      it('次の削除を始めると消え、成功すれば消えたまま', async () => {
        const del = deferred();
        repo.deletePlaybook.mockReturnValue(del.promise);
        await clickDelete();
        expect(alertText()).toBeNull();
        await act(async () => del.resolve());
        expect(alertText()).toBeNull();
      });

      it('次の削除が失敗したら、もう一度出る', async () => {
        const del = deferred();
        repo.deletePlaybook.mockReturnValue(del.promise);
        await clickDelete();
        expect(alertText()).toBeNull();
        await act(async () => del.reject(new Error('書き込みに失敗')));
        expect(alertText()).toBe(DELETE_ERROR);
      });

      it.each(saves)('$kindを始めると消え、成功すれば消えたまま', async (s) => {
        const d = deferred();
        s.save.mockReturnValue(d.promise);
        s.open();
        await act(async () => buttons(s.submit)[0].click());
        expect(alertText()).toBeNull();
        await act(async () => d.resolve());
        expect(alertText()).toBeNull();
      });

      it.each(saves)('$kindがフォームを開いたまま失敗したら、フォーム内にだけ出る', async (s) => {
        s.save.mockRejectedValue(new Error('保存の拒否'));
        s.open();
        await act(async () => buttons(s.submit)[0].click());
        expect(alertText()).toBeNull();
        expect(container.textContent).toContain('保存の拒否');
      });

      it('削除の確認のキャンセル、入力の検証で止まった保存、編集の開閉では消えない', async () => {
        vi.mocked(confirm).mockReturnValue(false);
        await clickDelete();
        expect(repo.deletePlaybook).toHaveBeenCalledTimes(1);
        expect(alertText()).toBe(DELETE_ERROR);

        act(() => buttons('編集')[0].click());
        act(() => typeInto(defined(nameInput()), ''));
        await act(async () => buttons('保存する（版を上げる）')[0].click());
        expect(repo.updatePlaybook).not.toHaveBeenCalled();
        expect(alertText()).toBe(DELETE_ERROR);

        act(() => buttons('キャンセル')[0].click());
        expect(nameInput()).toBeNull();
        expect(alertText()).toBe(DELETE_ERROR);
      });
    });
  });
});
