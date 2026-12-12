import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findSensitive, pushDirToBranch } from '../../../scripts/agent/lib.mjs';

describe('findSensitive', () => {
  it.each([
    ['プライベート IP', '- Network: http://192.168.11.14:3000'],
    ['プライベート IP', 'host 10.0.0.5 / 172.20.1.9'],
    ['ユーザーのホームのパス', 'at C:\\Users\\someone\\AppData\\Local\\Temp\\x'],
    ['ユーザーのホームのパス', 'cwd: C:/Users/someone/dev'],
    ['ユーザーのホームのパス', 'log: /home/someone/work と /Users/someone/x'],
    ['ユーザーのホームのパス', 'cwd /c/Users/someone/AppData/Local/Temp'],
    ['ユーザーのホームのパス', '/mnt/c/Users/someone/dev'],
    ['ユーザーのホームのパス', '/C/Users/someone/x と /mnt/C/Users/someone/x'],
    ['ユーザーのホームのパス', '/c/USERS/someone と /mnt/c/USers/someone'],
    ['ユーザーのホームのパス', 'c:\\users\\someone\\x と C:\\USERS\\someone'],
    ['ユーザーのホームのパス', 'file:///home/someone/x と PATH=/usr/bin:/home/someone/bin'],
    ['プライベート IP', 'Network: http://192.168.0.1.'],
    ['メールアドレス', '連絡先は someone@gmail.com'],
    ['鍵・トークン', `key=AIza${'a'.repeat(35)}`],
    ['鍵・トークン', `token ghp_${'a'.repeat(36)}`],
    ['鍵・トークン', `whsec_${'a'.repeat(24)}`],
    ['鍵・トークン', `Bot ${'M'.repeat(24)}.${'a'.repeat(6)}.${'b'.repeat(38)}`],
    ['鍵・トークン', `Bearer eyJ${'a'.repeat(20)}.eyJ${'b'.repeat(20)}.sig`],
    ['Discord Webhook の URL', 'https://discord.com/api/webhooks/123456/abc-DEF_1'],
    ['Discord Webhook の URL', 'https://discord.com/api/v10/webhooks/123456/abc-DEF_1'],
  ])('%s を検出する', (kind, line) => {
    expect(findSensitive(`1 行目\n${line}`)).toEqual([`2 行目: ${kind}`]);
  });

  it('レビュー報告に普通に出る記述は検出しない', () => {
    const body = [
      'taro@example.com でログインし、http://localhost:3000 と 127.0.0.1:8080 を使った',
      'pnpm 10.4.1 / next@16.4.5 / firebase-functions@7.0.0 / Windows 10.0.26300',
      'git@github.com:owner/repo.git、noreply@anthropic.com',
      'https://example.test/home/page、teams/{teamId}/users/{uid}、src/app/home/page.tsx',
      'C:\\dev\\RisukeruGG\\review-artifacts\\pr-1\\after.png',
      'Discord の Webhook の URL は連携の設定から読む',
      'CI のログ /home/runner/work/x、説明の C:\\Users\\<名前> と /home/<名前>',
      'icon@2x.png、owner@risukeru.test、tests/unit/agent/sensitive.test.ts',
      'Discord API の /users/@me、gh api /users/octocat',
    ].join('\n');
    expect(findSensitive(body)).toEqual([]);
  });

  it('assertNoSensitive は行番号と種類だけを出して終了コード 1 で終わる', () => {
    const r = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { assertNoSensitive } from './scripts/agent/lib.mjs';
         assertNoSensitive('ok\\nhost 192.168.0.1', '本文'); console.log('posted');`,
      ],
      { encoding: 'utf8' }
    );
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('2 行目: プライベート IP');
    expect(r.stdout + r.stderr).not.toMatch(/192\.168\.0\.1|posted/);
  });
});

describe('pushDirToBranch の include', () => {
  it('include に当たるファイルだけをブランチへ置く', () => {
    const git = (cwd: string, ...a: string[]) => {
      const r = spawnSync('git', a, { cwd, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(r.stderr);
      return r.stdout;
    };
    const root = mkdtempSync(join(tmpdir(), 'push-dir-'));
    const origin = join(root, 'origin.git');
    const repo = join(root, 'repo');
    const src = join(root, 'src');
    git(root, 'init', '-q', '--bare', origin);
    git(root, 'init', '-q', repo);
    git(repo, 'remote', 'add', 'origin', origin);
    git(
      repo,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'init'
    );
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@example.com');
    git(repo, 'config', 'commit.gpgsign', 'false');
    mkdirSync(join(src, 'sub'), { recursive: true });
    for (const f of ['report.md', 'after.png', 'run.log', 'probe.mjs', 'sub/x.png'])
      writeFileSync(join(src, f), f);

    pushDirToBranch({
      repo,
      branch: 'review-reports',
      srcDir: src,
      destName: 'pr-1',
      message: 'report',
      include: (f: string) => f === 'report.md' || f.endsWith('.png'),
    });

    const out = join(root, 'out');
    git(root, 'clone', '-q', '--branch', 'review-reports', origin, out);
    expect(readdirSync(join(out, 'pr-1')).sort()).toEqual(['after.png', 'report.md']);
  });
});
