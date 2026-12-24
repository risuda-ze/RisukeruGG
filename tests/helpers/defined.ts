/**
 * テスト用。値が null / undefined ならその場でテストを失敗させ、絞り込んだ値を返す。
 * 非 null アサーション（`!`）の代わりに使う。
 */
export function defined<T>(value: T): NonNullable<T> {
  if (value === null || value === undefined) {
    throw new Error(`値があるはずの箇所が ${String(value)} でした`);
  }
  return value;
}
