import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { defined } from '../../helpers/defined';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const fields = () => [...container.querySelectorAll<HTMLInputElement>('input, textarea')];
const labels = () => [...container.querySelectorAll('label')];

describe('Input・Textarea の id', () => {
  it('id を渡さない同じラベルの入力欄は、それぞれのラベルが自分の入力欄に結び付く', () => {
    act(() =>
      root.render(
        <>
          <Input label="メモ" />
          <Input label="メモ" />
          <Textarea label="メモ" />
          <Textarea label="メモ" />
        </>
      )
    );
    expect(new Set(fields().map((f) => f.id)).size).toBe(4);
    expect(labels().map((l) => l.control)).toEqual(fields());
  });

  it('渡した id はそのまま使う', () => {
    act(() =>
      root.render(
        <>
          <Input id="my-input" label="名前" />
          <Textarea id="my-textarea" label="本文" />
        </>
      )
    );
    expect(fields().map((f) => f.id)).toEqual(['my-input', 'my-textarea']);
    expect(defined(labels()[0]).htmlFor).toBe('my-input');
    expect(defined(labels()[1]).htmlFor).toBe('my-textarea');
  });
});
