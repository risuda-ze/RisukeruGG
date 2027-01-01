import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PrivacyPolicyPage from '@/app/privacy-policy/page';
import TermsPage from '@/app/terms/page';
import { LEGAL_REVISION_DATE, LegalUpdateNotice } from '@/components/dashboard/LegalUpdateNotice';

let container: HTMLDivElement;
let root: Root;

function mount() {
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  act(() => root.render(<LegalUpdateNotice />));
}

function unmount() {
  act(() => root.unmount());
  container.remove();
}

beforeEach(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true));

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe('法務文書の改定', () => {
  it.each([
    ['プライバシーポリシー', PrivacyPolicyPage],
    ['利用規約', TermsPage],
  ])('%s の最終改定日（冒頭・末尾）がお知らせの改定日と一致する', (_, Page) => {
    const [y, m, d] = LEGAL_REVISION_DATE.split('-').map(Number);
    const page = document.createElement('div');
    page.innerHTML = renderToStaticMarkup(<Page />);
    const dates = page.textContent.match(/最終改定日: \d+年\d+月\d+日/g);
    expect(dates).toEqual(Array(2).fill(`最終改定日: ${y}年${m}月${d}日`));
  });

  it('前回のお知らせを閉じていても出て、閉じると再表示しない', () => {
    window.localStorage.setItem('legal-notice-dismissed:2026-09-06', '1');
    mount();
    const close = container.querySelector<HTMLButtonElement>('[aria-label="この告知を閉じる"]');
    expect(close).not.toBeNull();
    act(() => close?.click());
    expect(container.innerHTML).toBe('');
    unmount();

    mount();
    expect(container.innerHTML).toBe('');
    unmount();
  });
});
