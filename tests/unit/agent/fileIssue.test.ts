import { describe, it, expect, vi, beforeEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  missingBugSections,
  findOpenIssueByTitle,
  priorityLine,
} from '../../../scripts/agent/lib.mjs';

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

describe('scripts/agent/lib.mjs の priorityLine', () => {
  it('重要度と理由を 1 行にする', () => {
    expect(priorityLine('中', ' 条件が限られる ')).toBe('**重要度: 中** — 条件が限られる');
  });

  it.each([
    ['重要度が無い', undefined, '理由'],
    ['決めた 3 段階に無い', '最高', '理由'],
    ['Object の既定のプロパティ名', 'toString', '理由'],
    ['理由が空白だけ', '高', ' '],
  ])('%s なら例外にする', (_, priority, reason) => {
    expect(() => priorityLine(priority, reason)).toThrow();
  });
});

describe('scripts/agent/lib.mjs の findOpenIssueByTitle', () => {
  const finding = [{ name: 'review-finding' }, { name: 'agent-found' }];
  const issues = [
    { number: 1, title: '例外の握りつぶし（補足）', url: 'u1', labels: finding },
    { number: 2, title: ' Flaky Test を retry で隠す ', url: 'u2', labels: finding },
    { number: 3, title: '別ラベルの同名', url: 'u3', labels: [{ name: 'bug' }] },
    { number: 4, title: '別ラベルの同名', url: 'u4', labels: finding },
    { number: 5, title: 'ラベルなし', url: 'u5', labels: [] },
  ];
  beforeEach(() => {
    vi.mocked(spawnSync).mockReset();
    vi.mocked(spawnSync).mockReturnValue({
      status: 0,
      stdout: JSON.stringify(issues),
      stderr: '',
    } as ReturnType<typeof spawnSync>);
  });

  // gh は --state・--limit・--json 以外の絞り込み（--label・--search など）があると検索 API に切り替える。
  // gh が実際に使う API はここでは確かめられないので、渡す引数を固定する
  it('gh issue list に渡す引数は --state・--limit・--json だけ（--label・--search を渡さない）', () => {
    findOpenIssueByTitle('review-finding', '例外の握りつぶし');
    const [cmd, ghArgs] = vi.mocked(spawnSync).mock.calls[0];
    expect(cmd).toBe('gh');
    expect(ghArgs).toEqual([
      'issue',
      'list',
      '--state',
      'open',
      '--limit',
      '1000',
      '--json',
      'number,title,url,labels',
    ]);
    expect(ghArgs).not.toContain('--label');
    expect(ghArgs).not.toContain('--search');
  });

  it.each([
    ['前後の空白と大文字小文字を無視して一致', '  flaky test を RETRY で隠す', 2],
    ['部分一致は重複としない', '例外の握りつぶし', undefined],
    ['一致なし', '別の指摘', undefined],
    ['同じタイトルでも別ラベルの Issue は飛ばし、ラベルが合うものを返す', '別ラベルの同名', 4],
    ['ラベルの無い Issue は重複としない', 'ラベルなし', undefined],
  ])('%s', (_, title, expected) => {
    expect(findOpenIssueByTitle('review-finding', title)?.number).toBe(expected);
  });
});

describe('scripts/agent/file-issue.mjs の指摘キーによる再記録の判別', () => {
  const url = 'https://github.com/o/r/pull/1#issuecomment-1';
  const key = (id: string) => `指摘キー: ${url} ${id}`;
  const issueUrl = 'https://github.com/o/r/issues/9';

  // recorded は既存 Issue の本文とコメント。返り値は gh の呼び出し（'issue comment' など）と出力
  async function record(
    body: string,
    recorded: { body: string; comments?: string[] },
    kind = 'finding'
  ) {
    const calls: string[] = [];
    vi.mocked(spawnSync).mockReset();
    vi.mocked(spawnSync).mockImplementation(((_: string, a: string[]) => {
      const call = `${a[0]} ${a[1]}`;
      calls.push(call);
      const label = kind === 'finding' ? 'review-finding' : 'agent-found';
      const stdout =
        call === 'issue list'
          ? JSON.stringify([{ number: 9, title: 'T', url: issueUrl, labels: [{ name: label }] }])
          : call === 'issue view'
            ? JSON.stringify({
                body: recorded.body,
                comments: (recorded.comments ?? []).map((c) => ({ body: c })),
              })
            : '';
      return { status: 0, stdout, stderr: '' };
    }) as unknown as typeof spawnSync);
    const dir = mkdtempSync(join(tmpdir(), 'file-issue-test-'));
    const file = join(dir, 'body.md');
    writeFileSync(file, body);
    const argv = process.argv;
    const extra = kind === 'finding' ? [] : ['--priority', '低', '--reason', '理由'];
    process.argv = ['node', 'file-issue.mjs', '--kind', kind, '--title', 'T', '--body-file', file];
    process.argv.push(...extra);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      vi.resetModules();
      await import('../../../scripts/agent/file-issue.mjs');
      return { calls, out: log.mock.calls.flat().join('\n') };
    } finally {
      process.argv = argv;
      log.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it.each([
    ['本文に同じキー', { body: `現象\n${key('R1')}\n\n---\n発見元: x` }],
    ['コメントに同じキー', { body: '現象', comments: ['別の記録', `現象\r\n${key('R1')}\r\n`] }],
  ])('%s があれば追記せず、記録済みと既存 Issue の URL を出す', async (_, recorded) => {
    const { calls, out } = await record(`現象\n${key('R1')}`, recorded);
    expect(calls).not.toContain('issue comment');
    expect(calls).not.toContain('issue create');
    expect(out).toContain('記録済み');
    expect(out).toContain(issueUrl);
  });

  it('複数のキーが本文とコメントに分かれて全部記録済みなら追記しない', async () => {
    const { calls } = await record(`${key('R1')}\n${key('指摘 2')}`, {
      body: key('R1'),
      comments: [key('指摘 2')],
    });
    expect(calls).not.toContain('issue comment');
  });

  it('task でも同じキーがあれば追記しない', async () => {
    const { calls } = await record(key('確認漏れ 1'), { body: key('確認漏れ 1') }, 'task');
    expect(calls).not.toContain('issue comment');
  });

  it.each([
    ['別の指摘', key('R2'), key('R1')],
    ['記録済みのキーを前方に含む ID', key('R10'), key('R1')],
    ['記録済みのキーの前方一致になる ID', key('R1'), key('R10')],
    ['別の PR', key('R1').replace('pull/1#', 'pull/2#'), key('R1')],
    ['未記録のキーが 1 つでもある', `${key('R1')}\n${key('R2')}`, key('R1')],
    ['キーが無い', '現象', '現象'],
  ])('%s なら追記する', async (_, body, recorded) => {
    const { calls } = await record(body, { body: recorded });
    expect(calls).toContain('issue comment');
  });

  it('キーが無ければ既存 Issue の本文・コメントを読まない', async () => {
    const { calls } = await record('現象', { body: '現象' });
    expect(calls).not.toContain('issue view');
  });
});
