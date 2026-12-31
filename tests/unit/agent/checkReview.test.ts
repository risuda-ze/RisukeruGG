// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

// 本物の check-review.mjs を、gh だけ差し替えて起動する。現在のリポジトリは o/r で、番号で指定した Issue はそこから読む
const dir = mkdtempSync(join(tmpdir(), 'check-review-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const stub = join(dir, 'stub.mjs');
writeFileSync(
  stub,
  `import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const { pr, issues, numberError } = JSON.parse(process.env.GH_STUB);
cp.spawnSync = (cmd, [kind, , target]) => {
  if (numberError && kind === 'issue' && !String(target).startsWith('https:'))
    return { status: 1, stdout: '', stderr: numberError };
  const url = String(target).startsWith('https:') ? target : 'https://github.com/o/r/issues/' + target;
  const out =
    cmd === 'gh' && kind === 'pr'
      ? pr
      : cmd === 'gh' && issues[url] && { url, labels: issues[url].map((name) => ({ name })) };
  return out
    ? { status: 0, stdout: JSON.stringify(out), stderr: '' }
    : {
        status: 1,
        stdout: '',
        stderr: 'GraphQL: Could not resolve to an issue or pull request with the number of ' + url.split('/').pop() + '. (repository.issue)',
      };
};
syncBuiltinESMExports();
`
);

const sha = 'a'.repeat(40);
const passed = [
  `<!-- review:primary pass sha=${sha} scope=full -->`,
  `<!-- review:audit pass sha=${sha} scope=full -->`,
  `<!-- review:report sha=${sha} -->`,
].map((body) => ({ body }));

const SAME = 'https://github.com/o/r/issues/1';
const SAME_OTHER_NUMBER = 'https://github.com/o/r/issues/2';
const SAME_OWNER = 'https://github.com/o/other/issues/1';
const SAME_NAME = 'https://github.com/other/r/issues/1';
const NO_LOCAL_NUMBER = 'https://github.com/o/other/issues/9';

function check(
  closing: string[],
  issues: Record<string, string[]>,
  over: object = {},
  numberError = ''
) {
  const pr = {
    number: 372,
    headRefOid: sha,
    baseRefName: 'develop',
    comments: passed,
    closingIssuesReferences: closing.map((url) => ({ number: Number(url.split('/').pop()), url })),
    files: [{ path: 'src/a.ts' }],
    changedFiles: 1,
    ...over,
  };
  return spawnSync(
    process.execPath,
    ['--import', pathToFileURL(stub).href, resolve('scripts/agent/check-review.mjs'), '372'],
    {
      encoding: 'utf8',
      env: { ...process.env, GH_STUB: JSON.stringify({ pr, issues, numberError }) },
    }
  );
}

describe('scripts/agent/check-review.mjs の閉じる Issue', () => {
  it.each([
    ['同じ owner の別リポジトリ', [SAME_OWNER], { [SAME_OWNER]: ['bug'], [SAME]: ['bug'] }],
    ['別 owner の同名リポジトリ', [SAME_NAME], { [SAME_NAME]: ['bug'], [SAME]: ['bug'] }],
    ['現在のリポジトリに無い番号', [NO_LOCAL_NUMBER], { [NO_LOCAL_NUMBER]: ['bug'] }],
    [
      '同じリポジトリの bug 以外と別リポジトリの bug',
      [SAME, SAME_NAME],
      { [SAME]: [], [SAME_NAME]: ['bug'] },
    ],
    ['同じリポジトリの bug 以外だけ', [SAME], { [SAME]: ['enhancement'] }],
    ['閉じる Issue なし', [], {}],
  ])('%s なら不合格にして人間に依頼する', (_, closing, issues) => {
    const r = check(closing, issues);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('仕様 PR でも、bug ラベル付き Issue を閉じる PR でもない');
    expect(r.stdout).toContain('人間にマージを依頼');
  });

  it.each([
    ['同じリポジトリの bug だけ', [SAME], { [SAME]: ['bug'] }],
    [
      '別リポジトリの Issue が混ざる',
      [NO_LOCAL_NUMBER, SAME_NAME, SAME_OTHER_NUMBER],
      { [NO_LOCAL_NUMBER]: [], [SAME_NAME]: [], [SAME]: [], [SAME_OTHER_NUMBER]: ['bug'] },
    ],
  ])('%s なら合格にする', (_, closing, issues) => {
    const r = check(closing, issues);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it.each([
    ['main 向け', { baseRefName: 'main' }],
    ['レビュー不足', { comments: passed.slice(2) }],
    ['レポート不足', { comments: passed.slice(0, 2) }],
  ])('同じリポジトリの bug でも、%s なら不合格', (_, over) => {
    expect(check([SAME], { [SAME]: ['bug'] }, over).status).toBe(1);
  });

  it.each(['HTTP 502: Bad Gateway', 'GraphQL: API rate limit exceeded'])(
    '番号の読み取りが %s で失敗したら、判定せずにエラーにする',
    (numberError) => {
      const r = check([SAME], { [SAME]: ['bug'] }, {}, numberError);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain(numberError);
      expect(r.stdout).toBe('');
    }
  );

  it('仕様 PR は閉じる Issue に関係なく合格にする', () => {
    const r = check([SAME_NAME], {}, { files: [{ path: 'docs/a.md' }] });
    expect(r.status).toBe(0);
  });
});
