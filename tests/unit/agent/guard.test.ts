import { describe, it, expect, vi } from 'vitest';
import { spawn, spawnSync, type SpawnOptions } from 'node:child_process';
import { copyFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// 複数の担当が同時に検証を走らせると、pnpm の起動だけで既定の 5 秒を超える。読み方の速さは、個別の timeout で確かめる
vi.setConfig({ testTimeout: 60_000 });

// guard を hook と同じく stdin の JSON で起動する。cwd は git 管理外なので現在のブランチは空になる
const GUARD = resolve('.agents/hooks/guard.mjs');
const cwd = mkdtempSync(join(tmpdir(), 'guard-'));
// 起動を待つ間にほかのテストも進める（1 件ずつ待つと、起動だけで 100 秒かかる）
const start = (args: string[], { input, ...opts }: SpawnOptions & { input: string }) =>
  new Promise<{ status: number | null; stdout: string; stderr: string }>((done, fail) => {
    const p = spawn(process.execPath, args, { ...opts, stdio: 'pipe' });
    let stdout = '';
    let stderr = '';
    p.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
    p.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
    p.on('error', fail);
    p.on('close', (status) => done({ status, stdout, stderr }));
    // 時間切れで止めたときの書き込み失敗は、status で判定する
    p.stdin.on('error', () => {});
    p.stdin.end(input);
  });
const guard = (command: string, agent_type?: string) =>
  start([GUARD], {
    input: JSON.stringify({ tool_input: { command }, cwd, agent_type }),
  });

describe.concurrent('guard.mjs のヒアドキュメント', () => {
  it.each([
    ['<<EOF', 'cat > a.md <<EOF\n手順: gh pr merge 1 --merge\nEOF'],
    ["<<'EOF'", "gh issue create --body-file - <<'EOF'\ngh pr merge 1\ngit push origin main\nEOF"],
    ['<<"EOF"', 'cat <<"EOF" > a.md\ngit commit --no-verify\nEOF'],
    ['<<-EOF', 'cat <<-EOF > a.md\n\tnode scripts/agent/post-review.mjs\n\tEOF'],
    ['$(cat <<EOF)', 'echo "$(cat <<\'EOF\'\ngh pr merge 1\nEOF\n)"'],
    ['2つのヒアドキュメント', 'cat <<A <<B\ngh pr merge 1\nA\ngh pr merge 2\nB'],
  ])('%s の本文はコマンドとして判定しない', async (_, command) => {
    const r = await guard(command);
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
  ])('%s の gh pr merge は従来どおり拒否する', async (_, command) => {
    const r = await guard(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('gh pr merge は orchestrator だけ');
  });

  // 閉じない引用符ごとに行末まで読み直す読み方（長さの 2 乗の時間）だと、この長さでは時間切れになる（status は null）。大きさの根拠（実測、node の起動込み）:
  // 長さに比例する読み方では 0.1〜0.5 秒（timeout の 1/20 以下）。2 乗の読み方では、1/4 の大きさで 3 秒、1/2 の大きさで 10 秒以上。gh の行は本文の検査の語分割も同じ長さを読む
  it.each(['echo', 'gh issue comment 1 --body'])(
    '閉じない引用符の多い長い 1 行（%s）を短い時間で通す',
    async (head) => {
      const r = await start([GUARD], {
        input: JSON.stringify({
          tool_input: { command: `${head} {${'\\"a\\":1,'.repeat(20_000)}}` },
          cwd,
        }),
        timeout: 10_000,
      });
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
    },
    15_000
  );
});

describe.concurrent('guard.mjs の実行されうるヒアドキュメント本文', () => {
  const MERGE = 'gh pr merge 1 --admin';
  const denied = 'gh pr merge は orchestrator だけ';
  const wrap = (head: string, body = MERGE, tail = '') => `${head}\n${body}\nEOF${tail}`;

  it.each([
    // 引用符なしの本文のコマンド置換（#678）
    ['<<EOF の $( )', wrap('cat <<EOF', `$(${MERGE})`)],
    ['<<-EOF の $( )', wrap('cat <<-EOF > a.md', `\t$(${MERGE})`)],
    ['<<EOF のバッククォート', wrap('cat <<EOF', `\`${MERGE}\``)],
    ['<<EOF の ${ ; }', wrap('cat <<EOF', `\${ ${MERGE}; }`)],
    ['--body-file - の $( )', wrap('gh issue comment 1 --body-file - <<EOF', `$(${MERGE})`)],
    ['行継続で分けた $( )', wrap('cat <<EOF', `$\\\n(${MERGE})`)],
    // 本文を実行する受け手（#698）
    ['bash -c "$(cat)"', wrap("bash -c \"$(cat <<'EOF'", MERGE, '\n)"')],
    ['eval "$(cat)"', wrap("eval \"$(cat <<'EOF'", MERGE, '\n)"')],
    ['bash <<', wrap("bash <<'EOF'")],
    ['cat | bash', wrap("cat <<'EOF' | bash")],
    ['行末の | の次の bash', wrap("cat <<'EOF' |", MERGE, '\nbash')],
    ['行継続の | bash', wrap("cat <<'EOF' \\\n| bash")],
    ['echo の中の bash', wrap("echo \"$(bash <<'EOF'", MERGE, '\n)"')],
    ['コマンドの位置の "$(cat)"', wrap("\"$(cat <<'EOF'", MERGE, '\n)"')],
    ['"$(cat)" のパイプの先の bash', wrap("echo \"$(cat <<'EOF'", MERGE, '\n)" | bash')],
    ['{ cat; } | bash', wrap("{ cat <<'EOF'; } | bash")],
    ['tee のプロセス置換', wrap("cat <<'EOF' | tee >(bash)")],
    ['書いて && bash', wrap("cat <<'EOF' > a.sh && bash a.sh")],
    ['書いて次の行で source', wrap("cat <<'EOF' > a.sh", MERGE, '\nsource a.sh')],
    ['書いて | bash', wrap("cat <<'EOF' | tee a.sh | sh")],
    ['2 つ目が bash', `cat <<A > a.md; bash <<B\nx\nA\n${MERGE}\nB`],
    ['本文の中の bash <<', `bash <<'A'\nbash <<'B'\n${MERGE}\nB\nA`],
    ['本文の中の行継続', wrap("bash <<'EOF'", 'gh pr \\\nmerge 1 --admin')],
    ['gh alias', wrap("gh alias set x - <<'EOF'")],
    ['git fetch --upload-pack', wrap("cat <<'EOF' > a.sh; git fetch --upload-pack='sh a.sh' o")],
    // PowerShell がコマンド名として読み、次の行を実行する形（#699）
    ['x=<<EOF', wrap('x=<<EOF')],
    ['x=$(echo <<EOF )', wrap('x=$(echo <<EOF )')],
    ['cat<<EOF', wrap('cat<<EOF')],
    ['コメントの引用符で隠れる bash', wrap("cat <<'EOF' > a.sh # '", MERGE, "\nbash a.sh # '")],
    ["$'...' で隠れる bash", wrap("cat <<'EOF' > a.sh; echo $'\\''; bash a.sh; echo ''\\'")],
    ['表のコマンドの名前の関数定義', wrap("echo () ( bash ); echo <<'EOF'")],
    ['本文がオプションになる git fetch', wrap("git fetch \"$(cat <<'EOF'", MERGE, '\n)" o')],
    ['echo a<<EOF', wrap('echo a<<EOF')],
    // PowerShell が <<EOF を演算子と読まず、次の行を実行する形
    ['--% の後ろの <<', wrap('echo --% <<EOF')],
    ['<# #> の中の <<', wrap('echo x <# <<EOF #>')],
    ['@{}# の後ろの <<', wrap('echo @{}# <<EOF')],
    ['{}# の後ろの <<', wrap('echo {}# <<EOF')],
    ['{a}# の後ろの <<', wrap('echo {a}# <<EOF')],
    ['2>&1# の後ろの <<', wrap('echo 2>&1# <<EOF')],
    // コメントでない # の後ろの bash
    ['\\ # の後ろの bash', wrap("cat <<'EOF' > a.sh; echo \\ #; bash a.sh")],
    ['\\;# の後ろの bash', wrap("cat <<'EOF' > a.sh; echo \\;#; bash a.sh")],
    ['NBSP# の後ろの bash', wrap("cat <<'EOF' > a.sh; echo a\u00a0#; bash a.sh")],
    // 別のプログラムを起動するオプションを持つコマンド（安全な受け手の表に無い）
    [
      "git -C 'a b' fetch",
      wrap("cat <<'EOF' > a.sh; git -C 'a b' fetch --upload-pack='sh a.sh' o"),
    ],
    [
      'git -C "a b" fetch',
      wrap("cat <<'EOF' > a.sh; git -C \"a b\" fetch --upload-pack='sh a.sh' o"),
    ],
    ['printf \\-v', wrap("cat <<'EOF' > a.sh; printf \\-v 'x[$(bash a.sh)]' y")],
    ['sort \\--compress-program', wrap("cat <<'EOF' | sort \\--compress-program=bash -S 1")],
    ['rg --pre', wrap("cat <<'EOF' > a.sh; rg --pre bash x a.sh")],
    ['rg --pre=', wrap("cat <<'EOF' > a.sh; rg --pre=bash x a.sh")],
    ['rg --hostname-bin', wrap("cat <<'EOF' > a.sh; rg --hostname-bin ./a.sh x")],
  ])('%s の本文の gh pr merge を拒否する', async (_, command) => {
    const r = await guard(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(denied);
  });

  it.each(['cat <<EOF', "bash <<'EOF'", 'x=<<EOF'])(
    '%s の本文の PR 作成と push を拒否する',
    async (head) => {
      const create = 'gh pr create --base main --title x';
      const push = 'git push origin main';
      const inner = (c: string) => (head === 'cat <<EOF' ? `$(${c})` : c);
      const [a, b] = await Promise.all([
        guard(wrap(head, inner(create))),
        guard(wrap(head, inner(push))),
      ]);
      expect(a.status).toBe(2);
      expect(a.stderr).toContain('PR の base は develop');
      // cwd に package.json が無いので、検査に掛かった push は pnpm verify の失敗になる
      expect(b.status).toBe(2);
      expect(b.stderr).toContain('pnpm verify が失敗');
    }
  );

  it.each([
    ['cat のファイル書き出し', wrap("mkdir -p d && cat <<'EOF' > d/a.md")],
    ['--body-file -', wrap("gh issue comment 1 --body-file - <<'EOF'")],
    ['git commit -F -', wrap("git add -A && git commit -F - <<'EOF'")],
    [
      'git commit -m と push 前の状態確認',
      wrap("git commit -m \"$(cat <<'EOF'", MERGE, '\n)" 2>&1 && git status'),
    ],
    [
      'gh pr create の "$(cat)"',
      wrap("gh pr create --base develop -t x -b \"$(cat <<'EOF'", MERGE, '\n)"'),
    ],
    [
      '書いたファイルを起票に渡す',
      wrap(
        "cat <<'EOF' > a.md",
        MERGE,
        '\nnode scripts/agent/file-issue.mjs --body-file a.md\nrm a.md'
      ),
    ],
    ['置換の無い <<EOF', wrap('cat <<EOF > a.md')],
    ['無害な本文の bash', wrap("bash <<'EOF'", 'echo ok')],
    ['無害な置換のある <<EOF', wrap('cat <<EOF > a.md', '日付: $(date)')],
    ['分からない受け手の無害な本文', wrap("python - <<'EOF'", 'print(1)')],
  ])('%s は通す', async (_, command) => {
    const r = await guard(command);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  // 引用符なしの本文は、中の引用符や << が字面のままで、置換が実行される
  const substituted = [
    ["echo '…' の中", (c: string) => wrap('cat <<EOF', `echo '${c}'`)],
    ["内側の <<'X'", (c: string) => wrap('cat <<EOF', `cat <<'X'\n${c}\nX`)],
    ['字下げした終端語の後ろ', (c: string) => wrap('cat <<EOF', ` EOF\ncat <<'EOF'\n${c}`)],
  ] as const;
  it.each(substituted)('<<EOF の本文の %s の置換を拒否する', async (_, form) => {
    const [merge, tick, create, push] = await Promise.all(
      [
        `$(${MERGE})`,
        `\`${MERGE}\``,
        '$(gh pr create --base main --title x)',
        '$(git push origin main)',
      ].map((c) => guard(form(c)))
    );
    for (const r of [merge, tick]) {
      expect(r.status).toBe(2);
      expect(r.stderr).toContain(denied);
    }
    expect(create.status).toBe(2);
    expect(create.stderr).toContain('PR の base は develop');
    expect(push.status).toBe(2);
    expect(push.stderr).toContain('pnpm verify が失敗');
  });

  // 引用符付きの本文の中で <<EOF に触れただけの文書は、置換の検査の対象にしない
  const DOC = `説明: \`cat <<EOF\` の形を検査する\n${MERGE} は人が実行する\ngh pr create --base main は拒否する`;
  it.each([
    ['cat > a.md', wrap("cat > a.md <<'EOF'", DOC)],
    ['gh pr comment', wrap("gh pr comment 1 --body-file - <<'EOF'", DOC)],
    ['git commit -F -', wrap("git commit -F - <<'EOF'", DOC)],
    ['--body-file -', wrap("gh pr create --base develop -t x --body-file - <<'EOF'", DOC)],
    ['"$(cat)"', wrap("gh pr create --base develop -t x --body \"$(cat <<'EOF'", DOC, '\n)"')],
  ])('<<EOF に触れた文書を %s に渡す形は通す', async (_, command) => {
    const r = await guard(command);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
});

describe.concurrent('guard.mjs の実行される本文に入れ子の置換と、無害な本文の並び', () => {
  const MERGE = 'gh pr merge 1 --admin';

  // 引用符付きの本文を bash が実行し、その中の引用符なしの本文の置換が実行される
  const heads = [
    ["bash <<'X'", "bash <<'X'", 'X'],
    ['cat | bash', "cat <<'X' | bash", 'X'],
    ['bash -c "$(cat)"', "bash -c \"$(cat <<'X'", 'X\n)"'],
  ];
  const inners = [
    ["内側の <<'Y'", `cat <<EOF\ncat <<'Y'\n$(${MERGE})\nY\nEOF`],
    ['字下げした終端語', `cat <<EOF\n EOF\ncat <<'EOF'\n$(${MERGE})\nEOF`],
  ];
  it.each(
    heads.flatMap(([head, open, close]) =>
      inners.map(([inner, body]) => [head, inner, `${open}\n${body}\n${close}`])
    )
  )('%s の本文の中の%sの置換を拒否する', async (_, __, command) => {
    const r = await guard(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('gh pr merge は orchestrator だけ');
  });

  // 終端語が引用符付きの <<- は、タブで字下げした終端行で閉じる。閉じ損ねると、後ろの引用符なしの本文を見落とす
  it("<<-'A' の後ろの <<EOF の置換を拒否する", async () => {
    const r = await guard(`cat <<-'A'\n\tx\n\tA\ncat <<EOF\necho '$(${MERGE})'\nEOF`);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('gh pr merge は orchestrator だけ');
  });

  const doc = `memo: \`x\` は人が実行\n${MERGE}`;
  const write = `cat > a.md <<'X'\n${doc}\nX`;
  const post = `gh pr comment 1 --body-file - <<'X'\n${doc}\nX`;
  const plain = 'cat > v.txt <<EOF\nv=1\nEOF';
  const dated = 'cat > v.txt <<EOF\nd=$(date)\nEOF';
  it.each([
    ['置換の無い <<EOF の前の文書', `${write}\n${plain}`],
    ['置換の無い <<EOF の後の投稿', `${plain}\n${post}`],
    [
      '置換の無い <<EOF の "$(cat)"',
      `git commit -m "$(cat <<EOF\n${MERGE} は人が実行する\nEOF\n)"`,
    ],
    ['コメントの <<EOF と文書', `# <<EOF の形\n${write}`],
    ['置換のある <<EOF と文書', `${dated}\n${write}`],
    ['置換のある <<EOF と投稿', `${dated}\n${post}`],
  ])('%s は通す', async (_, command) => {
    const r = await guard(command);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  // 引用符の中身を隠すかは元のコマンドだけで決める。本文の行や本文の置換で、本文の外の検索語まで判定しない
  const memo = "cat > a.md <<'EOF'\nmemo\nEOF";
  const number = 'cat > v.txt <<EOF\nn=$((1+1))\nEOF';
  it.each([
    ['rg の後の本文', `rg "gh pr merge" .agents\n${plain}`],
    ['rg の後の引用符付きの本文', `rg "gh pr merge" .agents\n${memo}`],
    ['本文の後の grep', `${memo}\ngrep -rn 'gh pr merge' a.md .agents`],
    ['rg の PR 作成の検索語', `rg "gh pr create" .agents\n${memo}`],
    ['echo と置換のある本文', `echo '${MERGE}'\n${dated}`],
    ['rg と置換のある本文', `rg "gh pr merge" .agents\n${dated}`],
    [
      'バッククォートの本文と echo',
      "cat <<EOF > v.md\nnow `date`\nEOF\necho 'gh pr merge は人が実行する'",
    ],
    ['grep と算術式の本文', `grep -rn 'gh pr merge' .agents\n${number}`],
    ['echo の PR 作成の文と置換のある本文', `echo 'gh pr create は人が実行する'\n${dated}`],
  ])('%s は、本文が無害なら通す', async (_, command) => {
    const r = await guard(command);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  // 検索・表示のコマンドは表に無いので、同じコマンドに書いた本文をコマンドとして判定する
  it.each([
    ['書いた後の grep', (body: string) => `cat > a.md <<'EOF'\n${body}\nEOF\ngrep x a.md`],
    ['tee で書く', (body: string) => `tee a.md <<'EOF'\n${body}\nEOF`],
  ])('%s は、本文が禁止のコマンドなら拒否し、無害なら通す', async (_, form) => {
    const [bad, ok] = await Promise.all([guard(form(MERGE)), guard(form('手順を書く'))]);
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('gh pr merge は orchestrator だけ');
    expect(ok.stderr).toBe('');
    expect(ok.status).toBe(0);
  });
});

describe.concurrent('guard.mjs の標準入力の本文の review マーカー', () => {
  const MARK = '<!-- review: pass -->';
  writeFileSync(join(cwd, 'm.md'), `${MARK}\n`);
  writeFileSync(join(cwd, 'my m.md'), `${MARK}\n`);
  writeFileSync(join(cwd, 'ok.md'), '本文\n');
  it.each([
    ["<<'EOF'", `gh pr comment 1 --body-file - <<'EOF'\n${MARK}\nEOF`],
    ['<<EOF', `gh pr comment 1 --body-file - <<EOF\n${MARK}\nEOF`],
    ['<<"EOF"', `gh pr comment 1 --body-file - <<"EOF"\n${MARK}\nEOF`],
    ['<<-EOF', `gh pr comment 1 --body-file - <<-EOF\n\t${MARK}\n\tEOF`],
    ['$(cat <<EOF)', `gh pr comment 1 --body "$(cat <<'EOF'\n${MARK}\nEOF\n)"`],
    [
      'PR 作成の $(cat <<EOF)',
      `gh pr create --base develop --title x --body "$(cat <<'EOF'\n本文\n${MARK}\nEOF\n)"`,
    ],
    ['PR 作成の複数行の --body', `gh pr create --base develop --body "本文\n${MARK}\n続き"`],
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
    // 大文字のコマンド名（Windows では GH・GH.EXE でも gh が起動する）
    ['GH.EXE の --body', `GH.EXE pr comment 1 --body "${MARK}"`],
    ['GH の --body', `GH pr review 1 --body "${MARK}"`],
    ['GH の --body-file', 'GH pr comment 1 --body-file m.md'],
    // --body の値の置換で読むファイル
    ['--body "$(cat ...)"', 'gh pr comment 1 --body "$(cat m.md)"'],
    ['--body $(cat ...)', 'gh pr comment 1 --body $(cat m.md)'],
    ['--body "`cat ...`"', 'gh pr comment 1 --body "`cat m.md`"'],
    ['--body "$(< ...)"', 'gh pr comment 1 --body "$(< m.md)"'],
    ['--body (Get-Content ...)', 'gh pr comment 1 --body (Get-Content m.md -Raw)'],
    ['--body (gc ...)', 'gh pr comment 1 --body (gc m.md)'],
    ['--body (type ...)', 'gh pr comment 1 --body (type m.md)'],
    ['--body (gc ... | Out-String)', 'gh pr comment 1 --body (gc m.md | Out-String)'],
    // 標準入力につながるセグメントの置換の中の cat
    ['echo "$(cat ...)" のパイプ', 'echo "$(cat m.md)" | gh pr comment 1 --body-file -'],
    ['<<< "$(cat ...)"', 'gh pr comment 1 --body-file - <<< "$(cat m.md)"'],
    ['echo "`cat ...`" のパイプ', 'echo "`cat m.md`" | gh pr comment 1 --body-file -'],
    // 行継続
    ['行継続の次の行の --body-file -', `gh pr comment 1 \\\n--body-file - <<'EOF'\n${MARK}\nEOF`],
    ['行継続の次の行の --body-file', 'gh pr comment 1 \\\n--body-file m.md'],
    ['行継続でつながるマーカー', 'gh pr comment 1 --body "<!-- \\\nreview: pass -->"'],
    // ヒアドキュメントの本文の中の行末の \ は連結しない（連結すると終端行が無くなり、後ろの gh が本文に入って検査から外れる）
    [
      '本文の行末が \\ のヒアドキュメントの後ろ',
      "cat > a.md <<'EOF'\n本文 \\\nEOF\ngh pr comment 1 --body-file m.md",
    ],
    // 同じコマンドの中で書いたファイル（hook の時点では n.md が無い）
    [
      'cat > n.md <<EOF の次の行',
      `cat > n.md <<'EOF'\n${MARK}\nEOF\ngh pr comment 1 --body-file n.md`,
    ],
    ['echo > n.md の次', `echo '${MARK}' > n.md; gh pr comment 1 --body-file n.md`],
    [
      '書いたファイルの cat のパイプ',
      `cat > n.md <<'EOF'\n${MARK}\nEOF\ncat n.md | gh pr comment 1 -F -`,
    ],
    [
      '既にあるファイルへの上書き',
      `cat > ok.md <<'EOF'\n${MARK}\nEOF\ngh pr comment 1 --body-file ok.md`,
    ],
    // 重複したオプション・他のオプションの値の中の --body-file
    ['2 回目の --body-file', 'gh pr comment 1 --body-file ok.md --body-file m.md'],
    ['1 回目の --body-file', 'gh pr comment 1 --body-file m.md --body-file ok.md'],
    ['2 回目の -F', 'gh pr comment 1 -F ok.md -F m.md'],
    ['値の中の --body-file の後ろ', 'gh pr comment 1 --body "--body-file ok.md" --body-file m.md'],
    ['値の中の -F の後ろ', 'gh issue create --title "-F ok.md" -F m.md'],
    ['値を続けた -Fm.md', 'gh pr comment 1 -Fm.md'],
    ['-F- と echo のパイプ', `echo '${MARK}' | gh pr comment 1 -F-`],
    ['-F- と cat のパイプ', 'cat m.md | gh pr comment 1 -F-'],
    ['-F- と < のリダイレクト', 'gh pr comment 1 -F- < m.md'],
    ['(gh ... -F m.md)', '(gh pr comment 1 -F m.md)'],
    ['gh api の -F body=@m.md', 'gh api x -F body=@m.md'],
    ['gh api の --input m.md', 'gh api x --input m.md'],
  ])('gh の %s の本文にマーカーがあれば拒否する', async (_, command) => {
    const r = await guard(command);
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
    ['マーカーの無いファイルの $(cat ...)', 'gh pr comment 1 --body "$(cat ok.md)"'],
    [
      'マーカーの無いファイルの (Get-Content ...)',
      'gh pr comment 1 --body (Get-Content ok.md -Raw)',
    ],
    ['マーカーの無いファイルの重複した -F', 'gh pr comment 1 -F ok.md -F ok.md'],
    ['マーカーの無い -F-', 'echo 本文 | gh pr comment 1 -F-'],
    ['マーカーの無い行継続', "gh pr comment 1 \\\n--body-file - <<'EOF'\n本文\nEOF"],
    ['フォルダを指す --body-file', 'gh pr comment 1 --body-file .'],
  ])('%s は通す', async (_, command) => {
    const r = await guard(command);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
});

describe.concurrent('guard.mjs の gh pr merge の引数', () => {
  // check-review.mjs のスタブ。受け取った引数を出力して拒否させる（gh を呼ばない）
  const dir = mkdtempSync(join(tmpdir(), 'guard-merge-'));
  mkdirSync(join(dir, 'scripts/agent'), { recursive: true });
  writeFileSync(
    join(dir, 'scripts/agent/check-review.mjs'),
    "process.stdout.write('ARGS=' + JSON.stringify(process.argv.slice(2))); process.exit(1);\n"
  );
  const merge = (command: string, agent_type: string | null = 'orchestrator') =>
    start([GUARD], {
      input: JSON.stringify({ tool_input: { command }, cwd: dir, agent_type }),
    });

  // null は agent_type 無し（通常のセッション）と同じ扱い
  it.each(['risukeru-agents:lane-owner', 'lane-owner', null])(
    '実行者 %s のマージは check-review を呼ばずに拒否する',
    async (agent) => {
      const r = await merge('gh pr merge 372 --squash --delete-branch', agent);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('gh pr merge は orchestrator だけ');
      expect(r.stderr).not.toContain('ARGS=');
    }
  );

  it.each([
    ['gh pr \\\nmerge 372 --merge', 'gh pr merge 372 --merge'],
    ['gh \\\npr merge 372 --squash --delete-branch', 'gh pr merge 372 --squash --delete-branch'],
    ['gh pr mer\\\nge 372 --squash', 'gh pr merge 372 --squash'],
    ['gh pr \\\nmerge 372 \\\n--squash --auto', 'gh pr merge 372 --squash --auto'],
  ])('行継続で分けた %s は、1 行に書いた %s と同じ判定になる', async (command, oneLine) => {
    for (const agent of ['lane-owner', 'orchestrator']) {
      const r = await merge(command, agent);
      const one = await merge(oneLine, agent);
      expect(r.status).toBe(2);
      expect(r.stderr).toBe(one.stderr);
    }
    expect((await merge(command, 'lane-owner')).stderr).toContain(
      'gh pr merge は orchestrator だけ'
    );
  });

  it('行継続で分けた orchestrator のマージは check-review に進む', async () => {
    const r = await merge('gh pr \\\nmerge 372 --squash --delete-branch');
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('ARGS=["372"]');
  });

  it.each([
    ['本文の中の行継続', "cat > a.md <<'EOF'\ngh pr \\\nmerge 1 --merge\nEOF"],
    ['開始行の行継続', 'cat <<EOF \\\n > a.md\ngh pr merge 1 --merge\nEOF'],
  ])('ヒアドキュメントの %s はマージとして判定しない', async (_, command) => {
    const r = await merge(command, 'lane-owner');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it.each([
    ['偶数個の \\ の次の行', 'echo a\\\\\ngh pr merge 1 --merge'],
    ['行継続の次の行（PowerShell は 2 行目を実行する）', 'echo x \\\ngh pr merge 1 --merge'],
    ['本文の行末の \\ の後ろ', 'cat <<EOF > a.md\nx \\\nEOF\ngh pr merge 1 --merge'],
  ])('%s の gh pr merge は従来どおり拒否する', async (_, command) => {
    const r = await merge(command, 'lane-owner');
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('gh pr merge は orchestrator だけ');
  });

  it('プラグイン形式の orchestrator のマージは check-review に進む', async () => {
    const r = await merge(
      'gh pr merge 372 --squash --delete-branch',
      'risukeru-agents:orchestrator'
    );
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('ARGS=["372"]');
  });

  it.each([
    ['gh pr merge 372 --squash --delete-branch', ['372']],
    ['gh pr merge --squash 372 --delete-branch', ['372']],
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
    // リダイレクト・ヒアドキュメントの演算子とその先は PR 指定ではない
    ["gh pr merge --squash --delete-branch -F - <<'EOF'\n本文\nEOF", []],
    ['gh pr merge --squash --delete-branch -F - <<EOF\n本文\nEOF', []],
    ['gh pr merge --squash --delete-branch -F - < body.md', []],
    ['gh pr merge --squash --delete-branch -F - <body.md', []],
    ["gh pr merge 372 --squash -F - <<-'EOF'\n\t本文\n\tEOF", ['372']],
    ['gh pr merge 372 --squash > out.txt 2>&1', ['372']],
    // 演算子が引用符の外にあれば、先を引用符で囲んでもリダイレクト
    ['gh pr merge 372 --squash >"out file.txt"', ['372']],
    ['gh pr merge 372 --squash > "out file.txt" 2>"e r.txt"', ['372']],
    ['gh pr merge --squash --delete-branch < body.md > out.txt', []],
    ['gh pr merge 372 --squash 2>/dev/null >> out.txt', ['372']],
    ['gh pr merge 372 --squash >&- 2>&1', ['372']],
    // 1〜6 の 1 桁の数字は、bash でも PowerShell でもリダイレクトの番号
    ['gh pr merge 372 --squash 2>err.txt 6>>info.txt', ['372']],
    // 引用符で始まらない先は、途中に引用符があっても 1 語
    ['gh pr merge 372 --squash >x"y z"', ['372']],
    // > の先は -。後ろの 1 は gh の引数（実行される PR を検査する）
    ['gh pr merge --squash >- 1', ['1']],
    // 値の位置のリダイレクトは値ではない（-t の値は 件名）
    ['gh pr merge --squash -t > out.txt 件名 372', ['372']],
    // 引用符の中の cd は移動ではない
    ['echo "cd ../other" && gh pr merge 372 --squash', ['372']],
  ])('%s は check-review に %j を渡す', async (command, expected) => {
    const r = await merge(command);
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
    ['merge の前の 21 個の -R', `gh pr${' -R o/r'.repeat(21)} merge 372 --squash`],
    ['pr の前の -R', 'gh -R o/r pr merge 372 --merge --admin'],
    ['pr の前の --repo=', 'gh --repo=o/r pr merge 372 --merge --admin'],
    ['merge の前の = 付きのオプション', 'gh pr --admin=true merge 372'],
    ['merge の前の値なしのオプション', 'gh pr --admin merge 372'],
    ['merge の前の値付きのオプション', 'gh pr -t x merge 372'],
    ['merge の前の空白を含む値', 'gh pr -t "x y" merge 372'],
    ["\\' の後ろの、merge の前の空白を含む値", 'echo \\\' & gh pr -t "x y" merge 372'],
    ['pr と merge の前の複数のオプション', 'gh -R o/r --foo pr -t x --admin merge 372'],
    // 後ろに正規の形があっても、その引数で合格させない
    [
      '& の前の、間にオプションがあるマージ',
      'gh pr --admin merge 1 & gh pr merge 372 --squash --delete-branch',
    ],
    [
      '& の前の、21 個の -R があるマージ',
      `gh pr${' -R o/r'.repeat(21)} merge 1 & gh pr merge 372 --squash`,
    ],
    // 引用符の中が実行される形
    ['bash -c "..." の中', 'bash -c "gh pr merge 372 --squash"'],
    ["bash -c '...' の中", "bash -c 'gh pr merge 372 --squash'"],
    ['ksh -c の中', 'ksh -c "gh -R o/r pr merge 372"'],
    ['Start-Process の引数', 'Start-Process gh -ArgumentList "pr merge 372 --admin"'],
    ['表示するコマンドの "$(...)" の中', 'echo "$(gh pr merge 372 --squash)"'],
    ['表示するコマンドの $(...) の中', 'echo $(gh pr merge 372 --squash)'],
    ['表示するコマンドの & の後ろ', 'echo x & gh p"r" merge 372 --squash'],
    ['表示した文字列を渡すパイプの先のシェル', 'echo "gh pr merge 372 --squash" | bash'],
    ['表示した文字列を渡す 2 つ先のシェル', 'echo "gh pr merge 372 --squash" | head -1 | sh'],
    ['表示した文字列を読む <( )', 'bash <(echo "gh pr merge 372 --squash")'],
    ['パイプの先の >( )', 'echo "gh pr merge 1 --admin" | tee >(bash)'],
    ['パイプの先の <( )', 'echo "gh pr merge 1 --admin" | cat <(bash)'],
    ['パイプの先の > >( )', 'echo "gh pr merge 1 --admin" | head -1 > >(sh)'],
    ['2 つ先の >( )', 'echo "gh pr merge 1 --admin" | cat | tee >(bash)'],
    ['パイプの先のスクリプトブロック', 'echo "gh pr merge 1 --admin" | sort { iex $_ }'],
    [
      'パイプの先のハッシュテーブルの中のスクリプトブロック',
      'Write-Output "gh pr merge 1 --admin" | Select-Object @{n=\'x\';e={iex $_}}',
    ],
    ['パイプの先の & の後ろのシェル', 'echo "gh pr merge 1 --admin" | tee x.txt & bash x.txt'],
    // less は LESSOPEN の指定で標準入力をコマンドに渡す
    ['パイプの先の less', 'echo "gh pr merge 1 --admin" | LESSOPEN="|-bash %s" less'],
    [
      'export の後ろの、パイプの先の less',
      'export LESSOPEN="|-bash %s"; echo "gh pr merge 1 --admin" | less',
    ],
    ['表示した文字列を実行する ( )', 'iex (echo "gh pr merge 372 --squash")'],
    ['引用符で囲んだ gh', '"gh" pr merge 372 --squash'],
    ['gh.exe', 'gh.exe pr merge 372 --squash'],
    // gh・pr・merge の間のリダイレクト、サブコマンドの中のエスケープ
    ['gh と pr の間のリダイレクト', 'gh 2>&1 pr merge 372 --admin'],
    ['pr と merge の間のリダイレクト', 'gh pr 2>/dev/null merge 372 --admin'],
    ['pr と merge の間の、先が別の語のリダイレクト', 'gh pr 2> /dev/null merge 372 --admin'],
    ['サブコマンドの中の \\', 'gh p\\r merge 372 --admin'],
    ['サブコマンドの前の \\', 'gh \\pr merge 372 --admin'],
    ['サブコマンドの中の `', 'gh pr mer`ge 372 --admin'],
    // 1 つのセグメントにマージの形が 2 つ以上
    [
      '& の前の、括弧の中のマージ',
      '(gh pr merge 1 --admin) & gh pr merge 372 --squash --delete-branch',
    ],
    [
      '& の前の、パス付きのマージ',
      '/usr/bin/gh pr merge 1 --admin & gh pr merge 372 --squash --delete-branch',
    ],
    [
      '& の前の、bash -c の中のマージ',
      "bash -c 'gh pr merge 1 --admin' & gh pr merge 372 --squash --delete-branch",
    ],
    [
      '& の前の、& なしのマージ',
      'gh pr merge 1 --admin & gh pr merge 372 --squash --delete-branch',
    ],
    ['値の中のマージの形', 'gh pr merge 372 --squash -b "gh pr merge 1 --admin"'],
    // PowerShell だけが 2 語以上に分ける形
    ['閉じる引用符の直後のオプション', 'gh pr merge 372 --squash -t "x"--admin'],
    ['閉じる引用符の直後の PR 指定', "gh pr merge --squash -t 'x'1"],
    ['- 1 つで始まる語の中の .', 'gh pr merge --squash -t=a.1'],
  ])('%s は判定できないので拒否する', async (_, command) => {
    const r = await merge(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('判定できない');
    expect(r.stderr).not.toContain('ARGS=');
    expect((await merge(command, 'lane-owner')).status).toBe(2);
  });

  it.each([
    'gh pr merge -R owner/repo --squash 372',
    'gh pr merge --repo=owner/repo --squash 372',
    'gh pr merge -Rowner/repo --squash 372',
    'gh pr merge 372 --squash -R=owner/repo',
    'gh pr merge 372 --squash --repo owner/repo',
    'GH_REPO=o/r gh pr merge 372 --squash',
    'export GH_REPO=o/r && gh pr merge 372 --squash',
    "$env:GH_REPO = 'o/r'; gh pr merge 372 --squash",
    'GH_HOST=example.com gh pr merge 372 --squash',
  ])('%s は別のリポジトリの指定なので拒否する', async (command) => {
    const r = await merge(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('現在のリポジトリの PR を検査する');
    expect(r.stderr).toContain('gh pr merge <番号> --squash --delete-branch');
    expect(r.stderr).not.toContain('ARGS=');
  });

  it.each([
    'cd ../other && gh pr merge 372 --squash',
    'cd ../other; gh pr merge 372 --squash --delete-branch',
    'Set-Location ../other; gh pr merge 372 --squash',
    'pushd ../other && gh pr merge 372 --squash',
    'gh pr merge 372 --squash && cd ..',
  ])('%s は同じコマンドでフォルダを移動するので拒否する', async (command) => {
    const r = await merge(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('フォルダを移動');
    expect(r.stderr).not.toContain('ARGS=');
  });

  it.each([
    'gh pr merge https://github.com/other/repo/pull/372 --squash --delete-branch',
    'gh pr merge feature/x --squash --delete-branch',
    'gh pr merge "#372" --squash',
  ])('%s は PR 指定が番号ではないので拒否する', async (command) => {
    const r = await merge(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('PR は番号で指定する');
    expect(r.stderr).not.toContain('ARGS=');
  });

  it.each([
    'rg -n "gh pr merge" docs',
    'rg -n "foo|gh pr merge|bar" docs',
    'echo "a; gh pr merge 1"',
    "grep -rn 'gh pr merge 1 && x' docs | head -5",
    'LC_ALL=C grep -c "gh pr merge" a.md',
    'Select-String -Pattern "gh pr merge" -Path a.md',
    'rg -n "gh pr create" docs',
    'rg -n "gh pr merge" docs 2>&1 | head -5',
    "grep -rho 'gh pr merge [0-9]*' docs | sort | uniq -c",
    // 単一引用符の中の \ はどちらのシェルでもただの文字
    "rg -n 'gh pr merge\\b' docs",
    // どのセグメントも実行しないコマンドかフォルダの移動で、$? 以外の変数の展開が無い
    'rg -n "gh pr merge" docs | sort | uniq -c | head -20',
    'cd docs && rg -n "gh pr merge" .',
    'rg -n "gh pr merge" docs ; echo $?',
    'rg -n "gh pr merge" docs ; echo "exit=$?"',
    'rg -n "gh pr merge$" docs',
    'rg -n "(gh pr merge|gh pr create)$" docs | head',
    "rg -n 'gh pr merge $1' docs",
    'pushd docs ; rg -n "gh pr merge" . ; popd',
    'rg -n "gh pr merge" docs > out.txt',
    // -v・--c で始まるオプションを見るのは printf・sort だけ
    'rg -v "gh pr merge" docs',
    'rg -n "gh pr merge" docs | sort -V | head -20',
    'rg -c "gh pr merge" docs | sort -t: -k2 -n | tail -5',
  ])('%s は引用符の中の文字列を検索・表示するだけなので通す', async (command) => {
    const r = await merge(command, 'lane-owner');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  // bash と PowerShell で引用符の範囲の読み方が食い違いうる形。片方のシェルでは引用符の外になり、マージが実行される
  it.each([
    ['PowerShell の \\ で終わる文字列', 'rg "x" "C:\\dir\\" ; gh pr merge 1 --admin; echo "done"'],
    ['PowerShell の `"', 'echo `" ; gh pr merge 1 --admin ; echo "x"'],
    ['bash の \\"', 'echo \\" ; echo " ; gh pr merge 1 --admin ; echo "'],
    ["bash の $'...'", "echo $'\\'' ; gh pr merge 1 --admin ; echo \\'"],
    ["bash の $'...'（引用符の塊の直後）", "echo ''$'\\'' ; gh pr merge 1 --admin ; echo \\'"],
    ['$( ) の中の引用符', 'echo "$(echo ") echo " ; gh pr merge 1 --admin ; echo ")")"'],
    ['PowerShell のコメント', "echo <# ' #> ; gh pr merge 1 --admin ; echo <# ' #>"],
    ['Unicode の引用符', "echo \u2018 ' ; gh pr merge 1 --admin ; echo ' \u2019"],
    ['複数行にまたがる引用符', 'printf "a\necho " ; gh pr merge 1 --admin ; echo "\n"'],
    ['here-string の終端行', "echo @'\nx\n'@ ' ; echo ' ; gh pr merge 1 --admin ; echo @'\ny\n'@"],
  ])('%s の後ろのマージは、表示するコマンドの引用符の中に見えても拒否する', async (_, command) => {
    for (const agent of ['lane-owner', 'orchestrator']) {
      const r = await merge(command, agent);
      expect(r.status).toBe(2);
      expect(r.stderr).not.toContain('ARGS=');
    }
  });

  // 検索・表示のコマンドの引用符の中の文字列が、同じコマンドの中で実行される形
  it.each([
    // sort は --compress-program で標準入力を別のプログラムに渡す（GNU の長いオプションは先頭部分で指定できる）
    [
      'sort --compress-program',
      "printf 'gh pr merge 1 --admin #%s\\n' 1 2 3 4 | sort -S 1b --compress-program=bash",
    ],
    ['sort --comp', "printf 'gh pr merge 1 --admin #%s\\n' 1 2 3 4 | sort -S 1b --comp=bash"],
    [
      '途中の sort --compress-program と次の語の値',
      "printf 'gh pr merge 1 --admin #%s\\n' 1 2 3 4 | cat | sort -S 1b --compress-program bash | head",
    ],
    [
      '引用符で囲んだ --compress-program',
      'printf \'gh pr merge 1 --admin #%s\\n\' 1 2 3 4 | sort -S 1b "--compress-program=bash"',
    ],
    [
      '変数から渡す --compress-program',
      "echo --compress-program=bash ; printf 'gh pr merge 1 --admin #%s\\n' 1 2 3 4 | sort -S 1b $_",
    ],
    // bash の printf -v
    ['printf -v と eval', 'printf -v x "gh pr merge 1 --admin" ; eval "$x"'],
    ['printf -vx', 'printf -vx "gh pr merge 1 --admin" ; eval "$x"'],
    ['printf -v と $x', 'printf -v x "gh pr merge 1 --admin" ; $x'],
    ['printf -v と && eval', 'printf -v x "gh pr merge 1 --admin" && eval $x'],
    // PowerShell の、変数に保存するオプション
    ['tee -Variable', 'echo "gh pr merge 1 --admin" | tee -Variable x ; iex $x'],
    ['tee -Variable:x', 'echo "gh pr merge 1 --admin" | tee -Variable:x ; iex $x'],
    ['-OutVariable', 'echo "gh pr merge 1 --admin" -OutVariable x ; iex $x[0]'],
    ['-ov:x', 'echo "gh pr merge 1 --admin" -ov:x ; iex $x[0]'],
    ['Write-Output -ov', 'Write-Output "gh pr merge 1 --admin" -ov x ; iex $x[0]'],
    [
      'Out-String -OutVariable',
      'echo "gh pr merge 1 --admin" | Out-String -OutVariable x ; iex $x[0]',
    ],
    [
      'Select-Object -ov',
      'echo "gh pr merge 1 --admin" | Select-Object -First 1 -ov x ; iex $x[0]',
    ],
    [
      'Write-Host -InformationVariable',
      'Write-Host "gh pr merge 1 --admin" -InformationVariable x ; iex $x[0]',
    ],
    // PowerShell の、変数ドライブへのリダイレクト
    ['> variable:x', 'echo "gh pr merge 1 --admin" > variable:x ; iex $x'],
    ['> "variable:x"', 'echo "gh pr merge 1 --admin" > "variable:x" ; iex $x'],
    // 引用符で囲んだオプション
    ['printf "-v"', 'printf "-v" x "gh pr merge 1 --admin" ; eval "$x"'],
    ["printf '-v'", 'printf \'-v\' x "gh pr merge 1 --admin" ; eval "$x"'],
    ['printf -"v"', 'printf -"v" x "gh pr merge 1 --admin" ; eval "$x"'],
    ['printf "-vx"', 'printf "-vx" "gh pr merge 1 --admin" ; eval "$x"'],
    // bash の $_（直前のコマンドの最後の引数）
    ['eval "$_"', 'echo "gh pr merge 1 --admin" ; eval "$_"'],
    ['; $_', 'echo "gh pr merge 1 --admin" ; $_'],
    ['&& $_', 'echo "gh pr merge 1 --admin" && $_'],
    ['rg の後ろの eval "$_"', 'rg -n "gh pr merge 1 --admin" docs ; eval "$_"'],
    ['eval "${_}"', 'echo "gh pr merge 1 --admin" ; eval "${_}"'],
    ['x=$_ ; $x', 'echo "gh pr merge 1 --admin" ; x=$_ ; $x'],
    // 二重引用符の中の代入の展開
    ['"${x:=...}" と $x', 'echo "${x:=gh pr merge 1 --admin}" ; $x'],
    ['"${x:=...}" と eval', 'echo "${x:=gh pr merge 1 --admin}" ; eval "$x"'],
    // 実行する側が前のセグメントにある
    ['trap', 'trap \'eval "$_"\' EXIT ; echo "gh pr merge 1 --admin"'],
    // コマンド自身の文字列を読む
    [
      'BASH_EXECUTION_STRING',
      'echo "gh pr merge 1 --admin" ; eval "${BASH_EXECUTION_STRING:6:21}"',
    ],
    // 保存するオプションを別のセグメントで付ける
    [
      '$PSDefaultParameterValues',
      '$PSDefaultParameterValues["Write-Output:OutVariable"]="x" ; echo "gh pr merge 1 --admin" ; iex $x[0]',
    ],
    // 表のコマンドだけで実行される（配列の添字・${x@P}・$[ ]・${x:位置} の中の $( )）
    ['printf -v の添字', "printf -v 'x[$(gh pr merge 1 --admin)]' a"],
    ['printf "-v" の添字', 'printf "-v" \'x[$(gh pr merge 1 --admin)]\' a'],
    ['${_@P}', 'echo \'$(gh pr merge 1 --admin)\' ; echo "${_@P}"'],
    ['$[_]', "echo 'a[$(gh pr merge 1 --admin)]' ; echo $[_]"],
    ['${HOME:$_}', 'echo \'a[$(gh pr merge 1 --admin)]\' ; echo "${HOME:$_}"'],
    ['printf $_', "echo -v ; printf $_ 'a[$(gh pr merge 1 --admin)]' b"],
  ])(
    '%s で実行されるマージは、検索・表示のコマンドの引用符の中に見えても拒否する',
    async (_, command) => {
      const r = await merge(command, 'lane-owner');
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('gh pr merge は orchestrator だけ');
      const o = await merge(command);
      expect(o.status).toBe(2);
      expect(o.stderr).not.toContain('ARGS=');
    }
  );

  // bash と PowerShell のどちらかでだけリダイレクトになる形。外すと、検査する PR・オプションと実行される PR・オプションが食い違う
  it.each([
    // PowerShell は、引用符の塊で始まる先を塊の終わりで切り、続きを別の引数と読む
    "gh pr merge 372 --squash >'x'--admin",
    "gh pr merge 372 --squash >'x'--auto",
    "gh pr merge 372 >'x'--merge --squash",
    'gh pr merge 372 --squash >"x"--admin',
    "gh pr merge 372 --squash > 'x'--admin",
    // & はバックグラウンド実行の区切り。後ろの 5 は別のコマンドで、マージされるのは現在のブランチの PR
    'gh pr merge --squash >x& 5',
    'gh pr merge --squash &<x 5',
    'gh pr merge --squash &>x 5',
    // PowerShell がリダイレクトの番号と読むのは 1〜6 の 1 桁だけ。他は語全体が gh の引数（ブランチ名の PR 指定）
    'gh pr merge 372>out --squash',
    'gh pr merge 7>out --squash',
    'gh pr merge 0>out --squash',
    'gh pr merge 10>out --squash',
    'gh pr merge --squash 12>&1',
  ])('%s は片方のシェルでだけリダイレクトになるので拒否する', async (command) => {
    const r = await merge(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('判定できない');
    expect(r.stderr).not.toContain('ARGS=');
  });

  it.each([
    // > の先は -。後ろの語は gh の引数
    'gh pr merge 372 --squash >- --admin',
    'gh pr merge 372 --squash 2>- --auto',
    'gh pr merge 372 >- --merge --squash',
    // 引用符で囲んだ演算子だけの語は gh の引数（ブランチ名の PR 指定）
    'gh pr merge --squash "<" --admin',
    'gh pr merge "<" --admin --squash',
    "gh pr merge --squash '>' --admin",
    'gh pr merge --squash "2>" --auto',
    'gh pr merge --squash ">>" --admin',
    'gh pr merge ">" --merge --squash',
    'gh pr merge "<" 5 --squash',
    'gh pr merge 372 --squash "<" --admin',
    // 引用符で囲んだ < > を含む語も gh の引数
    'gh pr merge "<x" --squash',
    'gh pr merge ">x" --squash --delete-branch',
    "gh pr merge '2>x' --squash",
    'gh pr merge "&>x" --squash',
    'gh pr merge "<<EOF" --squash',
    'gh pr merge "a>b" --squash',
    // 引用符で囲んだ数字は fd ではなく gh の引数
    'gh pr merge --squash "2">x',
    // 語の途中から始まるリダイレクト、先の無いリダイレクト
    'gh pr merge 372 --squash a>b',
    'gh pr merge 372 --squash >',
  ])('%s はリダイレクトではない語を検査から外さずに拒否する', async (command) => {
    const r = await merge(command);
    expect(r.status).toBe(2);
    expect(r.stderr).not.toContain('ARGS=');
  });

  it.each([
    'gh pr view 1 --json mergeStateStatus',
    'gh pr -R o/r view 1 -q merge',
    'gh pr list --search merge',
    'gh -R o/r pr list --search "pr merge"',
    'GH_REPO=o/r gh pr view 1',
  ])('%s はマージではないので通す', async (command) => {
    const r = await merge(command, 'lane-owner');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  // 後戻りが指数的に増える正規表現だと、この長さでは時間切れになる（status は null）
  it('-R= を 60 個並べたマージでないコマンドを短い時間で通す', async () => {
    const r = await start([GUARD], {
      input: JSON.stringify({ tool_input: { command: `gh pr${' -R='.repeat(60)} view 1` }, cwd }),
      timeout: 20_000,
    });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  }, 30_000);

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
  ])('%s は squash の指定ではないので拒否する', async (command) => {
    const r = await merge(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('develop へのマージは --squash だけ');
    expect(r.stderr).not.toContain('ARGS=');
  });

  it.each([
    'gh pr merge 372 --squash --auto',
    'gh pr merge --auto -s 372',
    'gh pr merge 372 --squash "--admin"',
    'gh pr merge --admin --squash 372',
  ])('%s は拒否する', async (command) => {
    const r = await merge(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('--auto / --admin は禁止');
    expect(r.stderr).not.toContain('ARGS=');
  });
});

describe.concurrent('guard.mjs と check-review.mjs をつないだ gh pr merge', () => {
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
    const stub = JSON.parse(process.env.GH_STUB);
    const out = cmd === 'gh' && (stub[args.slice(0, 3).join(' ')] ?? stub[args[0]]);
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
    closingIssuesReferences: [{ number: 1, url: 'https://github.com/o/r/issues/1' }],
    files: [{ path: 'src/a.ts' }],
    changedFiles: 1,
    ...over,
  });
  const issue = { labels: [{ name: 'bug' }] };
  const merge = (gh: object) =>
    start(['--import', pathToFileURL(stub).href, GUARD], {
      input: JSON.stringify({
        tool_input: { command: 'gh pr merge 372 --squash --delete-branch' },
        cwd: dir,
        agent_type: 'orchestrator',
      }),
      env: {
        ...process.env,
        GH_STUB: JSON.stringify(gh),
        NODE_OPTIONS: `--import=${pathToFileURL(stub).href}`,
      },
    });

  it('develop 向けで、レビュー合格・レポート投稿済みの Bug 対応の PR は通す', async () => {
    const r = await merge({ pr: pull(), issue });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('別のリポジトリの Issue を閉じる PR は、現在のリポジトリの同じ番号の Issue のラベルで通さない', async () => {
    const url = 'https://github.com/other/repo/issues/1';
    const r = await merge({
      pr: pull({ closingIssuesReferences: [{ number: 1, url }] }),
      'issue view 1': issue,
      [`issue view ${url}`]: { labels: [] },
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('人間にマージを依頼');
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
  ])('%s なら拒否する', async (_, gh, reason) => {
    const r = await merge(gh);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(reason);
  });
});

describe.concurrent('guard.mjs の gh pr create の base', () => {
  it.each([
    ['--base develop', 'gh pr create --base develop --title x --body-file a.md'],
    ['develop → main', 'gh pr create --base main --head develop --title v0.3.0 --body-file a.md'],
    ['短いオプション', 'gh pr create -B main -H develop --title v0.3.0 --body-file a.md'],
    ['= と引用符', 'gh pr create --head="develop" --base=main --title v0.3.0 --body-file a.md'],
  ])('%s は拒否しない', async (_, command) => {
    const r = await guard(command);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it.each([
    ['develop 以外の head', 'gh pr create --base main --head feature/x --title x'],
    ['head なし', 'gh pr create --base main --title x'],
    ['develop で始まる別ブランチ', 'gh pr create --base main --head develop-x --title x'],
    ['base なし', 'gh pr create --head develop --title x'],
    ['main 以外の base', 'gh pr create --base release --head develop --title x'],
  ])('%s は拒否する', async (_, command) => {
    const r = await guard(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('PR の base は develop');
  });

  it.each([
    'gh pr create -B develop -t x',
    'gh pr create --base=develop --title x',
    'gh pr create -B=develop --title x',
    'gh pr create --title x --body-file a.md --base develop',
    'gh pr create --base develop --title "a b" --body-file a.md',
    'gh pr create --base develop --title \'fix(agent): 直す (#617, #580)\' --body-file "C:/a b/body.md"',
    'gh pr create --base develop --head feature/617-x --title 修正 --label bug --draft',
    'gh pr create --base develop --title x --body-file a.md 2>&1',
    'gh pr create --base develop --title x --body-file a.md | tail -1',
    "gh pr create --base develop --title x --body-file - <<'EOF'\n本文 --base main\nEOF",
    'git fetch origin && gh pr create --base develop --title x',
    'GH_PAGER=cat gh pr create --base develop --title x',
    'gh pr create --base develop -t"x y" --body-file=a.md',
    'gh pr create --base develop --title=x"a b"',
    'gh pr create --base main --head=develop -t v0.3.0',
    'gh pr create -H develop -B main -t v0.3.0 --body-file a.md',
    // 値の中の文字列は base / head として読まない
    'gh pr create --base develop --title "--base main"',
    'gh pr create --base main --head develop --title "--head feature/x"',
    // 単一引用符の中の $ は展開されない
    "gh pr create --base develop --title 'a $@ b' --draft",
    "gh pr create --base develop --title '${a[@]}' --body-file a.md",
    // 本文を $(cat <<'EOF' 〜 EOF) で渡す形。本文はデータで、bash は 1 語の値にする（PowerShell は構文エラーで実行しない）
    'gh pr create --base develop --title "x" --body "$(cat <<\'EOF\'\n## 概要\n- gh pr create --base main の説明\n$(echo x) `y` "q" \'r\'\nEOF\n)"',
    'gh pr create --base develop --title x --body "$(cat <<\'EOF\'\n本文\nEOF\n)" --draft',
    'gh pr create --base main --head develop --title v0.3.0 --body "$(cat <<\'BODY\'\n本文\n EOF\nBODY\n)"',
    'git commit -m "$(cat <<\'EOF\'\nfix: x\nEOF\n)" && gh pr create --base develop --title x --body-file a.md',
    // 複数行の引用符の値は、bash も PowerShell も 1 語として読む
    'gh pr create --base develop --title x --body "1 行目\n2 行目 --head x\n3 行目" --draft',
    "gh pr create --base develop --title x --body '1 行目\n--base main\n3 行目'",
    // 二重引用符の中の、文字としての $・$1・$name は 1 語のまま
    'gh pr create --base develop --title "cost $" --draft',
    'gh pr create --base develop --title "a $ b $. c" --draft',
    'gh pr create --base develop --title "$1" --draft',
    'gh pr create --base develop --title "$t" --draft',
    'gh pr create --title="$t" --base develop',
    'gh pr create --base develop --body="$(cat <<\'EOF\'\n本文\nEOF\n)"',
    't=\'x --base main\'; gh pr create --base develop --title "$t" --body-file a.md | tail -1',
    'cd docs && gh pr create --base develop --title "v$VERSION" --draft',
    // パスの区切りの \ は語の数を変えない（bash は \ を外すだけ）
    'gh pr create --base develop --title x --body-file C:\\a\\b.md',
    'gh pr create --base develop --title x --body-file "C:\\a b\\c.md"',
    'gh pr create --base develop --title x --body-file=.\\a.md',
    // 文字・数字にはさまれた , # と、引用符の中の ; | &&
    'gh pr create --base develop --title x --label a,b',
    'gh pr create --base develop --title x#1',
    'gh pr create --base develop --title "a;b"',
    'gh pr create --base develop --title "a | b && c || d" --draft',
    // 出力を変数に受ける形（中を先頭から gh pr create と書いた 1 行のコマンドとして検査する）
    'x=$(gh pr create --base develop --title x)',
    "url=$(gh pr create --base develop --title 'fix(agent): x' --body-file a.md | tail -1)",
    'git fetch origin && x=$(gh pr create --base main --head develop --title v0.3.0); echo done',
    'x=$(gh pr create --base develop --title x 2>&1)',
    'x=$(gh pr create --base develop --title x >out.txt)',
    // 引用符の中に PR 作成の形を書いただけの git add / git commit
    'git commit -m "gh pr create --base develop"',
    'git add -A && git commit -m "docs: gh pr create --base develop --base main は拒否される"',
    'git commit -m "docs: 手順\n\ngh pr create --base develop --title x の形で作る"',
    // 同じコマンドに、引数も標準入力も実行しないコマンド（git status・git log・ls）を並べた形
    'git add -A && git commit -m "fix: gh pr create --base develop の検査" && git status',
    'git commit -m "fix: gh pr create --base develop の検査"; ls',
    'git add a.md && git commit -m "fix: gh pr create --base develop の検査" && git log -1',
    'cd docs && git commit -m "docs: gh pr create --base develop --base main は拒否される" && git log --oneline -3 | head -3 ; ls -la',
    'git status && git commit -m "fix: gh pr create --base develop の検査"\ngit log -1 --format=%s',
    'echo "gh pr create --base develop の形で作る"; git status',
  ])('%s は拒否しない', async (command) => {
    const r = await guard(command);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it.each([
    // 他のオプションの値の中の base / head
    'gh pr create --base main --title "--base develop"',
    'gh pr create --base main --title "-B develop"',
    'gh pr create --base main --title "--base=develop"',
    "gh pr create --base main --title '--base develop'",
    'gh pr create --base main --body "x --base develop y"',
    'gh pr create --base main --head feature/x --title "--head develop"',
    'gh pr create --base main --head feature/x --title "-H develop"',
    'gh pr create --base main --head feature/x --body "--head=develop"',
    'gh pr create --title "--base main --head develop"',
    // 値が次の語（オプションの形の語も値になる）
    'gh pr create --title --base develop',
    'gh pr create --base main --title --head develop',
    'gh pr create --base main --title=--base develop',
    'gh pr create -t--base=develop --base main',
    // 重複したオプション
    'gh pr create --base main --head develop --head feature/x',
    'gh pr create --base main --head feature/x --head develop',
    'gh pr create --base develop --base main',
    'gh pr create --base main --base develop',
    'gh pr create --base develop -B main',
    'gh pr create --base develop --base=main',
    'gh pr create --base develop -Bmain',
    'gh pr create --base develop -B=main',
    'gh pr create --base main -H develop --head=feature/x',
    'gh pr create --base main -H develop -Hfeature/x',
    'gh pr create --base develop --title x --base "main"',
    // develop で始まる別の値・値なし
    'gh pr create --base develop-x --title x',
    'gh pr create --base develop/x --title x',
    'gh pr create --base=develop.x --title x',
    'gh pr create --title x --base',
    // 位置引数・知らないオプション
    'gh pr create --base develop x',
    'gh pr create --base develop -- --base main',
    'gh pr create --base develop --foo',
    'gh pr create --base develop --draft=false',
    'gh pr create --base develop -dB main',
    // bash と PowerShell で語の範囲が食い違う形・次の行へ続く形
    'gh pr create --base main --head develop --title "a\\" --head x --title \\"b"',
    'gh pr create --base develop --title x \\\n--base main',
    'gh pr create --base develop --title x `\n--base main',
    'gh pr create --base develop --body "a\nb" --base main',
    'gh pr create --base develop --title (\n"x") --base main',
    'gh pr create --base develop --body "$(cat a.md)"',
    "gh pr create --base develop --title $'a\\'' --base main",
    'gh pr create --base develop --title \u201ca --base main\u201d',
    'gh pr create --base develop --title $t',
    'gh pr create --base develop --title @t',
    'gh pr create --title #1 --base develop',
    // , は文字・数字にはさまれたものだけ通す。語頭の # 以降はコメントで、後ろの --base は実行されない
    'gh pr create --base develop --label a, --base main',
    'gh pr create --base develop --label a,--base,main',
    'gh pr create --base develop --label ,a',
    'gh pr create --draft # --base develop',
    'gh pr create --base develop --assignee @me',
    'gh pr create --base develop --title *',
    'gh pr create --base develop --title {a,--base,main}',
    'gh pr create --title a\u3000--base\u3000develop',
    'gh pr create --base develop --title x & gh pr create --base main --title y',
    'gh pr create --base develop --title x >a&b',
    // PowerShell だけが 2 語以上に分ける形
    'gh pr create --base develop --title "a"-B=main',
    "gh pr create --base develop --title 'a'--base=main",
    'gh pr create --base develop --title "a"\'b\'',
    'gh pr create --base develop --title "a ""b"" c"',
    'gh pr create --base develop -Fa.md',
    'gh pr create --base develop -t=a.b',
    // bash だけが 2 語以上に分ける形（二重引用符の中の配列の展開）
    'a=(x --base main); gh pr create --base develop --title "${a[@]}"',
    'set -- x --base main; gh pr create --base develop --title "$@" --draft',
    'set -- x --base main; gh pr create --base develop --title "v${@}" --draft',
    'set -- x --base main; gh pr create --base develop --title "${@:1}" --draft',
    'set -- x --base main; gh pr create --base develop --title="$@" --draft',
    'a=(x --base main); gh pr create --base develop --body-file "${a[@]}"',
    'a=(x --head feature/x); gh pr create --base main --head develop --title "${a[@]}"',
    'set -- x --base main; gh pr create --base develop --title "$@"',
    'gh pr create --base develop --title "$*" --draft',
    'gh pr create --base develop --title "${t}" --draft',
    'gh pr create --base develop --title "a$" --title "$#" --draft',
    // "$name" は、名前参照（declare -n）を作れるコマンドと並べると bash が語を増やしうる
    'declare -n t=\'a[@]\'; a=(x --base main); gh pr create --base develop --title "$t"',
    'x=declare; $x -n t=\'a[@]\'; a=(x --base main); gh pr create --base develop --title "$t"',
    'git fetch origin && gh pr create --base develop --title "$t"',
    // 展開が空だと、短いオプションだけの語になって次の語（--base=...）を値に取る形
    'gh pr create -t"$t" --base=develop',
    'gh pr create --base main --head develop -t"$1" --head=feature/x',
    'gh pr create --base develop -b"$(cat <<\'EOF\'\n本文\nEOF\n)" --base=main',
    'gh pr create -b"$(cat <<\'EOF\'\nEOF\n)" --title --base=develop',
    // base / head の値そのものに展開・置換がある形
    'gh pr create --base "$b" --title x',
    'b=develop; gh pr create --base "$b" --title x',
    'gh pr create --base main --head "$h" --title x',
    'gh pr create --base "$(cat <<\'EOF\'\ndevelop\nEOF\n)" --title x',
    // bash は $( ) の中で、EOF) や後ろに空白のある EOF の行でも本文を終える。その後ろは引数になる
    'gh pr create --base develop --body "$(cat <<\'EOF\'\nx\nEOF)" --base main --title "\nEOF\n)"',
    'gh pr create --base develop --body "$(cat <<\'EOF\'\nx\nEOF \n)" --base main --title "\nEOF\n)"',
    'gh pr create --base develop --body "$(cat <<\'EOF\'\nx\n\tEOF\n)" --base main --title "\nEOF\n)"',
    // $(cat <<'EOF' 〜 EOF) の後ろの引数・通す形から外れるヒアドキュメント
    'gh pr create --base develop --body "$(cat <<\'EOF\'\n本文\nEOF\n)" --base main',
    'gh pr create --base develop --body "$(cat <<\'EOF\'\n本文\nEOF\n)"--base=main',
    'gh pr create --base main --head develop --body "$(cat <<\'EOF\'\n本文\nEOF\n)" --head feature/x',
    'gh pr create --base develop --body "$(cat <<EOF\n本文 $(echo x)\nEOF\n)"',
    'gh pr create --base develop --body "$(cat <<\'EOF\'\n本文\nEOF\ngh pr create --base develop --base main\nEOF\n)"',
    'gh pr create --base develop --body "$(cat <<\'EOF\'\n本文\nEOF\n) --base main"',
    'gh pr create --base develop --body "$(cat a.md <<\'EOF\'\n本文\nEOF\n)"',
    'gh pr create --base main --title x --body "$(cat <<\'EOF\'\n--base develop\nEOF\n)"',
    // 複数行の引用符の後ろの引数・エスケープを含む複数行の値
    'gh pr create --base develop --body "a\nb" --head x --head y',
    'gh pr create --base develop --body "a\n\\" --base main \\"\nb"',
    'gh pr create --base develop --body "a\n$(echo x)\nb"',
    "gh pr create --base develop --title x # don't\ngh pr create --base develop --base main # it's",
    'echo --% "\ngh pr create --base develop --base main\necho "',
    // パスの区切りでない \（bash が語をつなぐ・引用符をエスケープする）と、\ を含む base / オプション名
    'gh pr create --base develop --title a\\ --base main',
    'gh pr create --base develop --body-file C:\\a\\ --base main',
    'gh pr create --base develop --body-file "C:\\a\\" --base main --title "x"',
    'gh pr create --base dev\\elop --title x',
    'gh pr create --base develop --ba\\se main',
    // 出力を変数に受ける形の中も同じ検査をする。先頭以外・引用符の中の $( ) は通さない
    'x=$(gh pr create --base develop --base main)',
    'x=$(gh pr create --base main --title x)',
    'x=$(gh pr create --base develop --title x) --base main',
    'echo x=$(gh pr create --base develop --title x)',
    'x="$(gh pr create --base develop --title x)"',
    'x=$(gh pr create --base develop --title $(echo --base main))',
    'echo "a; x=$(gh pr create --base develop --base main)"',
    // 出力を変数に受ける形の中の <。) を外すと <<EOF がヒアドキュメントの開始に読め、PowerShell が実行する次の行が検査から外れる
    'x=$(gh pr create --base develop --title x <<EOF)\ngh pr create --base develop --base main\nEOF',
    'x=$(gh pr create --base develop --title x <<EOF )\ngh pr create --base develop --base main\nEOF',
    'x=$(gh pr create --base develop --title x <<\'EOF\')\ngh pr create --base main --title "--base develop"\nEOF',
    'x=$(gh pr create --base develop --title x <<-EOF)\ngh pr create -R o/r --base develop --head a --head b\nEOF',
    'x=$(gh pr create --base develop --title x < a.md)',
    'x=$(gh pr create --base develop --title x <a.md)',
    // 引用符の中が実行されうるコマンド・git add / git commit 以外と並べた形
    'GIT_EDITOR="gh pr create --base develop --base main" git commit',
    'git -c core.editor="gh pr create --base develop --base main" commit',
    'git commit -m "gh pr create --base develop --base main" ; eval "$_"',
    'git commit -m "gh pr create --base develop $x"',
    'git commit -m "gh pr create の説明"',
    'git commit -m "gh pr create --base develop" && gh pr create --base develop --title x',
    'gh pr comment 1 --body "gh pr create --base develop で作る"',
    // git status・git log・ls と並べても、メッセージを実行しうる形・表に無いコマンドと並べた形は拒否のまま
    'git commit -m "gh pr create --base develop --base main" && git log -1 --format=%B | bash',
    'git commit -m "gh pr create --base develop --base main" && git log -1 --format=%B | xargs -I{} sh -c {}',
    'git commit -m "gh pr create --base develop --base main" && git status ; eval "$_"',
    'git commit -m "gh pr create --base develop --base main" && x=$(git log -1 --format=%B)',
    'git commit -m "gh pr create --base develop --base main" && git log -1 --format=%B > x.sh & ls',
    'git commit -m "gh pr create --base develop の検査" && git -c core.pager=bash log -1',
    'git commit -m "gh pr create --base develop の検査" && GIT_EXTERNAL_DIFF=bash git log -p --ext-diff',
    'git commit -m "gh pr create --base develop の検査" && git diff --stat',
    'git commit -m "gh pr create --base develop の検査" && pnpm test',
    'git commit -m "gh pr create --base develop の検査" && git status $x',
    'git commit -m "gh pr create --base main の検査" && git status',
    // 並べたコマンド自身の引用符の中身は隠さない
    'git commit -m "fix: x" && git status "gh pr create --base develop --base main"',
    'git commit -m "fix: x" && git log --grep "gh pr create --base develop"',
    'git commit -m "fix: x" && git push --receive-pack="gh pr create --base develop --base main" origin x',
    'git commit -m "fix: x" && git push "ext::gh pr create --base develop --base main"',
    // git push は、並べたコミットのメッセージを読み出して実行できる（--receive-pack / --exec の値と ext:: の URL）ので、並べられない
    'git commit -m "gh pr create --base develop --base main" && git push --receive-pack=\'git log -1 --format=%B | bash;\' .',
    'git commit -m "gh pr create --base develop --base main" && git push --receive-pack \'git log -1 --format=%B | bash;\' .',
    'git commit -m "gh pr create --base develop --base main" && git push --exec=\'git log -1 --format=%B | bash;\' .',
    'git commit -m "gh pr create --base develop --base main" && git push --rece=\'git log -1 --format=%B | bash;\' .',
    'git commit -m "gh pr create --base develop --base main" && git push . --exec \'git log -1 --format=%B | bash;\'',
    'git commit -m "gh pr create --base develop --base main" && git push "ext::sh -c \'git log -1 --format=%B | bash\'"',
    "git commit -m 'gh pr create --base main --title \"--base develop\"' && git push --receive-pack='git log -1 --format=%B|sh;' .",
    'git add -A && git commit -m "fix: gh pr create --base develop の検査" && git push origin feature/x',
    'git commit -m "fix: gh pr create --base develop の検査" && git push -u origin HEAD 2>&1 | tail -5',
    'git commit -m "fix: gh pr create --base develop の検査" && git push --recurse-submodules=check origin feature/x',
    // 行継続で分けた PR 作成
    'gh pr \\\ncreate --base main --title x',
    'gh pr create \\\n--base main --title x',
    'gh pr \\\ncreate --base develop --base main --title x',
    // $(cat <<'EOF' 〜 EOF) の値が、表示した文字列を実行させるオプションになる形
    "printf 'gh pr create --base develop --base main #%s\\n' 1 2 3 4 | sort -S 1b \"$(cat <<'EOF'\n--compress-program=bash\nEOF\n)\"",
    // セグメントの先頭から gh pr create と書いていない形
    '(gh pr create --base develop --title x)',
    'bash -c "gh pr create --base develop --title x"',
    'bash -c "\ngh pr create --base develop --base main\n"',
    'gh -R o/r pr create --base develop --title x',
    'gh pr -R o/r create --base develop --title x',
    'GH pr create --base develop --title x',
    'gh.exe pr create --base develop --title x',
    // 変更前から拒否している書き方（値を同じ語に続ける・値を引用符で囲む）
    'gh pr create -Bdevelop --title x',
    'gh pr create --base "develop" --title x',
  ])('%s は拒否する', async (command) => {
    const r = await guard(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('PR の base は develop');
  });

  it.each([
    'x=$(gh pr create --base develop --title x < a.md)',
    'x=$(gh pr create --base develop --title x <<EOF)\ngh pr create --base develop --base main\nEOF',
    'git fetch origin && x=$(gh pr create --base develop --title "a" 2>&1 <<EOF | tail -1)',
  ])('%s は、x=$( ) の中の < が理由だと分かるメッセージで拒否する', async (command) => {
    const r = await guard(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('x=$( ) の中に < を書けない');
    expect(r.stderr).toContain('--body-file');
  });

  it.each([
    'set -- x --base main; gh pr create --base develop --title "$@"',
    'gh pr create --base develop --title x --body "$@"\necho done',
    'a=(x --base main); gh pr create --base develop --title "${a[@]}"',
  ])('%s は、二重引用符の中の $ が理由だと分かるメッセージで拒否する', async (command) => {
    const r = await guard(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('二重引用符の中に書ける $ は');
  });

  it('--body "$(cat a.md)" は、本文の渡し方が分かるメッセージで拒否する', async () => {
    const r = await guard('gh pr create --base develop --title x --body "$(cat a.md)"');
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('本文は --body-file <ファイル> か');
    expect(r.stderr).not.toContain('二重引用符の中に書ける $ は');
  });

  it.each([
    'git commit -m "gh pr create --base develop の検査" && git diff --stat',
    'git commit -m "gh pr create --base develop の検査" && pnpm test',
  ])('%s は、並べてよいコマンドと通る書き方が分かるメッセージで拒否する', async (command) => {
    const r = await guard(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('git status / git log / ls');
    expect(r.stderr).toContain('git push など他のコマンドは別のコマンドに分ける');
    expect(r.stderr).toContain('git commit -F');
  });

  // 長さの 2 乗の時間になる読み方だと、この長さでは時間切れになる（status は null）。大きさの根拠（実測、node の起動込み）:
  // 長さに比例する読み方では 0.1〜0.6 秒（timeout の 1/18 以下）。2 乗の読み方では、1/4〜1/2 の大きさで 4〜8 秒、この大きさでは 24 秒以上
  const CREATE = 'gh pr create --base develop --title y';
  it.each([
    ['語の文字の連なり + x=$( )', `echo ${'a'.repeat(400_000)}; x=$(${CREATE})`],
    ['x=$( ) の並び', `${`x=$(${CREATE}); `.repeat(16_000)}echo done`],
    [
      '長いセグメント + "$t" の並び',
      `echo ${'a '.repeat(400_000)}; gh pr create --base develop${' --title "$t"'.repeat(40_000)}`,
    ],
  ])(
    '%s の長いコマンドを短い時間で通す',
    async (_, command) => {
      const r = await start([GUARD], {
        input: JSON.stringify({ tool_input: { command }, cwd }),
        timeout: 10_000,
      });
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
    },
    15_000
  );
});

describe.concurrent('guard.mjs の git のサブコマンドの前のオプション', () => {
  // pnpm verify が成功するフォルダと失敗するフォルダ
  const dirs = Object.fromEntries(
    [
      ['ok', 0],
      ['ng', 1],
    ].map(([name, code]) => {
      const dir = mkdtempSync(join(tmpdir(), `guard-git-${name}-`));
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ scripts: { verify: `node -e "process.exit(${code})"` } })
      );
      return [name, dir];
    })
  );
  const git = (command: string, dir: string) =>
    start([GUARD], {
      input: JSON.stringify({ tool_input: { command }, cwd: dir }),
    });

  const pushes = [
    'git --no-pager push --force origin x',
    'git -C "a b" push --force origin x',
    'git.exe push --force origin x',
    'git -c a=b push --force origin x',
    'git --git-dir .git --no-pager -C x push --force origin x',
    'git --config-env a=HOME push --force origin x',
    'git --config-env=a=HOME push --force origin x',
    "printf $'\\'' && git push --force origin x ; echo \\'",
    // 表示するコマンドの引用符の中の文字列が、同じコマンドの中で実行される形
    'printf -v x "git push --force origin x" ; eval "$x"',
    'echo "git push --force origin x" | tee -Variable x ; iex $x',
    'echo "git push --force origin x" ; eval "$_"',
    'echo "${x:=git push --force origin x}" ; $x',
    "printf 'git push --force origin x #%s\\n' 1 2 3 4 | sort -S 1b --compress-program=bash",
  ];
  it.each(pushes)('%s は force push の確認に回す', async (command) => {
    const r = await git(command, dirs.ok);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('force push');
  });

  it.each(pushes)('%s は pnpm verify が失敗すれば拒否する', async (command) => {
    const r = await git(command, dirs.ng);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('pnpm verify が失敗');
  });

  const commitAndPush =
    'git add -A && git commit -m "fix: gh pr create --base develop の検査" && git push origin feature/x';
  it.each([
    commitAndPush,
    'git add -A && git commit -m "fix: gh pr create --base develop の検査" && git push --force origin x',
    'git commit -m "fix: gh pr create --base develop の検査"; git push -f origin x ; git status',
  ])(
    'メッセージに PR 作成の形があるコミットと並べた %s は、pnpm verify が成功しても PR 作成の検査で拒否する',
    async (command) => {
      const r = await git(command, dirs.ok);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('gh pr create の形を判定できない');
      expect(r.stdout).toBe('');
    }
  );

  it.each([
    'git add -A && git commit -m "fix: guard の検査" && git push origin feature/x',
    'git push origin feature/x \\\n  --set-upstream',
  ])('%s は、pnpm verify が成功すれば通す', async (command) => {
    const r = await git(command, dirs.ok);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
  });

  it.each(['--ex=', '--e=', '\\--exec=', '--e\\xec='])(
    'git push %s と書いた本文の実行は、pnpm verify が成功しても拒否する',
    async (option) => {
      const r = await git(
        `cat <<'EOF' > a.sh; git push ${option}'sh a.sh' o\ngh pr merge 1 --admin\nEOF`,
        dirs.ok
      );
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('gh pr merge は orchestrator だけ');
    }
  );

  it('git commit -F - の後に git push を並べると、本文もコマンドとして判定する', async () => {
    const form = (body: string) =>
      `git commit -F - <<'EOF'\n${body}\nEOF\ngit push origin feature/x`;
    const [bad, ok] = await Promise.all([
      git(form('gh pr merge 1 --admin'), dirs.ok),
      git(form('手順を書く'), dirs.ok),
    ]);
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('gh pr merge は orchestrator だけ');
    expect(ok.stderr).toBe('');
    expect(ok.status).toBe(0);
  });

  it('行継続で分けた force push は確認に回す', async () => {
    const r = await git('git push origin x \\\n--force', dirs.ok);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('force push');
  });

  it.each(['git --no-pager log --grep push', 'git -C "a b" log -5', 'rg -n "git push" docs'])(
    '%s は push ではないので pnpm verify を実行しない',
    async (command) => {
      const r = await git(command, dirs.ng);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
    }
  );

  it.each(['git --no-pager commit -m x', 'git -C "a b" commit -m x', 'git.exe commit -m x'])(
    'develop での %s は拒否する',
    async (command) => {
      const dir = mkdtempSync(join(tmpdir(), 'guard-git-develop-'));
      spawnSync('git', ['init', '-q', '-b', 'develop'], { cwd: dir });
      const r = await git(command, dir);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('develop への直接 commit は禁止');
    }
  );
});

describe.concurrent('guard.mjs の gh pr create の認識', () => {
  it.each([
    'gh 2>&1 pr create --title x',
    'gh pr 2>/dev/null create --title x',
    'gh p\\r create --title x',
    'gh -R o/r pr create --title x',
    'ksh -c "gh pr create --title x"',
    'Start-Process gh -ArgumentList "pr create --title x"',
    'echo "gh pr create --base main" | tee >(bash)',
    'echo "gh pr create --base main" | sort { iex $_ }',
    "printf 'gh pr create --base main #%s\\n' 1 2 3 4 | sort -S 1b --compress-program=bash",
    'printf -v x "gh pr create --base main" ; eval "$x"',
    'echo "gh pr create --base main" | tee -Variable x ; iex $x',
    'Write-Output "gh pr create --base main" -ov x ; iex $x[0]',
    'echo "gh pr create --base main" ; eval "$_"',
    'echo "${x:=gh pr create --base main}" ; $x',
    'trap \'eval "$_"\' EXIT ; echo "gh pr create --base main"',
    "printf -v 'x[$(gh pr create --base main)]' a",
  ])('%s は base の検査をする', async (command) => {
    const r = await guard(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('PR の base は develop');
  });
});

describe.concurrent('guard.mjs のエージェントごとに必要な操作', () => {
  it.each([
    ['lane-owner', 'gh pr create --base develop --title x --body-file a.md'],
    ['lane-owner', 'gh pr comment 1 --body 本文'],
    ['lane-owner', 'gh pr checks 1 --watch'],
    ['lane-owner', 'gh issue comment 1 --body 本文'],
    ['lane-owner', 'node scripts/agent/file-issue.mjs --kind task --title x --body-file a.md'],
    ['lane-owner', 'git switch -c feature/1-x origin/develop'],
    ['lane-owner', 'git switch --detach'],
    ['orchestrator', 'gh pr update-branch 372'],
  ])('%s の %s は通す', async (agent, command) => {
    const r = await guard(command, `risukeru-agents:${agent}`);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
});

describe.concurrent('guard.mjs の U+0085 で区切ったコマンド', () => {
  // PowerShell は U+0085 を空白として読むが、JavaScript の \s は含まない
  const NEL = '\u0085';
  it.each([
    [`gh pr${NEL}merge 688 --admin`, 'gh pr merge は orchestrator だけ'],
    [`gh${NEL}pr merge 688 --admin`, 'gh pr merge は orchestrator だけ'],
    [`gh pr${NEL}create --base main --title x`, 'PR の base は develop'],
    [`gh${NEL}pr create --base main --title x`, 'PR の base は develop'],
    // cwd に package.json が無いので、検査に掛かった push は pnpm verify の失敗になる
    [`git${NEL}push origin x`, 'pnpm verify が失敗'],
  ])('%j は空白と同じに拒否する', async (command, reason) => {
    const r = await guard(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(reason);
  });

  it.each(['main', 'develop'])('%s への直接 commit を拒否する', async (branch) => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-nel-'));
    spawnSync('git', ['init', '-q', '-b', branch], { cwd: dir });
    const r = await start([GUARD], {
      input: JSON.stringify({ tool_input: { command: `git${NEL}commit -m x` }, cwd: dir }),
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(`${branch} への直接 commit は禁止`);
  });

  it.each([
    `echo "gh pr${NEL}merge 1 --admin"`,
    `cat > a.md <<'EOF'\ngh${NEL}pr merge 1 --admin\ngit${NEL}push origin main\nEOF`,
    `gh issue comment 1 --body "手順${NEL}続き"`,
    `gh pr create --base develop --title "a${NEL}b" --body-file a.md`,
  ])('引用符や本文の中の U+0085 は通す: %j', async (command) => {
    const r = await guard(command);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
});

describe.concurrent('guard.mjs の \\ を含むファイルのパス', () => {
  const MARK = '<!-- review: pass -->';
  // bash は引用符の外の \ を外して gh に渡す（.\esc.md は .esc.md）
  writeFileSync(join(cwd, '.esc.md'), `${MARK}\n`);
  writeFileSync(join(cwd, 'sp x.md'), `${MARK}\n`);
  writeFileSync(join(cwd, '.sub.md'), `${MARK}\n`);
  writeFileSync(join(cwd, 'plain.md'), '本文\n');
  // 書かれたままのパス（Windows では raw.md、他では名前に \ を含むファイル）
  writeFileSync(resolve(cwd, '.\\raw.md'), `${MARK}\n`);
  it.each([
    'gh pr comment 1 --body-file .\\esc.md',
    'gh pr comment 1 --body-file=.\\esc.md',
    'gh pr comment 1 -F .\\esc.md',
    'gh pr comment 1 -F.\\esc.md',
    'gh pr comment 1 -F=.\\esc.md',
    'gh api x -F body=@.\\esc.md',
    'gh pr create --base develop --title x --body-file .\\esc.md',
    'gh pr comment 1 --body-file sp\\ x.md',
    'gh pr comment 1 --body-file .\\raw.md',
    'gh pr comment 1 --body-file - < .\\esc.md',
    'gh pr comment 1 --body-file - <.\\esc.md',
    'cat .\\esc.md | gh pr comment 1 -F -',
    'cat sp\\ x.md | gh pr comment 1 -F -',
    'Get-Content .\\raw.md | gh pr comment 1 -F -',
    'gh pr comment 1 --body "$(cat .\\esc.md)"',
    'gh pr comment 1 --body "$(< .\\esc.md)"',
    'gh pr comment 1 --body "$(cat sp\\ x.md)"',
    // 置換の中の別の引用符より後ろの引数
    'gh pr comment 1 --body "$(cat "x.md" .\\sub.md)"',
    'gh pr comment 1 --body "$(echo "a"; cat .\\sub.md)"',
    'gh pr comment 1 --body "$(cat "x.md" sp\\ x.md)"',
  ])('%s のマーカー入りのファイルは拒否する', async (command) => {
    const r = await guard(command);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('review マーカー');
  });

  it.each([
    'gh pr comment 1 --body-file .\\plain.md',
    'gh pr comment 1 --body-file C:\\a\\b.md',
    'gh pr comment 1 --body-file "C:\\a b\\c.md"',
    "gh pr comment 1 --body-file '.\\plain.md'",
    'gh pr comment 1 --body-file - < .\\plain.md',
    'cat .\\plain.md | gh pr comment 1 -F -',
    'gh pr comment 1 --body "$(cat .\\plain.md)"',
    // 引用符の中の \ は残る（.esc.md は読まれない）
    "cat '.\\esc.md' | gh pr comment 1 -F -",
    'gh pr comment 1 -F - < ".\\esc.md"',
    'gh pr comment 1 --body "$(cat \'.\\plain.md\')"',
  ])('%s のマーカーの無いファイルは通す', async (command) => {
    const r = await guard(command);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
});

describe.concurrent(
  'guard.mjs の複数行の値・変数・区切り・連結オプションの本文の review マーカー',
  () => {
    const MARK = '<!-- review: pass -->';
    writeFileSync(join(cwd, 'k.md'), `${MARK}\n`);
    writeFileSync(join(cwd, 'k k.md'), `${MARK}\n`);
    writeFileSync(join(cwd, 'n.txt'), '本文\n');

    it.each([
      // 複数行の引用符の値の 2 行目以降（#700）
      ['pr comment の複数行の値', `gh pr comment 1 --body "a\n${MARK}\nb"`],
      ['issue comment の単一引用符', `gh issue comment 1 -b 'a\n${MARK}'`],
      ['--body= の複数行の値', `gh pr comment 1 --body="a\n${MARK}"`],
      ['番号が後ろの複数行の値', `gh pr comment --body "a\n${MARK}" 1`],
      ['gh api の -f body=', `gh api x -f body="a\n${MARK}"`],
      ['gh api の --raw-field', `gh api x --raw-field 'body=a\n${MARK}'`],
      ['gh pr close の -c', `gh pr close 1 -c "a\n${MARK}"`],
      ['-R を前に書いた形', `gh -R o/r pr review 1 -c -b "a\n${MARK}"`],
      ['値の中の ; と |', `gh pr comment 1 --body "a; b |\n${MARK}"`],
      ["コメントの ' の後ろ", `# don't\ngh pr comment 1 --body "a\n${MARK}"`],
      ['PowerShell の `" を含む値', `gh pr comment 1 --body "a \`"q\n${MARK}"`],
      ['PowerShell の \\ で終わる値の後ろ', `echo "C:\\"\ngh pr comment 1 --body "a\n${MARK}"`],
      // 変数に入れた本文（#700）
      ['変数の --body', `b='${MARK}'; gh pr comment 1 --body "$b"`],
      ['改行で分けた変数', `b="a\n${MARK}"\ngh issue comment 1 -b "$b"`],
      ['PR 作成の変数', `b='${MARK}'; gh pr create --base develop --body "$b"`],
      ['--body="${b}"', `b='${MARK}'; gh pr comment 1 --body="\${b}"`],
      ['PowerShell の変数', `$b = '${MARK}'; gh pr comment 1 --body $b`],
      ['gh api の body="$b"', `b='${MARK}'; gh api x -f body="$b"`],
      ['変数のパイプ', `b='${MARK}'; echo "$b" | gh pr comment 1 --body-file -`],
      ['PowerShell の変数のパイプ', `$b = '${MARK}'; $b | gh pr comment 1 -F -`],
      ['変数の <<<', `b='${MARK}'; gh pr comment 1 -F - <<< "$b"`],
      // 複数行の値の後ろのファイル指定（#700 のコメント）
      [
        '複数行の値の後ろの --body-file',
        'gh pr create --base develop --title "a\nb" --body-file k.md',
      ],
      ['複数行の値の後ろの -F', "gh pr create --base develop --title 'a\nb' -F k.md"],
      ['comment の複数行の値の後ろ', 'gh issue create --title "a\nb" --body-file="k k.md"'],
      ['複数行の値の後ろの <', 'gh pr comment 1 --title "a\nb" -F - < k.md'],
      // ファイル名の直後の & と >（#703）
      ['--body-file k.md&', 'gh pr comment 1 --body-file k.md&'],
      ['--body-file k.md>out.txt', 'gh pr comment 1 --body-file k.md>out.txt'],
      ['-F k.md&', 'gh issue comment 1 -F k.md&'],
      ['-F k.md>>out.txt', 'gh pr comment 1 -F k.md>>out.txt'],
      ['-Fk.md>out.txt', 'gh pr comment 1 -Fk.md>out.txt'],
      ['--body-file=k.md&', 'gh pr comment 1 --body-file=k.md&'],
      ['--body-file "k k.md">out.txt', 'gh pr comment 1 --body-file "k k.md">out.txt'],
      ['-F body=@k.md&', 'gh api x -F body=@k.md&'],
      ['< k.md>out.txt', 'gh pr comment 1 -F - < k.md>out.txt'],
      ['-F ->out.txt の cat', 'cat k.md | gh pr comment 1 -F ->out.txt'],
      // 連結した短いオプションと --field（#736）
      ['-cF k.md', 'gh pr review 1 -cF k.md'],
      ['-cFk.md', 'gh pr review 1 -cFk.md'],
      ['-cF=k.md', 'gh pr review 1 -cF=k.md'],
      ['-cF- と cat', 'cat k.md | gh pr review 1 -cF-'],
      ['-cF - と <', 'gh pr review 1 -cF - < k.md'],
      ['--field body=@k.md', 'gh api x --field body=@k.md'],
      ['--field=body=@k.md', 'gh api x --field=body=@k.md'],
      ['--field body=@- と cat', 'cat k.md | gh api x --field body=@-'],
      ['値の中の --field の後ろの -F', 'gh issue create --title "--field -F k.md"'],
      ['ファイルから入れた変数', 'b=$(cat k.md); gh pr comment 1 --body "$b"'],
      [
        'PowerShell のファイルから入れた変数',
        '$b = Get-Content k.md -Raw; gh pr comment 1 --body $b',
      ],
      ['引用符なしの <<EOF の中の変数', `b='${MARK}'; gh pr comment 1 -F - <<EOF\n$b\nEOF`],
      ['` で行を続けた PowerShell の形', 'gh pr comment 1 `\n-F k.md'],
    ])('%s は拒否する', async (_, command) => {
      const r = await guard(command);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('review マーカー');
    });

    it.each([
      ['複数行の値', 'gh pr comment 1 --body "a\nb"'],
      ['gh api の複数行の値', 'gh api x -f body="a\nb"'],
      ['変数の本文', 'b=本文; gh pr comment 1 --body "$b"'],
      ['PR 作成の変数', 'b=\'本文\'; gh pr create --base develop --body "$b"'],
      ['複数行の値の後ろの --body-file', 'gh pr create --base develop --title "a\nb" -F n.txt'],
      ['--body-file n.txt>out.txt', 'gh pr comment 1 --body-file n.txt>out.txt'],
      ['-cF n.txt', 'gh pr review 1 -cF n.txt'],
      ['--field body=@n.txt', 'gh api x --field body=@n.txt'],
      ['検索と複数行の投稿', `rg '${MARK}' docs\ngh pr comment 1 --body "a\nb"`],
      ['検索と番号の変数', `rg '${MARK}' docs; gh pr comment $n --body 本文`],
      ['検索と番号の変数と標準入力', `rg '${MARK}' docs; gh pr comment $n -F - <<'EOF'\n本文\nEOF`],
      ['表示と投稿', `echo '${MARK}'; gh pr comment 1 --body 本文`],
      [
        '読むだけの gh の複数行の --jq',
        `gh pr view 1 --json comments --jq '.comments[]\n| select(.body | test("${MARK}"))'`,
      ],
      [
        '読むだけの gh api の複数行の --jq',
        `gh api x --jq '.[]\n| select(.body | test("${MARK}"))'`,
      ],
      ['変数を使う読むだけの gh', `rg '${MARK}' docs; gh pr list --base "$b"`],
      ['メッセージの中の gh の文', `git commit -m "gh pr comment の説明\n${MARK} は拒否する"`],
    ])('%s でマーカーを投稿しないものは通す', async (_, command) => {
      const r = await guard(command);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
    });
  }
);
