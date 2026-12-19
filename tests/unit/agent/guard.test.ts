import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// guard を hook と同じく stdin の JSON で起動する。cwd は git 管理外なので現在のブランチは空になる
const GUARD = resolve('.agents/hooks/guard.mjs');
const cwd = mkdtempSync(join(tmpdir(), 'guard-'));
const guard = (command: string, agent_type?: string) =>
  spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_input: { command }, cwd, agent_type }),
    encoding: 'utf8',
  });

describe('guard.mjs のヒアドキュメント', () => {
  it.each([
    ['<<EOF', 'cat > a.md <<EOF\n手順: gh pr merge 1 --merge\nEOF'],
    ["<<'EOF'", "gh issue create --body-file - <<'EOF'\ngh pr merge 1\ngit push origin main\nEOF"],
    ['<<"EOF"', 'cat <<"EOF" > a.md\ngit commit --no-verify\nEOF'],
    ['<<-EOF', 'cat <<-EOF > a.md\n\tnode scripts/agent/post-review.mjs\n\tEOF'],
    ['$(cat <<EOF)', 'echo "$(cat <<\'EOF\'\ngh pr merge 1\nEOF\n)"'],
    ['2つのヒアドキュメント', 'cat <<A <<B\ngh pr merge 1\nA\ngh pr merge 2\nB'],
  ])('%s の本文はコマンドとして判定しない', (_, command) => {
    const r = guard(command);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it.each([
    ['終端行の後ろ', 'cat <<EOF > a.md\nx\nEOF\ngh pr merge 1 --merge'],
    ['開始行の同じ行', 'cat <<EOF > a.md && gh pr merge 1 --merge\nx\nEOF'],
    ['引用符の中の <<', 'echo "<<EOF"\ngh pr merge 1 --merge'],
    ['コメントの中の <<', 'echo hi # <<EOF\ngh pr merge 1 --merge'],
    ['here-string <<<', 'cat <<<EOF\ngh pr merge 1 --merge'],
    ['ヒアドキュメントなし', 'gh pr merge 1 --merge'],
  ])('%s の gh pr merge は従来どおり拒否する', (_, command) => {
    const r = guard(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('gh pr merge は orchestrator だけ');
  });
});

describe('guard.mjs の標準入力の本文の review マーカー', () => {
  const MARK = '<!-- review: pass -->';
  writeFileSync(join(cwd, 'm.md'), `${MARK}\n`);
  writeFileSync(join(cwd, 'my m.md'), `${MARK}\n`);
  it.each([
    ["<<'EOF'", `gh pr comment 1 --body-file - <<'EOF'\n${MARK}\nEOF`],
    ['<<EOF', `gh pr comment 1 --body-file - <<EOF\n${MARK}\nEOF`],
    ['<<"EOF"', `gh pr comment 1 --body-file - <<"EOF"\n${MARK}\nEOF`],
    ['<<-EOF', `gh pr comment 1 --body-file - <<-EOF\n\t${MARK}\n\tEOF`],
    ['$(cat <<EOF)', `gh pr comment 1 --body "$(cat <<'EOF'\n${MARK}\nEOF\n)"`],
    ['echo のパイプ', `echo '${MARK}' | gh pr comment 1 --body-file -`],
    ['printf のパイプ', `printf '%s' '${MARK}' | gh pr comment 1 -F -`],
    ['< のリダイレクト', 'gh pr comment 1 --body-file - < m.md'],
    ['PowerShell here-string', `@'\n${MARK}\n'@ | gh pr comment 1 --body-file -`],
    ['cat のパイプ', 'cat m.md | gh pr comment 1 --body-file -'],
    ['空白を含む "パス" の <', 'gh pr comment 1 --body-file - < "my m.md"'],
    ["空白を含む 'パス' の <", "gh pr comment 1 --body-file - < 'my m.md'"],
    ['空白を含むパスの <"パス"', 'gh pr comment 1 --body-file - <"my m.md"'],
    ['Get-Content のパイプ', 'Get-Content m.md | gh pr comment 1 --body-file -'],
    ['Get-Content -Raw のパイプ', 'Get-Content -Raw "my m.md" | gh pr comment 1 --body-file -'],
    ['gc のパイプ', 'gc m.md | gh pr comment 1 --body-file -'],
    ['type のパイプ', 'type m.md | gh pr comment 1 --body-file -'],
    ['cat <<EOF のパイプ', `cat <<'EOF' | gh pr comment 1 --body-file -\n${MARK}\nEOF`],
    ['行末の | の次の行', 'cat m.md |\ngh pr comment 1 --body-file -'],
    ['/bin/cat のパイプ', '/bin/cat m.md | gh pr comment 1 --body-file -'],
    ['/usr/bin/cat のパイプ', '/usr/bin/cat m.md | gh pr comment 1 --body-file -'],
    ['\\cat のパイプ', '\\cat m.md | gh pr comment 1 --body-file -'],
    ['(cat ...) のパイプ', '(cat m.md) | gh pr comment 1 --body-file -'],
    ['{ cat; } のパイプ', '{ cat m.md; } | gh pr comment 1 --body-file -'],
    ['(cat; true) のパイプ', '(cat m.md; true) | gh pr comment 1 --body-file -'],
    ['{ echo; } のパイプ', `{ echo '${MARK}'; } | gh pr comment 1 --body-file -`],
    ['(echo; echo) のパイプ', `(echo '${MARK}'; echo) | gh pr comment 1 --body-file -`],
    ['{ cat <<EOF; } のパイプ', `{ cat <<'EOF'; } | gh pr comment 1 --body-file -\n${MARK}\nEOF`],
    ['if ... fi のパイプ', 'if true; then cat m.md; fi | gh pr comment 1 --body-file -'],
    ['{ gh; } < のリダイレクト', '{ gh pr comment 1 --body-file -; } < m.md'],
    [
      'while ... done < のリダイレクト',
      'while read l; do gh pr comment 1 --body-file -; done < m.md',
    ],
    ['{ gh; } <<EOF', `{ gh pr comment 1 --body-file -; } <<'EOF'\n${MARK}\nEOF`],
    ['(gh --body-file -) < のリダイレクト', '(gh pr comment 1 --body-file -) < m.md'],
    ['(gh -F body=@-) < のリダイレクト', '(gh api x -F body=@-) < m.md'],
    // PowerShell では ` で引用符をエスケープしても、行末の @' / @" から here-string が始まる
    ["`' の後の @'", "Write-Host `'; @'\n" + MARK + "\n'@ | gh pr comment 1 --body-file -"],
    ['`" の後の @"', 'Write-Host `"; @"\n' + MARK + '\n"@ | gh pr comment 1 --body-file -'],
    ['"a`"" の後の @\'', 'Write-Host "a`""; @\'\n' + MARK + "\n'@ | gh pr comment 1 --body-file -"],
    ['"a`"" の後の @"', 'Write-Host "a`""; @"\n' + MARK + '\n"@ | gh pr comment 1 --body-file -'],
  ])('gh の %s の本文にマーカーがあれば拒否する', (_, command) => {
    const r = guard(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('review マーカー');
  });

  it.each([
    ['マーカー無しの gh', "gh pr comment 1 --body-file - <<'EOF'\n本文\nEOF"],
    ['gh 以外のコマンド', `cat > a.md <<EOF\n${MARK}\nEOF`],
    ['同じ行の gh 以外のヒアドキュメント', `cat <<EOF > a.md && gh pr view 1\n${MARK}\nEOF`],
    [
      '標準入力につながらない gh 以外のコマンドのマーカー',
      `grep '${MARK}' x.md && gh pr comment 1 --body-file - <<'EOF'\n本文\nEOF`,
    ],
    [
      '標準入力につながらない cat の引数',
      'cat m.md; gh pr comment 1 --body-file - <<EOF\n本文\nEOF',
    ],
  ])('%s は通す', (_, command) => {
    const r = guard(command);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
});

describe('guard.mjs の gh pr merge の引数', () => {
  // check-review.mjs のスタブ。受け取った引数を出力して拒否させる（gh を呼ばない）
  const dir = mkdtempSync(join(tmpdir(), 'guard-merge-'));
  mkdirSync(join(dir, 'scripts/agent'), { recursive: true });
  writeFileSync(
    join(dir, 'scripts/agent/check-review.mjs'),
    "process.stdout.write('ARGS=' + JSON.stringify(process.argv.slice(2))); process.exit(1);\n"
  );
  const merge = (command: string, agent_type: string | null = 'orchestrator') =>
    spawnSync(process.execPath, [GUARD], {
      input: JSON.stringify({ tool_input: { command }, cwd: dir, agent_type }),
      encoding: 'utf8',
    });

  // null は agent_type 無し（通常のセッション）と同じ扱い
  it.each(['risukeru-agents:lane-owner', 'lane-owner', null])(
    '実行者 %s のマージは check-review を呼ばずに拒否する',
    (agent) => {
      const r = merge('gh pr merge 372 --squash --delete-branch', agent);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('gh pr merge は orchestrator だけ');
      expect(r.stderr).not.toContain('ARGS=');
    }
  );

  it('プラグイン形式の orchestrator のマージは check-review に進む', () => {
    const r = merge('gh pr merge 372 --squash --delete-branch', 'risukeru-agents:orchestrator');
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('ARGS=["372"]');
  });

  it.each([
    ['gh pr merge 372 --squash --delete-branch', ['372']],
    ['gh pr merge --squash 372 --delete-branch', ['372']],
    ['gh "pr" merge --squash 372', ['372']],
    ['gh pr merge --squash -t -R 372', ['372']],
    ['gh pr merge --squash -b "本文 372 以外" -t 件名 372', ['372']],
    ['gh pr merge --squash --match-head-commit abc123 -d 372', ['372']],
    ['gh pr merge --squash --subject="Merge 999 now" 372', ['372']],
    ['gh pr merge --squash -t"Merge 999 now" 372', ['372']],
    ["gh pr merge --squash --body='x 999 y' 372", ['372']],
    ['gh pr merge --squash -- 372', ['372']],
    ['gh pr merge --squash --delete-branch', []],
    ['gh pr merge 372 -s -d', ['372']],
    ['gh pr merge -d 372 -s', ['372']],
    ['gh pr merge 372 "--squash"', ['372']],
    ['gh pr merge 372 --squash --delete-branch 2>&1 | tail -5', ['372']],
    // 値の中の文字列は方式・オプションの指定ではない
    ['gh pr merge 372 --squash --subject "--merge -m --rebase --auto --admin"', ['372']],
    ['gh pr merge 372 --squash --body=--merge -t --admin', ['372']],
  ])('%s は check-review に %j を渡す', (command, expected) => {
    const r = merge(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(`ARGS=${JSON.stringify(expected)}`);
  });

  it.each([
    ['知らないオプション', 'gh pr merge --squash --foo 372'],
    ['短いオプションの連結', 'gh pr merge --squash -dm 372'],
    ['gh 以外のパス', '/usr/bin/gh pr merge --squash 372'],
    ['引用符の中の ;', 'gh pr merge --squash -b "a; 999" 372'],
    ['引用符の中の |', 'gh pr merge --squash -b "a | 999" 372'],
    ['引用符の中の &&', 'gh pr merge --squash -b "a && b" 372'],
    ['引用符の中の改行', 'gh pr merge --squash -b "a\nb" 372'],
    ['番号の後ろの値付きの --squash と連結', 'gh pr merge 372 --squash=false -dm'],
    ['値付きの --squash', 'gh pr merge 372 --squash=false'],
    ['値付きの --admin', 'gh pr merge 372 --squash --admin=true'],
    ['番号の後ろの連結', 'gh pr merge 372 --squash -dr'],
    ['2 つ目の位置引数', 'gh pr merge 372 --squash 373'],
    ['& でつないだ 2 つ目のマージ', 'gh pr merge 372 --squash & gh pr merge 373 --squash'],
    ['-- の後ろのオプション', 'gh pr merge --squash -- 372 --admin'],
    ['\\ での行の継続', 'gh pr merge 372 --squash -t "x" \\\n --admin'],
    ['` での行の継続', 'gh pr merge 372 --squash -t "x" `\n --admin'],
    ['merge の前の -R', 'gh pr -R owner/repo merge 372 --squash'],
  ])('%s は判定できないので拒否する', (_, command) => {
    const r = merge(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('判定できない');
    expect(r.stderr).not.toContain('ARGS=');
  });

  it.each([
    'gh pr merge -R owner/repo --squash 372',
    'gh pr merge --repo owner/repo --squash 372',
    'gh pr merge --repo=owner/repo --squash 372',
    'gh pr merge -Rowner/repo --squash 372',
    'gh pr merge -R=owner/repo --squash 372',
    'gh pr merge 372 --squash "-R" owner/repo',
    'gh pr merge 372 --squash --delete-branch --repo "owner/repo"',
    'GH_REPO=owner/repo gh pr merge 372 --squash',
    'export GH_REPO=owner/repo; gh pr merge 372 --squash',
    "$env:GH_REPO = 'owner/repo'; gh pr merge 372 --squash",
    'GH_HOST=example.com gh pr merge 372 --squash',
  ])('リポジトリ指定のある %s は check-review を呼ばずに拒否する', (command) => {
    const r = merge(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('は使えない');
    expect(r.stderr).toContain('gh pr merge <番号> --squash --delete-branch');
    expect(r.stderr).not.toContain('ARGS=');
  });

  describe.each(['orchestrator', 'lane-owner', null])('実行者 %s', (agent) => {
    it.each([
      'gh -R o/r pr merge 372 --squash',
      'gh --repo o/r pr merge 372 --squash',
      'gh --repo=o/r pr merge 372 --squash',
      'gh -Ro/r pr merge 372 --squash',
      'gh "-R" "o/r" pr merge 372 --squash',
      'gh -R gh pr merge 372 --squash',
      'gh --admin pr merge 372 --squash',
      'gh -R o/r --admin --subject="a b" pr merge 372 --squash',
      'gh pr --admin=true merge 372',
      'gh pr --admin merge 372 --squash',
      'gh pr -t "a b" merge 372 --squash',
      'gh pr -t "" merge 372 --squash',
      'gh -R o/r pr -t x --admin merge 372 --squash',
      'gh pr -t "a; b" merge 372 --squash',
      'gh pr -t "a | b" merge 372 --squash',
      'gh "pr" -t "a\nb" merge 372 --squash',
      'gh -t "a && b" pr merge 372 --squash',
      'gh.exe pr merge 372 --squash',
      'GH.EXE -R o/r pr merge 372 --squash',
      '& "C:\\Program Files\\GitHub CLI\\gh.exe" pr merge 372 --squash',
      '(gh -R o/r pr merge 372)',
      'echo "$(gh -R o/r pr merge 372)"',
      'gh pr merge 372 --squash -t "$(gh -R o/r pr merge 373)"',
      'bash -c "gh pr merge 372 --squash"',
      'bash -c "gh -R o/r pr merge 372 --squash"',
      "pwsh -Command 'gh.exe pr --admin merge 372'",
    ])('%s は check-review を呼ばずに拒否する', (command) => {
      const r = merge(command, agent);
      expect(r.status).toBe(2);
      expect(r.stderr).toMatch(/判定できない|orchestrator だけ/);
      expect(r.stderr).not.toContain('ARGS=');
    });
  });

  it('引用符付きのサブコマンドのマージも orchestrator 以外なら拒否する', () => {
    const r = merge('gh "pr" \'merge\' 372 --squash', 'lane-owner');
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('gh pr merge は orchestrator だけ');
  });

  it.each([
    'gh pr view 1 --json mergeStateStatus',
    'gh pr -R o/r view 1 --json mergeStateStatus',
    'gh -R o/r pr view 1 -q merge',
    'gh pr list --search "merge"',
    'gh pr list --search "a | merge"',
    'gh pr comment 1 --body "merge した"',
    'gh pr comment 1 --body "a; pr merge"',
    'gh issue create --title "pr merge の件" --body-file a.md',
    'gh issue create --title "gh -R o/r pr merge の件" --body-file a.md',
    "gh issue create --title '`gh --repo=o/r pr merge` の件' --body-file a.md",
    'gh search prs merge',
    'gh --version',
    'rg gh "pr|merge"',
    'rg gh -e "pr|merge"',
    'git merge origin/develop',
  ])('マージを実行しない %s は通す', (command) => {
    const r = merge(command, null);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it.each([
    'gh pr merge 372 --merge --delete-branch',
    'gh pr merge 372 -m',
    'gh pr merge -m 372',
    'gh pr merge 372 "-m"',
    'gh pr merge 372 --rebase',
    'gh pr merge -r 372',
    'gh pr merge 372 --squash --merge',
    'gh pr merge --rebase 372 -s',
    'gh pr merge 372',
    'gh pr merge 372 --delete-branch',
    // 値の中の --squash は方式の指定ではない
    'gh pr merge 372 --subject "use --squash"',
    'gh pr merge 372 -b --squash',
    'gh pr merge 372 --body=--squash',
    'gh pr merge 372 -t"x --squash" -d',
  ])('%s は squash の指定ではないので拒否する', (command) => {
    const r = merge(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('develop へのマージは --squash だけ');
    expect(r.stderr).not.toContain('ARGS=');
  });

  it.each([
    'gh pr merge 372 --squash --auto',
    'gh pr merge --auto -s 372',
    'gh pr merge 372 --squash "--admin"',
    'gh pr merge --admin --squash 372',
  ])('%s は拒否する', (command) => {
    const r = merge(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('--auto / --admin は禁止');
    expect(r.stderr).not.toContain('ARGS=');
  });
});

describe('guard.mjs と check-review.mjs をつないだ gh pr merge', () => {
  // 本物の check-review.mjs を、gh だけ差し替えて起動する。GH_STUB が無ければ gh は失敗する。git など他のコマンドは起動させない
  const dir = mkdtempSync(join(tmpdir(), 'guard-check-'));
  mkdirSync(join(dir, 'scripts/agent'), { recursive: true });
  for (const f of ['check-review.mjs', 'lib.mjs'])
    copyFileSync(resolve('scripts/agent', f), join(dir, 'scripts/agent', f));
  const stub = join(dir, 'stub.mjs');
  writeFileSync(
    stub,
    `import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
if (process.argv[1]?.endsWith('check-review.mjs')) {
  cp.spawnSync = (cmd, args) => {
    const out = cmd === 'gh' && JSON.parse(process.env.GH_STUB)[args[0]];
    return out
      ? { status: 0, stdout: JSON.stringify(out), stderr: '' }
      : { status: 1, stdout: '', stderr: 'stub: ' + cmd + ' failed' };
  };
  syncBuiltinESMExports();
}
`
  );
  const sha = 'a'.repeat(40);
  const passed = [
    `<!-- review:primary pass sha=${sha} scope=full -->`,
    `<!-- review:audit pass sha=${sha} scope=full -->`,
    `<!-- review:report sha=${sha} -->`,
  ];
  const pull = (over = {}) => ({
    number: 372,
    headRefOid: sha,
    baseRefName: 'develop',
    comments: passed.map((body) => ({ body })),
    closingIssuesReferences: [{ number: 1 }],
    files: [{ path: 'src/a.ts' }],
    changedFiles: 1,
    ...over,
  });
  const issue = { labels: [{ name: 'bug' }] };
  const merge = (gh: object) =>
    spawnSync(process.execPath, ['--import', pathToFileURL(stub).href, GUARD], {
      input: JSON.stringify({
        tool_input: { command: 'gh pr merge 372 --squash --delete-branch' },
        cwd: dir,
        agent_type: 'orchestrator',
      }),
      encoding: 'utf8',
      env: {
        ...process.env,
        GH_STUB: JSON.stringify(gh),
        NODE_OPTIONS: `--import=${pathToFileURL(stub).href}`,
      },
    });

  it('develop 向けで、レビュー合格・レポート投稿済みの Bug 対応の PR は通す', () => {
    const r = merge({ pr: pull(), issue });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it.each([
    ['main 向け', { pr: pull({ baseRefName: 'main' }), issue }, 'base は main'],
    ['develop 以外の base', { pr: pull({ baseRefName: 'develop-x' }), issue }, 'base は develop-x'],
    ['base を取得できない', { pr: pull({ baseRefName: undefined }), issue }, 'base は undefined'],
    ['PR の取得に失敗', {}, 'stub: gh failed'],
    ['Issue の取得に失敗', { pr: pull() }, 'stub: gh failed'],
    ['レビュー・レポートなし', { pr: pull({ comments: [] }), issue }, 'レビューの合格がない'],
    [
      '別の SHA へのレビュー',
      { pr: pull({ headRefOid: 'b'.repeat(40) }), issue },
      'レビューの合格がない',
    ],
    [
      'レポートなし',
      { pr: pull({ comments: passed.slice(0, 2).map((body) => ({ body })) }), issue },
      '最終レポート',
    ],
    ['Bug 以外の実装 PR', { pr: pull(), issue: { labels: [] } }, '人間にマージを依頼'],
  ])('%s なら拒否する', (_, gh, reason) => {
    const r = merge(gh);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(reason);
  });
});

describe('guard.mjs の gh pr create の base', () => {
  it.each([
    ['--base develop', 'gh pr create --base develop --title x --body-file a.md'],
    ['develop → main', 'gh pr create --base main --head develop --title v0.3.0 --body-file a.md'],
    ['短いオプション', 'gh pr create -B main -H develop --title v0.3.0 --body-file a.md'],
    ['pr の前の -R', 'gh -R o/r pr create --base develop --title x --body-file a.md'],
    ['gh.exe', 'gh.exe pr create --base develop --title x --body-file a.md'],
    ['= と引用符', 'gh pr create --head="develop" --base=main --title v0.3.0 --body-file a.md'],
  ])('%s は拒否しない', (_, command) => {
    const r = guard(command);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it.each([
    ['develop 以外の head', 'gh pr create --base main --head feature/x --title x'],
    ['head なし', 'gh pr create --base main --title x'],
    ['develop で始まる別ブランチ', 'gh pr create --base main --head develop-x --title x'],
    ['base なし', 'gh pr create --head develop --title x'],
    ['main 以外の base', 'gh pr create --base release --head develop --title x'],
    ['pr の前の -R', 'gh -R o/r pr create --title x'],
    ['pr の後ろの --repo', 'gh pr --repo=o/r create --title x'],
    ['gh.exe', 'gh.exe pr create --title x'],
    ['引用符付きのサブコマンド', 'gh "pr" "create" --title x'],
    ['別名の new', 'gh pr new --title x'],
  ])('%s は拒否する', (_, command) => {
    const r = guard(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('PR の base は develop');
  });
});

describe('guard.mjs のエージェントごとに必要な操作', () => {
  it.each([
    ['lane-owner', 'gh pr create --base develop --title x --body-file a.md'],
    ['lane-owner', 'gh pr comment 1 --body 本文'],
    ['lane-owner', 'gh pr checks 1 --watch'],
    ['lane-owner', 'gh issue comment 1 --body 本文'],
    ['lane-owner', 'node scripts/agent/file-issue.mjs --kind task --title x --body-file a.md'],
    ['lane-owner', 'git switch -c feature/1-x origin/develop'],
    ['lane-owner', 'git switch --detach'],
    ['orchestrator', 'gh pr update-branch 372'],
  ])('%s の %s は通す', (agent, command) => {
    const r = guard(command, `risukeru-agents:${agent}`);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
});
