import { describe, it, expect, vi, beforeEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { missingBugSections, findOpenIssueByTitle } from '../../../scripts/agent/lib.mjs';

vi.mock('node:child_process', () => {
  const spawnSync = vi.fn();
  return { spawnSync, default: { spawnSync } };
});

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

describe('scripts/agent/lib.mjs の findOpenIssueByTitle', () => {
  const issues = [
    { number: 1, title: '例外の握りつぶし（補足）', url: 'u1' },
    { number: 2, title: ' Flaky Test を retry で隠す ', url: 'u2' },
  ];
  beforeEach(() => {
    vi.mocked(spawnSync).mockReset();
    vi.mocked(spawnSync).mockReturnValue({
      status: 0,
      stdout: JSON.stringify(issues),
      stderr: '',
    } as ReturnType<typeof spawnSync>);
  });

  it('検索 API を使わず、ラベルで絞った open Issue の一覧を取る', () => {
    findOpenIssueByTitle('review-finding', '例外の握りつぶし');
    const [cmd, ghArgs] = vi.mocked(spawnSync).mock.calls[0];
    expect(cmd).toBe('gh');
    expect(ghArgs).toEqual([
      'issue',
      'list',
      '--state',
      'open',
      '--label',
      'review-finding',
      '--limit',
      '1000',
      '--json',
      'number,title,url',
    ]);
    expect(ghArgs).not.toContain('--search');
  });

  it.each([
    ['前後の空白と大文字小文字を無視して一致', '  flaky test を RETRY で隠す', 2],
    ['部分一致は重複としない', '例外の握りつぶし', undefined],
    ['一致なし', '別の指摘', undefined],
  ])('%s', (_, title, expected) => {
    expect(findOpenIssueByTitle('review-finding', title)?.number).toBe(expected);
  });
});
