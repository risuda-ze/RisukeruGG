import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const VERIFY = resolve('scripts/agent/verify.mjs');

// 検査の代わりに、実行した回数を git 管理外のファイルに残すスクリプトを置く
const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), 'verify-'));
  const git = (...a: string[]) =>
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: dir });
  writeFileSync(join(dir, '.gitignore'), 'runs-*\n');
  writeFileSync(
    join(dir, 'step.mjs'),
    "import { appendFileSync, existsSync } from 'node:fs';\n" +
      "appendFileSync('runs-' + process.argv[2], 'x');\n" +
      "process.exit(process.argv[2] === 'test' && existsSync('broken') ? 1 : 0);\n"
  );
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      scripts: { 'check:static': 'node step.mjs static', test: 'node step.mjs test' },
    })
  );
  git('init', '-q');
  const verify = (reuse = true) =>
    spawnSync(process.execPath, [VERIFY], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, AGENT_VERIFY_REUSE: reuse ? '1' : '' },
    });
  const runs = () => readFileSync(join(dir, 'runs-test'), 'utf8').length;
  return { dir, git, verify, runs };
};

describe('verify.mjs', () => {
  it('合格した内容は、コミットした後の push の検証でも省く。内容が変われば実行する', () => {
    const { dir, git, verify, runs } = setup();
    expect(verify(false).status).toBe(0);
    git('add', '-A');
    git('commit', '-q', '--no-gpg-sign', '-m', 'x');
    const r = verify();
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('検証を省く');
    expect(runs()).toBe(1);

    // push のとき以外は、同じ内容でも実行する
    expect(verify(false).status).toBe(0);
    expect(runs()).toBe(2);

    // 未追跡のファイルの追加も、内容の変化として扱う
    writeFileSync(join(dir, 'new.txt'), 'a');
    expect(verify().status).toBe(0);
    expect(runs()).toBe(3);
    appendFileSync(join(dir, 'step.mjs'), '// 変更\n');
    expect(verify().status).toBe(0);
    expect(runs()).toBe(4);
  }, 60_000);

  it('失敗した内容は記録せず、次も実行して失敗する。索引も変えない', () => {
    const { dir, git, verify, runs } = setup();
    writeFileSync(join(dir, 'broken'), '');
    const r = verify();
    expect(r.status).toBe(1);
    expect(verify().status).toBe(1);
    expect(runs()).toBe(2);
    expect(git('ls-files').stdout.toString()).toBe('');
  }, 60_000);
});
