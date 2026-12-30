import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defined } from '../../helpers/defined';
import CollabResponseForm from '@/components/collab/CollabResponseForm';
import type { CollabSession } from '@/types/entities';

/* CO-035: 送信が失敗したときは理由を表示し、入力を直して送り直せる */

const respondToCollab = vi.hoisted(() => vi.fn());
vi.mock('@/lib/repositories/collabs', () => ({ respondToCollab }));

const LONG_NAME = 'あ'.repeat(51);
const MESSAGE = 'お名前は50文字以内で入力してください';

const session = {
  id: 's1',
  title: 'コラボ',
  proposedDates: [],
  expiresAt: new Date(Date.now() + 7 * 86_400_000),
  participants: [{ id: 'u1', name: LONG_NAME, type: 'member' }],
} as unknown as CollabSession;

let container: HTMLDivElement;
let root: Root;
const onSuccess = vi.fn();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const button = (label: string) =>
  defined([...container.querySelectorAll('button')].find((b) => b.textContent.includes(label)));

const click = (label: string) => act(async () => button(label).click());

/** PC とモバイルの両方を描画するため、先頭（PC）の入力欄を操作する */
const nameInput = () => defined(container.querySelector<HTMLInputElement>('[aria-label="お名前"]'));

function type(input: HTMLInputElement, value: string) {
  const setter = defined(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set);
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('CollabResponseForm', () => {
  it('AC-19 長い名前が拒否された理由を表示し、縮めて送り直すと回答完了になる', async () => {
    respondToCollab.mockRejectedValueOnce(new Error(MESSAGE)).mockResolvedValueOnce({});
    act(() =>
      root.render(
        <CollabResponseForm session={session} teamId="t1" sessionId="s1" onSuccess={onSuccess} />
      )
    );

    await click(LONG_NAME);
    await click('回答を送信する');
    expect(container).toHaveTextContent(MESSAGE);
    expect(onSuccess).not.toHaveBeenCalled();

    type(nameInput(), 'あ'.repeat(50));
    await click('回答を送信する');
    expect(respondToCollab).toHaveBeenLastCalledWith(
      expect.objectContaining({ respondentName: 'あ'.repeat(50) })
    );
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });
});
