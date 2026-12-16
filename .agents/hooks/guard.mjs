// PreToolUse(Bash|PowerShell) ガード。違反コマンドを exit 2 で拒否し、理由と正しい手順を返す。
// ルールの正本はこのファイル。AGENTS.md には「hooks が拒否する」とだけ書く。
// ponytail: コマンド文字列の正規表現判定。エイリアスやスクリプト経由の迂回は防げない。最終防衛線は GitHub ruleset。
// main / develop への push の拒否は GitHub ruleset に任せ、ここでは判定しない。
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const REVIEWERS = ['code-reviewer', 'spec-reviewer', 'review-auditor'];
const PROTECTED = ['main', 'develop'];
const MARKER = /<!--\s*review:/;

const input = JSON.parse(readFileSync(0, 'utf8'));
const command = input.tool_input?.command ?? '';
const cwd = input.cwd ?? process.cwd();
// プラグインのエージェントは "risukeru-agents:orchestrator" 形式。メインセッションでは undefined
const agent = (input.agent_type ?? '').split(':').pop();

function deny(reason) {
  process.stderr.write(`[guard] ${reason}\n`);
  process.exit(2);
}

// シェルを介さない。shell: true は引数を引用符なしで連結するため、Windows で空白を含む引数が分割される（DEP0190）。
// 起動できなければ拒否する（失敗側に倒す）
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', ...opts });
  if (r.error) deny(`${cmd} を起動できない: ${r.error.message}`);
  return r;
}

// Windows の pnpm は .cmd でシェルなしでは起動できない。cmd.exe に1本の文字列で渡す（引数は空白を含まない固定値だけ）
function runPnpm(args, opts) {
  return process.platform === 'win32'
    ? run(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `pnpm ${args.join(' ')}`], opts)
    : run('pnpm', args, opts);
}

function currentBranch() {
  return run('git', ['branch', '--show-current']).stdout.trim();
}

// deny ではなくユーザーに許可を求める理由（null なら確認不要）
let askReason = null;

// ヒアドキュメントの本文（<<EOF / <<'EOF' / <<"EOF" / <<-EOF 〜 終端行）を取り除く。本文はデータでコマンドではない。
// 戻り値は行ごとの { line, body }。body はその行で始まったヒアドキュメントの本文（gh へ標準入力で渡す本文の検査に使う）。
// 引用符の中・コメントの中の << は演算子ではないので無視する。終端行は前後の空白を除いて比べる（bash より早く本文を終える側に倒し、
// 本文の後ろのコマンドを判定から外さない）。終端が無ければ bash と同じく最後まで本文として扱う。
// 終端語は英字か _ で始まる語だけ認める。それ以外の形は取り除かず判定する（拒否側に倒す）。
// ponytail: 行単位の引用符判定。複数行にまたがる引用符の中の << や算術式 $(( a << b )) はヒアドキュメントと誤認し、
// 後続行を判定から外す。エージェントが書く形では起きない前提。必要になったら字句解析にする
function stripHeredocs(cmd) {
  const out = [];
  const pending = [];
  for (const line of cmd.split('\n')) {
    if (pending.length) {
      if (line.trim() === pending[0]) pending.shift();
      else out.at(-1).body += `${line}\n`;
      continue;
    }
    out.push({ line, body: '' });
    const bare = line
      .replace(/(?<!<)<<(-?)\s*(['"])([A-Za-z_]\w*)\2/g, '<<$1$3')
      .replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, '')
      // 語頭の # 以降はコメント。コメント内の << でヒアドキュメントは始まらない
      .replace(/(^|[\s;&|()])#.*$/, '$1');
    for (const m of bare.matchAll(/(?<!<)<<-?\s*([A-Za-z_]\w*)(?=[\s;&|<>]|$)/g))
      pending.push(m[1]);
  }
  return out;
}

// gh pr merge の値を取るオプション（gh pr merge --help の FLAGS と継承の -R/--repo）と値を取らないオプション
const MERGE_VALUE_OPTS = [
  '-A',
  '--author-email',
  '-b',
  '--body',
  '-F',
  '--body-file',
  '--match-head-commit',
  '-t',
  '--subject',
  '-R',
  '--repo',
];
const MERGE_BOOL_OPTS = [
  '--admin',
  '--auto',
  '-d',
  '--delete-branch',
  '--disable-auto',
  '-m',
  '--merge',
  '-r',
  '--rebase',
  '-s',
  '--squash',
  '-h',
  '--help',
];

// gh pr merge の PR 指定（オプションとその値を除いた最初の位置引数）。無ければ null（= 現在のブランチの PR）。
// 知らないオプションなど確実に判定できない形は、別の PR を検査しないよう拒否する。
// ponytail: 引用符だけ扱う簡易な語分割。変数展開・エスケープは解釈しない。gh に新しいオプションが増えたら拒否される（その時に表へ足す）
function mergeTarget(seg) {
  const QUOTED = /"(?:\\.|[^"\\])*"|'[^']*'/g;
  // 閉じていない引用符が残る = 引用符の中の ; | && 改行でセグメントが切れている。値の範囲を判定できない
  if (/["']/.test(seg.replace(QUOTED, '')))
    deny(
      'gh pr merge の引用符の範囲を判定できない。値に ; | & 改行を含めず、gh pr merge <番号> --merge --delete-branch の形で実行する。'
    );
  // 1語 = 引用符の塊と空白以外の文字の連なり（--subject="a b" や -t"a b" も1語）。引用符は語のどこにあっても外す
  const words = (seg.match(/(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s"'])+/g) ?? []).map((w) =>
    w.replace(QUOTED, (q) => q.slice(1, -1))
  );
  const start = words.findIndex(
    (w, i) => w === 'merge' && words[i - 1] === 'pr' && words[i - 2] === 'gh'
  );
  if (start < 0)
    deny(
      'gh pr merge の形を判定できない。gh pr merge <番号> --merge --delete-branch の形で実行する。'
    );
  for (let i = start + 1; i < words.length; i++) {
    const w = words[i];
    if (w === '--') return words[i + 1] ?? null;
    if (!w.startsWith('-') || w === '-') return w;
    const name = w.startsWith('--') ? w.split('=')[0] : w.slice(0, 2);
    // --opt=value・-Xvalue・-X=value は値が同じ語に入っている
    const inline = w.startsWith('--') ? w.includes('=') : w.length > 2;
    if (MERGE_VALUE_OPTS.includes(name)) {
      if (!inline) i++;
    } else if (!MERGE_BOOL_OPTS.includes(name) || (inline && !w.startsWith('--'))) {
      deny(
        `gh pr merge の引数 ${w} を判定できない。gh pr merge <番号> --merge --delete-branch の形で実行する。`
      );
    }
  }
  return null;
}

// && || ; | 改行 で分割して1コマンドずつ判定する。各セグメントには同じ行で始まったヒアドキュメントの本文を持たせる
// ponytail: 本文はセグメントではなく行に結び付ける。同じ行の gh 以外のコマンドのヒアドキュメントも gh 側で検査される（拒否側に倒れる）。
// 誤拒否が問題になったら、セグメントごとに << を数えて本文を割り当てる
const segments = stripHeredocs(command).flatMap(({ line, body }) =>
  line
    .split(/&&|\|\||[;|]/)
    .map((s) => ({ seg: s.trim(), body }))
    .filter(({ seg }) => seg)
);

for (const { seg, body } of segments) {
  const isGit = (sub) => new RegExp(`\\bgit\\b(\\s+-[Cc]\\s+\\S+)*\\s+${sub}\\b`).test(seg);
  const isGh = (sub) => new RegExp(`\\bgh\\s+${sub}\\b`).test(seg);

  if (/\bgit\b/.test(seg) && /--no-verify\b/.test(seg)) {
    deny('--no-verify は禁止。hook が落ちた原因を直す。');
  }

  if (isGit('commit') && PROTECTED.includes(currentBranch())) {
    deny(
      `${currentBranch()} への直接 commit は禁止。develop から feature/* ブランチを切って作業する。`
    );
  }

  if (isGit('push')) {
    // force push は拒否せずユーザー確認に回す（他の判定を通過した後に ask を返す）
    if (/--force|\s-f(\s|$)|\s\+\S/.test(seg)) askReason = 'force push を実行しようとしている。';
    // push 前に CI と同じ検証を通す（CI の Lint & TypeScript / Unit Tests と同じスクリプト）
    const r = runPnpm(['verify'], { stdio: ['ignore', 'pipe', 'pipe'] });
    if (r.status !== 0) {
      const out = `${r.stdout}\n${r.stderr}`.trim().split('\n').slice(-40).join('\n');
      deny(`pnpm verify が失敗したので push を拒否した。直してから再度 push する。\n${out}`);
    }
  }

  if (isGh('pr\\s+create') && !/(--base|-B)[\s=]+develop\b/.test(seg)) {
    deny(
      'PR の base は develop を明示する（--base develop）。main への PR はリリース時に人が作る。'
    );
  }

  if (isGh('pr\\s+merge')) {
    if (agent !== 'orchestrator') {
      deny(
        `gh pr merge は orchestrator だけが実行できる（実行者: ${agent || 'メインセッション'}）。`
      );
    }
    if (/--squash|--rebase|\s-[sr](\s|$)/.test(seg) || !/--merge|\s-m(\s|$)/.test(seg)) {
      deny('マージは --merge（merge commit）だけ。squash は main/develop 間の競合原因になる。');
    }
    if (/--auto|--admin/.test(seg)) {
      deny(
        '--auto / --admin は禁止。auto-merge 中の追加 push が再レビューなしでマージされるため。CI 完了を待ってから --merge する。'
      );
    }
    const pr = mergeTarget(seg);
    const check = resolve(cwd, 'scripts/agent/check-review.mjs');
    const r = run(process.execPath, [check, ...(pr ? [pr] : [])]);
    if (r.status !== 0) deny(`${r.stdout}${r.stderr}`.trim());
  }

  // 最終レポートは review-auditor だけが投稿できる
  if (/publish-report\.mjs/.test(seg) && agent !== 'review-auditor') {
    deny(
      `publish-report は review-auditor だけが実行できる（実行者: ${agent || 'メインセッション'}）。`
    );
  }

  // レビュー合格マーカーは post-review.mjs 経由でレビュアーだけが書ける
  if (/post-review\.mjs|publish-report\.mjs/.test(seg)) {
    if (!REVIEWERS.includes(agent)) {
      deny(
        `post-review はレビュアー（${REVIEWERS.join(' / ')}）だけが実行できる（実行者: ${agent || 'メインセッション'}）。`
      );
    }
  } else if (/\bgh\b/.test(seg)) {
    if (MARKER.test(seg) || MARKER.test(body))
      deny('review マーカーを直接書くことは禁止。レビュー結果は post-review.mjs で投稿する。');
    // gh が標準入力から本文を読むときは、パイプ・リダイレクトで渡す本文もコマンド全体とファイルから検査する
    // ponytail: 検査できるのはコマンドに書いた文字列と cat の引数・< のリダイレクト先のファイルだけ。任意プログラムの出力
    // （node gen.mjs | gh ... --body-file -）は検査できず、最終防衛線は ruleset とレビュー者の目視。迂回が実際に起きたら gh の呼び出しを専用スクリプト経由に限る
    if (/(?:--body-file|-F|--input)[\s=]+-(?=\s|$)|=@-(?=\s|$)/.test(seg)) {
      if (MARKER.test(command))
        deny('review マーカーを含む本文の投稿は禁止。レビュー結果は post-review.mjs で投稿する。');
      const files = [
        ...[...command.matchAll(/\bcat\s+([^|;&<>\n]+)/g)].flatMap((m) => m[1].trim().split(/\s+/)),
        ...[...command.matchAll(/(?<![<\d])<(?![<(])\s*(\S+)/g)].map((m) => m[1]),
      ].map((f) => f.replace(/^["']|["']$/g, ''));
      for (const f of files) {
        if (f.startsWith('-')) continue;
        const path = resolve(cwd, f);
        if (existsSync(path) && statSync(path).isFile() && MARKER.test(readFileSync(path, 'utf8')))
          deny(
            'review マーカーを含む本文の投稿は禁止。レビュー結果は post-review.mjs で投稿する。'
          );
      }
    }
    const file = seg
      .match(/(?:--body-file|-F)[\s=]+("[^"]+"|'[^']+'|\S+)/)?.[1]
      ?.replace(/^["']|["']$/g, '');
    if (
      file &&
      file !== '-' &&
      existsSync(resolve(cwd, file)) &&
      MARKER.test(readFileSync(resolve(cwd, file), 'utf8'))
    ) {
      deny('review マーカーを含む本文の投稿は禁止。レビュー結果は post-review.mjs で投稿する。');
    }
  }
}

if (askReason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: `[guard] ${askReason}`,
      },
    })
  );
}
process.exit(0);
