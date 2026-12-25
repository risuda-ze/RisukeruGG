import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollabSession } from '@/types/entities';
import { inheritedExpiresInDays } from '@/lib/collab/duplicate';

/* CO-019・CO-020: 確定済みコラボの「コピーして新規作成」は、タイトル・パートナー名・有効期限を引き継いだ新規作成フォームを開く */

const NEW_DATE = new Date('2027-01-10T11:00:00.000Z');

const repo = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  updateIfUnchanged: vi.fn(),
  confirm: vi.fn(),
  cancel: vi.fn(),
  reopen: vi.fn(),
}));

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) =>
    selector({
      currentUser: { uid: 'me' },
      currentTeam: { id: 't1' },
      members: [{ userId: 'me', displayName: '自分', avatarUrl: null, role: 'member' }],
    }),
}));
vi.mock('@/lib/repositories/collabs', () => ({
  subscribeCollabSessions: (_teamId: string, cb: (s: CollabSession[]) => void) => {
    cb([source]);
    return () => {};
  },
  createCollabSessionDraft: repo.create,
  updateCollabSession: repo.update,
  updateCollabSessionIfUnchanged: repo.updateIfUnchanged,
  confirmCollabDate: repo.confirm,
  cancelCollabSession: repo.cancel,
  reopenCollabSession: repo.reopen,
}));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('@/components/layout/TopBar', () => ({ TopBar: () => null }));
vi.mock('@/components/ui/DateField', () => ({
  DateField: ({ onChange }: { onChange: (d: Date) => void }) => (
    <button onClick={() => onChange(NEW_DATE)}>日付を選ぶ</button>
  ),
}));

const source: CollabSession = {
  id: 's1',
  title: '確定済みコラボ',
  partnerName: 'ゲーム実況者D',
  createdBy: 'me',
  teamId: 't1',
  proposedDates: [new Date('2026-12-01T10:00:00Z')],
  responses: null,
  expiresAt: new Date('2026-11-13T00:00:00Z'),
  status: 'confirmed',
  confirmedDate: new Date('2026-12-01T10:00:00Z'),
  linkedScheduleId: 'sch1',
  createdAt: new Date('2026-11-01T00:00:00Z'),
  content: '元の内容',
  participants: [{ id: 'ext_1', name: '相手', type: 'external' }],
  participantResponses: { 相手: { '0': 'ok' } },
};

import CollabsPage from '@/app/(protected)/collabs/page';

describe('inheritedExpiresInDays', () => {
  const createdAt = new Date('2026-11-01T00:00:00Z');
  const after = (days: number) => new Date(createdAt.getTime() + days * 86_400_000);

  it('作成日時から有効期限までの日数を返す', () => {
    expect(inheritedExpiresInDays({ createdAt, expiresAt: after(12) })).toBe(12);
  });

  it('作成時に設定できる 1〜30 日に収める', () => {
    expect(inheritedExpiresInDays({ createdAt, expiresAt: after(45) })).toBe(30);
    expect(inheritedExpiresInDays({ createdAt, expiresAt: after(0) })).toBe(1);
  });
});

describe('コラボ調整画面の「コピーして新規作成」（CO-020）', () => {
  let container: HTMLDivElement;
  let root: Root;

  const buttonByText = (text: string) =>
    defined(
      [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
        b.textContent.includes(text)
      )
    );
  const buttonsByExactText = (text: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('button')].filter(
      (b) => b.textContent.trim() === text
    );
  const titleInput = () =>
    document.querySelector<HTMLInputElement>('input[placeholder="コラボのタイトルを入力..."]');
  const typeInto = (input: HTMLInputElement, value: string) => {
    const setter = defined(
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    );
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    act(() => root.render(<CollabsPage />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    Object.values(repo).forEach((fn) => fn.mockReset());
  });

  describe('確定済みコラボの詳細から「コピーして新規作成」を押す', () => {
    beforeEach(() => {
      act(() => buttonByText('詳細').click());
      expect(titleInput()).toBeNull();
      act(() => buttonByText('コピーして新規作成').click());
    });

    it('タイトルを引き継いだ新規作成フォームが開き、元の詳細画面は閉じる', () => {
      expect(titleInput()?.value).toBe('確定済みコラボ');
      expect(buttonByText('新規追加')).toBeTruthy();
      expect(document.body.textContent).not.toContain('再調整する');
    });

    it('作成すると、タイトル・パートナー名・有効期限を引き継ぎ、元のコラボは変更しない', async () => {
      repo.create.mockResolvedValue('s2');

      // 参加者と候補日程は引き継がないので入力する
      const externalInput = defined(
        document.querySelector<HTMLInputElement>('input[placeholder="外部参加者の名前"]')
      );
      act(() => typeInto(externalInput, '新しい相手'));
      act(() => buttonsByExactText('追加')[0].click());
      act(() => buttonByText('別の日程を提案する').click());
      act(() => buttonByText('日付を選ぶ').click());
      act(() => defined(buttonsByExactText('追加').at(-1)).click());
      await act(async () => buttonByText('新規追加').click());

      expect(repo.create).toHaveBeenCalledTimes(1);
      expect(repo.create).toHaveBeenCalledWith(
        't1',
        expect.objectContaining({
          title: '確定済みコラボ',
          partnerName: 'ゲーム実況者D',
          expiresInDays: 12,
          participants: [expect.objectContaining({ name: '新しい相手', type: 'external' })],
          proposedDates: [NEW_DATE],
        })
      );
      for (const fn of [
        repo.update,
        repo.updateIfUnchanged,
        repo.confirm,
        repo.cancel,
        repo.reopen,
      ])
        expect(fn).not.toHaveBeenCalled();
      // 作成後は新規作成フォームが閉じる
      expect(titleInput()).toBeNull();
    });
  });

  it('通常の新規作成は、パートナー名・有効期限を渡さない', async () => {
    repo.create.mockResolvedValue('s3');
    act(() => buttonByText('コラボ調整開始').click());
    expect(titleInput()?.value).toBe('');
    act(() => typeInto(defined(titleInput()), '新規コラボ'));
    const externalInput = defined(
      document.querySelector<HTMLInputElement>('input[placeholder="外部参加者の名前"]')
    );
    act(() => typeInto(externalInput, '相手'));
    act(() => buttonsByExactText('追加')[0].click());
    act(() => buttonByText('別の日程を提案する').click());
    act(() => buttonByText('日付を選ぶ').click());
    act(() => defined(buttonsByExactText('追加').at(-1)).click());
    await act(async () => buttonByText('新規追加').click());

    const data = repo.create.mock.calls[0][1] as Record<string, unknown>;
    expect(data).toMatchObject({ title: '新規コラボ' });
    expect(data).not.toHaveProperty('partnerName');
    expect(data).not.toHaveProperty('expiresInDays');
  });
});
