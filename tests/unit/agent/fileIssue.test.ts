import { describe, it, expect } from 'vitest';
import { missingBugSections } from '../../../scripts/agent/lib.mjs';

const full = `## 根拠
src/lib/a.ts:10。手順 1 で 500 が返る
## 期待する挙動の出典
仕様に記載なし
## 確認していないこと
なし`;

describe('scripts/agent/lib.mjs の missingBugSections', () => {
  it.each([
    ['全項目あり', full, []],
    ['人間用フォームの ### 見出しでも通る', full.replaceAll('## ', '### '), []],
    [
      '見出しが 1 つ欠ける',
      full.replace('## 期待する挙動の出典\n仕様に記載なし\n', ''),
      ['期待する挙動の出典'],
    ],
    ['見出しの中身が空', full.replace(/なし$/, ''), ['確認していないこと']],
    [
      '中身が空白と HTML コメントだけ',
      full.replace('仕様に記載なし', '  <!-- ここに書く -->  '),
      ['期待する挙動の出典'],
    ],
    [
      '見出しの直後に別の見出し',
      `## 根拠\n## 期待する挙動の出典\nx\n## 確認していないこと\nx`,
      ['根拠'],
    ],
    ['見出し名の一部一致は数えない', full.replace('## 根拠', '## 根拠の補足'), ['根拠']],
    ['CRLF の本文', full.replaceAll('\n', '\r\n'), []],
    ['空の本文', '', ['根拠', '期待する挙動の出典', '確認していないこと']],
  ])('%s', (_, body, expected) => {
    expect(missingBugSections(body)).toEqual(expected);
  });
});
