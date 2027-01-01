// 画面を描画するユニットテストで使う、ダイアログと入力欄の操作
import { act } from 'react';
import { defined } from './defined';

export const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');

/** 文言か aria-label が一致するボタン。ダイアログがあればその中だけを探す（画面側の同じ文言を押さないため） */
export const button = (name: string) =>
  Array.from((dialog() ?? document.body).querySelectorAll('button')).find(
    (b) => b.textContent === name || b.getAttribute('aria-label') === name
  );

export const click = (name: string) => act(async () => defined(button(name)).click());

export const dialogInput = () => defined(dialog()?.querySelector('input'));

/** React の onChange を発火させるため、ネイティブの setter で値を入れる */
export const typeInDialog = (value: string) =>
  act(async () => {
    const input = dialogInput();
    defined(defined(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')).set).call(
      input,
      value
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

/** 呼び出し側が後から成功・失敗させる応答 */
export function deferred() {
  let resolve = () => {};
  let reject = (_: Error) => {};
  const promise = new Promise<void>((res, rej) => {
    resolve = () => res();
    reject = rej;
  });
  return { promise, resolve, reject };
}
