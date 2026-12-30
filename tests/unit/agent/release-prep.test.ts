import { defined } from '../../helpers/defined';
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  collect,
  compareVersions,
  deployFiles,
  latestTag,
  splitPulls,
  toUtcIso,
} from '../../../scripts/agent/release-prep.mjs';

const SINCE_ISO = '2026-12-15T23:45:53+09:00';
const SINCE = '2026-12-15T14:45:53Z';

const pr = (number: number, mergedAt: string, headRefName = `feature/${number}`) => ({
  number,
  title: `fix: ${number}`,
  labels: [{ name: 'bug' }],
  closingIssuesReferences: [{ number: number + 1000 }],
  mergedAt,
  url: `https://example.com/pull/${number}`,
  headRefName,
});

type Opts = {
  merged?: ReturnType<typeof pr>[];
  open?: { number: number; headRefName: string; url: string }[];
  release?: { number: number; url: string }[];
  developVersion?: string;
  prepVersion?: string;
  diff?: string[];
  ghFails?: boolean;
};

// git・gh の呼び出しを記録し、決まった出力を返す
function fakeRun(o: Opts = {}) {
  const calls: string[][] = [];
  const run = (cmd: string, a: string[]) => {
    calls.push([cmd, ...a]);
    if (cmd === 'gh') {
      if (o.ghFails) throw new Error('gh pr list が失敗: 401');
      if (a.includes('merged')) return JSON.stringify(o.merged ?? []);
      if (a.includes('main')) return JSON.stringify(o.release ?? []);
      return JSON.stringify(o.open ?? []);
    }
    const [sub, x] = a;
    if (sub === 'fetch') return '';
    if (sub === 'tag') return 'v0.1.0\nv0.2.4\nv0.10.0-rc\nlatest\n';
    if (sub === 'log') return `${SINCE_ISO}\n`;
    if (sub === 'rev-parse') return 'abc1234def\n';
    if (sub === 'diff') return (o.diff ?? []).join('\n');
    if (sub === 'show')
      return JSON.stringify({
        version:
          x === 'origin/develop:package.json' ? (o.developVersion ?? '0.2.4') : o.prepVersion,
      });
    throw new Error(`想定外の git ${a.join(' ')}`);
  };
  return { run, calls };
}

describe('release-prep の関数', () => {
  it('X.Y.Z 形式のタグのうち semver で最大のものを選ぶ', () => {
    expect(latestTag(['v0.2.4', 'v0.10.0', 'v0.9.9', 'v1.0.0-rc', 'x1.2.3', ''])).toBe('v0.10.0');
    expect(latestTag(['latest'])).toBeNull();
  });

  it('バージョンを数値で比べる', () => {
    expect(compareVersions('0.2.10', '0.2.9')).toBeGreaterThan(0);
    expect(compareVersions('0.2.4', '0.2.4')).toBe(0);
    expect(compareVersions('0.1.0', '0.2.4')).toBeLessThan(0);
  });

  it('コミット時刻を UTC の ISO 8601 にする', () => {
    expect(toUtcIso(SINCE_ISO)).toBe(SINCE);
  });

  it('基準時刻以前を除き、古い順に並べる', () => {
    const { pulls } = splitPulls(
      [
        pr(3, '2026-12-17T00:00:00Z'),
        pr(1, '2026-12-15T14:45:53Z'),
        pr(2, '2026-12-16T00:00:00Z'),
        pr(4, '2026-12-15T15:00:00Z'),
      ],
      SINCE
    );
    expect(pulls.map((p) => p.number)).toEqual([4, 2, 3]);
    expect(pulls[0]).toEqual({
      number: 4,
      title: 'fix: 4',
      labels: ['bug'],
      closingIssues: [1004],
      mergedAt: '2026-12-15T15:00:00Z',
      url: 'https://example.com/pull/4',
      headRefName: 'feature/4',
    });
  });

  it('デプロイ・移行のファイルだけを残す', () => {
    expect(
      deployFiles([
        'functions/src/a.ts',
        'firestore.rules',
        'firestore.indexes.json',
        'scripts/migration-runbook.md',
        'src/app/page.tsx',
        'src/functions/x.ts',
      ])
    ).toEqual([
      'functions/src/a.ts',
      'firestore.rules',
      'firestore.indexes.json',
      'scripts/migration-runbook.md',
    ]);
  });
});

describe('release-prep の collect', () => {
  // AC-1・AC-2
  it('基準時刻より後の PR を古い順に出し、検索条件と上限を付けて取得する', () => {
    const { run, calls } = fakeRun({
      merged: [
        pr(12, '2026-12-17T00:00:00Z'),
        pr(10, '2026-12-15T15:00:00Z'),
        pr(11, '2026-12-16T00:00:00Z'),
        pr(9, '2026-12-15T14:00:00Z'),
      ],
      diff: ['functions/src/x.ts', 'firestore.rules', 'src/app/page.tsx'],
    });
    const out = collect(run);
    expect(out.pulls.map((p) => p.number)).toEqual([10, 11, 12]);
    for (const p of out.pulls)
      expect(Object.keys(p)).toEqual(
        expect.arrayContaining(['number', 'title', 'labels', 'closingIssues', 'mergedAt'])
      );
    expect(out.deployFiles).toEqual(['functions/src/x.ts', 'firestore.rules']);
    expect(out).toMatchObject({
      previousTag: 'v0.2.4',
      tagVersion: '0.2.4',
      since: SINCE,
      developHead: 'abc1234def',
      currentVersion: '0.2.4',
      prepPulls: [],
      openPrepPull: null,
      openReleasePull: null,
    });
    const list = defined(calls.find((c) => c.includes('merged')));
    expect(list.join(' ')).toContain(`--search merged:>${SINCE}`);
    expect(list.join(' ')).toContain('--limit 1000');
    expect(calls.find((c) => c.includes('diff'))).toEqual([
      'git',
      'diff',
      '--name-only',
      'v0.2.4',
      'origin/develop',
    ]);
  });

  // AC-3
  it('gh が失敗したら例外を投げる', () => {
    expect(() => collect(fakeRun({ ghFails: true }).run)).toThrow('401');
  });

  // AC-19
  it('取得結果が 1000 件ちょうどなら例外を投げる', () => {
    const merged = Array.from({ length: 1000 }, (_, i) => pr(i, '2026-12-16T00:00:00Z'));
    expect(() => collect(fakeRun({ merged }).run)).toThrow('上限');
  });

  // AC-20
  it('リリース準備 PR を pulls から除き prepPulls に分ける', () => {
    const out = collect(
      fakeRun({
        merged: [
          pr(1, '2026-12-16T00:00:00Z'),
          pr(2, '2026-12-16T01:00:00Z', 'feature/release-v0.2.5'),
          pr(3, '2026-12-16T02:00:00Z'),
        ],
        developVersion: '0.2.5',
      }).run
    );
    expect(out.pulls.map((p) => p.number)).toEqual([1, 3]);
    expect(out.prepPulls.map((p) => p.headRefName)).toEqual(['feature/release-v0.2.5']);
    expect(out.currentVersion).toBe('0.2.5');
  });

  it('open のリリース準備 PR の version を現在の値にし、open のリリース PR を出す', () => {
    const out = collect(
      fakeRun({
        open: [
          { number: 5, headRefName: 'feature/x', url: 'u5' },
          { number: 6, headRefName: 'feature/release-v0.2.5', url: 'u6' },
        ],
        release: [{ number: 7, url: 'u7' }],
        prepVersion: '0.2.5',
      }).run
    );
    expect(out.openPrepPull).toEqual({
      number: 6,
      headRefName: 'feature/release-v0.2.5',
      url: 'u6',
      version: '0.2.5',
    });
    expect(out.currentVersion).toBe('0.2.5');
    expect(out.openReleasePull).toEqual({ number: 7, url: 'u7' });
  });

  // AC-21
  it('open のリリース準備 PR が 2 件あれば例外を投げる', () => {
    const open = [
      { number: 6, headRefName: 'feature/release-v0.2.5', url: 'u6' },
      { number: 8, headRefName: 'feature/release-v0.3.0', url: 'u8' },
    ];
    expect(() => collect(fakeRun({ open, prepVersion: '0.2.5' }).run)).toThrow('2 件');
  });

  // AC-21
  it('develop の version がタグより小さければ例外を投げる', () => {
    expect(() => collect(fakeRun({ developVersion: '0.2.3' }).run)).toThrow('より小さい');
  });
});

describe('release-prep.mjs の実行', () => {
  // AC-3: 失敗したら JSON を出さない（git 管理外のディレクトリで git fetch が失敗する）
  it('git・gh が失敗したら非 0 で終了し、標準出力に何も出さない', () => {
    const r = spawnSync(process.execPath, [resolve('scripts/agent/release-prep.mjs')], {
      cwd: mkdtempSync(join(tmpdir(), 'release-prep-')),
      encoding: 'utf8',
    });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('git fetch');
  });
});
