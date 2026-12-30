/**
 * onSnapshot の次の値のコールバックを作る。変換の例外は SDK が捕まえず onError に届かないので、ここで渡す。
 * callback の例外は、読み込みの失敗ではないので捕まえない。
 */
export function convertSnapshot<S, T>(
  convert: (snap: S) => T,
  callback: (value: T) => void,
  onError?: (error: Error) => void
): (snap: S) => void {
  return (snap) => {
    let value: T;
    try {
      value = convert(snap);
    } catch (e) {
      // console.error だと Sentry が集めないので、捕まえられなかった例外と同じ経路に報告する
      reportError(e);
      onError?.(e as Error);
      return;
    }
    callback(value);
  };
}
