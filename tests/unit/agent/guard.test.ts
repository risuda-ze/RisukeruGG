import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// guard を hook と同じく stdin の JSON で起動する。cwd は git 管理外なので現在のブランチは空になる
const GUARD = resolve('.agents/hooks/guard.mjs');
const cwd = mkdtempSync(join(tmpdir(), 'guard-'));
const guard = (command: string) =>
  spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_input: { command }, cwd }),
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
    [
      '"a`"" の後の @\'',
      'Write-Host "a`""; @\'\n' + MARK + "\n'@ | gh pr comment 1 --body-file -",
    ],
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

describe('guard.mjs の gh pr merge の PR 指定', () => {
  // check-review.mjs のスタブ。受け取った引数を出力して拒否させる（gh を呼ばない）
  const dir = mkdtempSync(join(tmpdir(), 'guard-merge-'));
  mkdirSync(join(dir, 'scripts/agent'), { recursive: true });
  writeFileSync(
    join(dir, 'scripts/agent/check-review.mjs'),
    "process.stdout.write('ARGS=' + JSON.stringify(process.argv.slice(2))); process.exit(1);\n"
  );
  const merge = (command: string) =>
    spawnSync(process.execPath, [GUARD], {
      input: JSON.stringify({ tool_input: { command }, cwd: dir, agent_type: 'orchestrator' }),
      encoding: 'utf8',
    });

  it.each([
    ['gh pr merge 372 --merge --delete-branch', ['372']],
    ['gh pr merge --merge 372 --delete-branch', ['372']],
    ['gh pr merge -R owner/repo --merge 372', ['372']],
    ['gh pr merge --repo=owner/repo --merge 372', ['372']],
    ['gh pr merge -Rowner/repo --merge 372', ['372']],
    ['gh pr merge --merge -b "本文 372 以外" -t 件名 372', ['372']],
    ['gh pr merge --merge --match-head-commit abc123 -d 372', ['372']],
    ['gh pr merge --merge --subject="Merge 999 now" 372', ['372']],
    ['gh pr merge --merge -t"Merge 999 now" 372', ['372']],
    ["gh pr merge --merge --body='x 999 y' 372", ['372']],
    ['gh pr merge --merge -- 372', ['372']],
    ['gh pr merge --merge --delete-branch', []],
  ])('%s は check-review に %j を渡す', (command, expected) => {
    const r = merge(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(`ARGS=${JSON.stringify(expected)}`);
  });

  it.each([
    ['知らないオプション', 'gh pr merge --merge --foo 372'],
    ['短いオプションの連結', 'gh pr merge --merge -dm 372'],
    ['gh 以外のパス', '/usr/bin/gh pr merge --merge 372'],
    ['引用符の中の ;', 'gh pr merge --merge -b "a; 999" 372'],
    ['引用符の中の |', 'gh pr merge --merge -b "a | 999" 372'],
    ['引用符の中の &&', 'gh pr merge --merge -b "a && b" 372'],
    ['引用符の中の改行', 'gh pr merge --merge -b "a\nb" 372'],
  ])('%s は判定できないので拒否する', (_, command) => {
    const r = merge(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('判定できない');
    expect(r.stderr).not.toContain('ARGS=');
  });
});

describe('guard.mjs の gh pr create の base', () => {
  it.each([
    ['--base develop', 'gh pr create --base develop --title x --body-file a.md'],
    ['develop → main', 'gh pr create --base main --head develop --title v0.3.0 --body-file a.md'],
    ['短いオプション', 'gh pr create -B main -H develop --title v0.3.0 --body-file a.md'],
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
  ])('%s は拒否する', (_, command) => {
    const r = guard(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('PR の base は develop');
  });
});
