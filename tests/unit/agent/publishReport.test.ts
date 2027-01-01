import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sh, pushDirToBranch, UI_RE } from '../../../scripts/agent/lib.mjs';

const LIB_URL = pathToFileURL(resolve('scripts/agent/lib.mjs')).href;

describe('saveReportFromStdin', () => {
  const run = (dir: string, input: string) =>
    spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { saveReportFromStdin } from ${JSON.stringify(LIB_URL)}; saveReportFromStdin(process.argv[1]);`,
        dir,
      ],
      { input, encoding: 'utf8' }
    );

  it('標準入力の本文を、無いディレクトリも作って report.md に保存する', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'stdin-report-')), 'pr-1');
    const body = '# 最終レポート\n\n| セット | 範囲 |\n「引用」 $(echo x) `gh pr merge`\n';
    expect(run(dir, body).status).toBe(0);
    expect(readFileSync(join(dir, 'report.md'), 'utf8')).toBe(body);
  });

  it('本文が空なら失敗する', () => {
    const r = run(mkdtempSync(join(tmpdir(), 'stdin-report-')), ' \n');
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('本文が空');
  });
});

// git を何十回も起動するため、Windows では既定の 5 秒に収まらない
const GIT_TIMEOUT = 60_000;

describe('pushDirToBranch', () => {
  // 一時リポジトリと bare リモートを作り、report.md を 1 つ置く
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), 'agent-lib-'));
    const remote = join(root, 'remote.git');
    const repo = join(root, 'repo');
    const src = join(root, 'src');
    sh('git', ['init', '--bare', remote]);
    sh('git', ['init', repo]);
    const git = (...a: string[]) => sh('git', ['-C', repo, ...a]).stdout.trim();
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    git('config', 'commit.gpgsign', 'false');
    git('remote', 'add', 'origin', remote);
    git('commit', '--allow-empty', '-m', 'init');
    mkdirSync(src);
    writeFileSync(join(src, 'report.md'), 'v1');
    const remoteGit = (...a: string[]) => sh('git', ['-C', remote, ...a]).stdout.trim();
    const push = (destName: string, message: string) =>
      pushDirToBranch({ repo, branch: 'review-reports', srcDir: src, destName, message });
    return { root, repo, src, git, remoteGit, push };
  };

  it(
    'リモートにブランチが無い初回は orphan で作り、2回目以降は追記する。差分が無くても失敗しない',
    () => {
      const { src, remoteGit, push } = setup();

      // 初回: 空白と # を含むメッセージでコミットされ、main と履歴を共有しない
      push('pr-1', 'report: PR #1 @ abc1234');
      expect(remoteGit('log', '--format=%s', 'review-reports')).toBe('report: PR #1 @ abc1234');
      expect(remoteGit('show', 'review-reports:pr-1/report.md')).toBe('v1');

      // 同じ内容の再投稿: コミットは増えず、失敗もしない
      push('pr-1', 'report: PR #1 @ abc1234');
      expect(remoteGit('rev-list', '--count', 'review-reports')).toBe('1');

      // 別 PR: 既存のブランチに積む
      writeFileSync(join(src, 'report.md'), 'v2');
      push('pr-2', 'report: PR #2 @ def5678');
      expect(remoteGit('rev-list', '--count', 'review-reports')).toBe('2');
      expect(remoteGit('show', 'review-reports:pr-1/report.md')).toBe('v1');
      expect(remoteGit('show', 'review-reports:pr-2/report.md')).toBe('v2');
    },
    GIT_TIMEOUT
  );

  it(
    'push が失敗したら例外を投げる',
    () => {
      const { root, git, push } = setup();
      // 取得はできるが push 先が存在しないリモート
      git('remote', 'set-url', '--push', 'origin', join(root, 'no-such.git'));
      expect(() => push('pr-1', 'm')).toThrow(
        / push origin HEAD:refs\/heads\/review-reports が失敗/
      );
    },
    GIT_TIMEOUT
  );

  it(
    '初回に commit 後の push だけ失敗しても、再実行で push でき、一時ワークツリーも残らない',
    () => {
      const { root, git, remoteGit, push } = setup();
      const remote = join(root, 'remote.git');
      git('remote', 'set-url', '--push', 'origin', join(root, 'no-such.git'));
      expect(() => push('pr-1', 'report: PR #1 @ abc1234')).toThrow(/ push origin HEAD:/);
      expect(git('branch', '--list', 'review-reports*')).toBe('');

      git('remote', 'set-url', '--push', 'origin', remote);
      push('pr-1', 'report: PR #1 @ abc1234');
      expect(remoteGit('log', '--format=%s', 'review-reports')).toBe('report: PR #1 @ abc1234');
      expect(remoteGit('show', 'review-reports:pr-1/report.md')).toBe('v1');
      expect(git('worktree', 'list').split('\n')).toHaveLength(1);
    },
    GIT_TIMEOUT
  );

  it(
    '前回の一時ワークツリーが後始末されずに残っていても、再実行で push できる',
    () => {
      const { root, git, remoteGit, push } = setup();
      const remote = join(root, 'remote.git');
      git('remote', 'set-url', '--push', 'origin', join(root, 'no-such.git'));
      expect(() => push('pr-1', 'm1')).toThrow(/ push origin HEAD:/);
      // 後始末に失敗した状態を作る: 同名ブランチを持つ一時ワークツリーを残す
      const left = mkdtempSync(join(tmpdir(), 'review-reports-'));
      rmSync(left, { recursive: true });
      git('worktree', 'add', '-b', 'review-reports', left);
      const before = git('worktree', 'list');

      git('remote', 'set-url', '--push', 'origin', remote);
      push('pr-1', 'm2');
      expect(remoteGit('log', '--format=%s', 'review-reports')).toBe('m2');
      // 残っていたものには触れず、この実行の分は残さない
      expect(git('worktree', 'list')).toBe(before);
    },
    GIT_TIMEOUT
  );

  it.each([
    ['リモートにブランチがある', true],
    ['リモートにブランチが無い', false],
  ])(
    '%s場合に、ディレクトリが消えた一時ワークツリーが branch を使ったまま残っていても push できる',
    (_, onRemote) => {
      const { root, git, remoteGit, push } = setup();
      const remote = join(root, 'remote.git');
      if (onRemote) {
        push('pr-1', 'm1');
      } else {
        git('remote', 'set-url', '--push', 'origin', join(root, 'no-such.git'));
        expect(() => push('pr-1', 'm1')).toThrow(/ push origin HEAD:/);
        git('remote', 'set-url', '--push', 'origin', remote);
      }
      // 後始末に失敗し、一時ディレクトリだけ消えた状態（prunable）を作る
      const left = mkdtempSync(join(tmpdir(), 'review-reports-'));
      rmSync(left, { recursive: true });
      git('worktree', 'add', '-B', 'review-reports', left);
      rmSync(left, { recursive: true });
      expect(git('worktree', 'list', '--porcelain')).toContain('prunable');
      const before = git('worktree', 'list');

      writeFileSync(join(root, 'src', 'report.md'), 'v2');
      push('pr-1', 'm2');
      expect(remoteGit('log', '-1', '--format=%s', 'review-reports')).toBe('m2');
      expect(remoteGit('show', 'review-reports:pr-1/report.md')).toBe('v2');
      expect(git('worktree', 'list')).toBe(before);
    },
    GIT_TIMEOUT
  );

  // 先の実行の途中で、同じリポジトリから後の実行を最後まで走らせる。git の hook から別プロセスで始める
  it.each([
    ['ファイルを置いた直後', 'pre-commit', true],
    ['コミット直後', 'post-commit', true],
    ['ファイルを置いた直後', 'pre-commit', false],
    ['コミット直後', 'post-commit', false],
    // リモートの ref を受け取った後に先を越される。拒否は [remote rejected] になる
    ['push の直前', 'pre-push', true],
    ['push の直前', 'pre-push', false],
  ])(
    '%s（%s）に後の実行が始まっても、両方のレポートがリモートに残る（リモートにブランチあり: %s）',
    (_, hook, onRemote) => {
      const { root, repo, src, git, remoteGit, push } = setup();
      if (onRemote) push('pr-0', 'm0');
      const second = join(root, 'second.mjs');
      const done = join(root, 'second.done');
      const opts = { repo, branch: 'review-reports', srcDir: src, destName: 'pr-2', message: 'm2' };
      writeFileSync(
        second,
        `import { writeFileSync } from 'node:fs';
         import { pushDirToBranch } from ${JSON.stringify(LIB_URL)};
         // 後の実行の commit・push でも hook が動くので、2 回目は始めない
         try { writeFileSync(${JSON.stringify(done)}, '', { flag: 'wx' }); } catch { process.exit(0); }
         pushDirToBranch(${JSON.stringify(opts)});
         writeFileSync(${JSON.stringify(done)}, 'ok');`
      );
      const sq = (p: string) => `'${p.replaceAll('\\', '/')}'`;
      writeFileSync(
        join(repo, '.git', 'hooks', hook),
        // hook には GIT_DIR などが渡る。残すと後の実行の git が先の実行のワークツリーを操作する
        `#!/bin/sh\nunset $(git rev-parse --local-env-vars)\n${sq(process.execPath)} ${sq(second)}\n`,
        { mode: 0o755 }
      );

      push('pr-1', 'm1');
      expect(readFileSync(done, 'utf8')).toBe('ok');
      expect(remoteGit('show', 'review-reports:pr-1/report.md')).toBe('v1');
      expect(remoteGit('show', 'review-reports:pr-2/report.md')).toBe('v1');
      if (onRemote) expect(remoteGit('show', 'review-reports:pr-0/report.md')).toBe('v1');
      expect(git('worktree', 'list').split('\n')).toHaveLength(1);
      expect(git('branch', '--list', 'review-reports*')).toBe('');
    },
    GIT_TIMEOUT
  );

  it(
    'push の拒否が続いたら、3 回作り直した後に git の出力を含むエラーにして後始末する',
    () => {
      const { root, git, push } = setup();
      const tries = join(root, 'tries');
      const sq = `'${tries.replaceAll('\\', '/')}'`;
      // 5 回目からは受け付ける。上限が効かないときに、無限に繰り返さず失敗させる
      writeFileSync(
        join(root, 'remote.git', 'hooks', 'pre-receive'),
        `#!/bin/sh\necho >> ${sq}\n[ $(wc -l < ${sq}) -gt 4 ]\n`,
        { mode: 0o755 }
      );
      expect(() => push('pr-1', 'm1')).toThrow(
        / push origin HEAD:[\s\S]*pre-receive hook declined/
      );
      expect(readFileSync(tries, 'utf8').split('\n')).toHaveLength(5);
      expect(git('worktree', 'list').split('\n')).toHaveLength(1);
      expect(git('branch', '--list', 'review-reports*')).toBe('');
    },
    GIT_TIMEOUT
  );

  it(
    'commit が失敗したら例外を投げ、push しない',
    () => {
      const { repo, remoteGit, push } = setup();
      writeFileSync(join(repo, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nexit 1\n', {
        mode: 0o755,
      });
      expect(() => push('pr-1', 'report: PR #1 @ abc1234')).toThrow(
        / commit -m report: PR #1 @ abc1234 が失敗/
      );
      expect(remoteGit('branch', '--list', 'review-reports')).toBe('');
    },
    GIT_TIMEOUT
  );
});

describe('UI_RE（画面に影響する変更）', () => {
  it.each([
    ['src/app/page.tsx', true],
    ['src/app/(app)/tasks/page.tsx', true],
    ['src/app/apiDocs/page.tsx', true],
    ['src/app/globals.css', true],
    ['src/components/ui/Button.tsx', true],
    ['src/hooks/useTasks.ts', true],
    ['src/stores/taskStore.ts', true],
    ['public/icon.png', true],
    ['src/app/api/discord/interactions/handlers/handleButtonClick.ts', false],
    ['src/app/api/health/route.ts', false],
    ['src/app/(protected)/collabs/[id]/route.ts', false],
    ['src/app/route.ts', false],
    ['src/app/robots.ts', false],
    ['src/app/sitemap.ts', false],
    ['src/app/x/myroute.ts', true],
    ['src/app/route.ts/page.tsx', true],
    ['src/components/route.ts', true],
    ['src/hooks/sitemap.ts', true],
    ['src/stores/robots.ts', true],
    ['src/lib/date.ts', false],
    ['tests/unit/agent/publishReport.test.ts', false],
  ])('%s → %s', (file, expected) => {
    expect(UI_RE.test(file)).toBe(expected);
  });

  it('src/app/api/ だけの変更では画面の変更を求めず、ページが混ざれば求める', () => {
    const api = ['src/app/api/health/route.ts', 'tests/unit/api/health.test.ts'];
    expect(api.some((f) => UI_RE.test(f))).toBe(false);
    expect([...api, 'src/app/page.tsx'].some((f) => UI_RE.test(f))).toBe(true);
  });
});
