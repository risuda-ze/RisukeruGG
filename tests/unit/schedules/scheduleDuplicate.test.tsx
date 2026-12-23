import { defined } from '../../helpers/defined';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduleEntry } from '@/types/entities';
import { DRAFT_KEYS, saveDraft } from '@/lib/formDraft';

/* SC-015〜SC-018: スケジュール詳細モーダルからの複製新規作成 */

const repo = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), remove: vi.fn() }));

vi.mock('@/stores/auth', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) => selector({ currentUser: { uid: 'me' } }),
}));
vi.mock('@/lib/repositories/schedules', () => ({
  createSchedule: repo.create,
  updateSchedule: repo.update,
  deleteSchedule: repo.remove,
}));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

import { ScheduleModal } from '@/components/calendar/ScheduleModal';

/* 終日・複数日（12/1〜12/3。保存値は排他的終了の 12/4 00:00） */
const source: ScheduleEntry = {
  id: 'src1',
  title: '週次配信 #20',
  categoryId: 'cat1',
  startAt: new Date(2026, 11, 1),
  endAt: new Date(2026, 11, 4),
  allDay: true,
  description: '告知文',
  participantIds: ['u1', 'u2'],
  collabPartnerName: 'コラボ相手',
  linkedTaskIds: ['t1'],
  createdBy: 'other',
  createdAt: new Date(2026, 10, 1),
  updatedAt: new Date(2026, 10, 2),
};

describe('ScheduleModal の複製新規作成', () => {
  let container: HTMLDivElement;
  let root: Root;
  const onClose = vi.fn();

  const buttonByText = (text: string) =>
    [...container.ownerDocument.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent.includes(text)
    );
  const titleInput = () =>
    defined(
      container.ownerDocument.querySelector<HTMLInputElement>(
        'input[placeholder="予定のタイトルを入力"]'
      )
    );

  function render(node: React.ReactNode) {
    act(() => root.render(node));
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    localStorage.clear();
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    Object.values(repo).forEach((fn) => fn.mockReset());
    onClose.mockReset();
  });

  it('詳細モーダルの「複製」は表示中のスケジュールを渡す。新規作成モーダルには出ない', () => {
    const onDuplicate = vi.fn();
    render(
      <ScheduleModal
        schedule={source}
        teamId="team1"
        canEdit={false}
        categories={[]}
        onClose={onClose}
        onDeleted={vi.fn()}
        onDuplicate={onDuplicate}
      />
    );
    act(() => defined(buttonByText('複製')).click());
    expect(onDuplicate).toHaveBeenCalledWith(source);

    render(
      <ScheduleModal
        schedule={null}
        teamId="team1"
        canEdit
        categories={[]}
        onClose={onClose}
        onDeleted={vi.fn()}
        onDuplicate={onDuplicate}
      />
    );
    expect(buttonByText('複製')).toBeUndefined();
  });

  it('複製元の値で開き、そのまま保存すると同じ内容・同じ期間の新規スケジュールを作る', async () => {
    repo.create.mockResolvedValue('new1');
    render(
      <ScheduleModal
        schedule={null}
        duplicateFrom={source}
        teamId="team1"
        canEdit
        categories={[]}
        onClose={onClose}
        onDeleted={vi.fn()}
      />
    );
    expect(titleInput().value).toBe('週次配信 #20');
    await act(async () => defined(buttonByText('保存する')).click());

    expect(repo.update).not.toHaveBeenCalled();
    expect(repo.create).toHaveBeenCalledWith('team1', {
      title: '週次配信 #20',
      categoryId: 'cat1',
      startAt: source.startAt,
      endAt: source.endAt,
      allDay: true,
      description: '告知文',
      participantIds: ['u1', 'u2'],
      collabPartnerName: null,
      linkedTaskIds: [],
      createdBy: 'me',
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('通常の新規下書きを読まず、上書きも削除もしない', async () => {
    saveDraft(DRAFT_KEYS.SCHEDULE_NEW, {
      title: 'A',
      categoryId: '',
      startAt: null,
      endAt: null,
      description: '',
      allDay: false,
    });
    const before = localStorage.getItem(DRAFT_KEYS.SCHEDULE_NEW);
    repo.create.mockResolvedValue('new1');
    render(
      <ScheduleModal
        schedule={null}
        duplicateFrom={source}
        teamId="team1"
        canEdit
        categories={[]}
        onClose={onClose}
        onDeleted={vi.fn()}
      />
    );
    expect(titleInput().value).toBe('週次配信 #20');
    await act(async () => defined(buttonByText('保存する')).click());
    expect(localStorage.getItem(DRAFT_KEYS.SCHEDULE_NEW)).toBe(before);
  });
});
