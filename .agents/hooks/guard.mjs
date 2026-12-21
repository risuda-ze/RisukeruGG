// PreToolUse(Bash|PowerShell) ガード。違反を exit 2 で拒否し、理由と正しい手順を返す。ルールの正本はこのファイル（AGENTS.md には書かない）
// ponytail: 正規表現判定なので、エイリアス・スクリプト経由の迂回は防げない。最終防衛線と main / develop への push の拒否は GitHub ruleset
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

/**
 * ヒアドキュメントの本文（<<EOF / <<'EOF' / <<"EOF" / <<-EOF 〜 終端行）を取り除く。本文はデータでコマンドではない。
 * 戻り値は行ごとの { line, bodies, lead }。bodies はその行で始まったヒアドキュメントの本文（<< の出現順）、
 * lead はその行で閉じた PowerShell の here-string（@' 〜 '@ / @" 〜 "@）の本文（gh へ標準入力で渡す本文の検査に使う）。
 * here-string の本文の行はコマンドとしても判定する（@"..."@ の中の $(...) は実行されるため。従来どおり拒否側に倒す）。
 * 引用符の中・コメントの中の << は演算子ではないので無視する。終端行は前後の空白を除いて比べる（bash より早く本文を終える側に倒し、
 * 本文の後ろのコマンドを判定から外さない）。終端が無ければ bash と同じく最後まで本文として扱う。
 * 終端語は英字か _ で始まる語だけ認める。それ以外の形は取り除かず判定する（拒否側に倒す）。
 * ponytail: 行単位の引用符判定。複数行にまたがる引用符の中の << や算術式 $(( a << b )) はヒアドキュメントと誤認し、
 * 後続行を判定から外す。エージェントが書く形では起きない前提。必要になったら字句解析にする
 */
function stripHeredocs(cmd) {
  const out = [];
  const pending = [];
  let ps = null;
  for (const line of cmd.split('\n')) {
    if (pending.length) {
      if (line.trim() === pending[0].tag) pending.shift();
      else out.at(-1).bodies[pending[0].i] += `${line}\n`;
      continue;
    }
    const entry = { line, bodies: [], lead: '' };
    if (ps && line.trimStart().startsWith(ps.end)) {
      entry.lead = ps.body;
      ps = null;
    } else if (ps) {
      ps.body += `${line}\n`;
    } else {
      const m = line.match(/@(['"])\s*$/);
      if (m) ps = { end: `${m[1]}@`, body: '' };
    }
    out.push(entry);
    for (const tag of heredocTags(line)) pending.push({ tag, i: entry.bodies.push('') - 1 });
  }
  return out;
}

// text の中で始まるヒアドキュメントの終端語（<< の出現順）
function heredocTags(text) {
  const bare = text
    .replace(/(?<!<)<<(-?)\s*(['"])([A-Za-z_]\w*)\2/g, '<<$1$3')
    .replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, '')
    // 語頭の # 以降はコメント。コメント内の << でヒアドキュメントは始まらない
    .replace(/(^|[\s;&|()])#.*$/, '$1');
  return [...bare.matchAll(/(?<!<)<<-?\s*([A-Za-z_]\w*)(?=[\s;&|<>]|$)/g)].map((m) => m[1]);
}

// 複合コマンドの開始・終了・区切りの語で始まるか、括弧で終わるセグメント
const COMPOUND = /^(?:[({})]|(?:if|then|elif|else|fi|for|while|until|do|done|case|esac)\b)|[)}]$/;
const QUOTED = /"(?:\\.|[^"\\])*"|'[^']*'/g;
// 引用符だけ扱う簡易な語分割。1語 = 引用符の塊と空白以外の文字の連なり（--subject="a b" や -t"a b" も1語）。引用符は語のどこにあっても外す
function words(seg) {
  return (seg.match(/(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s"'])+/g) ?? []).map((w) =>
    w.replace(QUOTED, (q) => q.slice(1, -1))
  );
}

// gh pr merge の値を取るオプション（gh pr merge --help の FLAGS）と値を取らないオプション。継承の -R/--repo は別に拒否する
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

const MERGE_FORM = 'gh pr merge <番号> --squash --delete-branch の形で実行する。';
const REPO_REASON = `check-review は現在のリポジトリの PR を検査するので、マージのコマンドに別のリポジトリの指定（-R / --repo / GH_REPO / GH_HOST）を書けない。${MERGE_FORM}`;
// gh と pr、pr と merge の間のオプション（- で始まる語と、続く値 1 語。値の前の = の語も含む）の並び
// ponytail: 並びは 20 個まで。上限が無いと `gh -a` の繰り返しで長さの 2 乗の時間がかかる。超える形が実際に出たら上限を上げる
const GH_OPTS = '(?:\\s+-\\S+(?:\\s+(?:=+\\s+)*[^\\s-]\\S*)?){0,20}';
// 間にオプションが 1 つ以上あるマージ
const MERGE_CMD = new RegExp(`\\bgh(?!\\s+pr\\s+merge\\b)${GH_OPTS}\\s+pr${GH_OPTS}\\s+merge\\b`);
// 引用符の塊。QUOTED と違い、閉じない引用符は末尾まで 1 回で読む（引用符ごとに読み直すと長さの 2 乗の時間になる）。\ の後ろの引用符では始まらない
const QUOTED_OR_OPEN = /\\["']|"(?:\\[^]|[^"\\])*(?:"|\\?$)|'[^']*(?:'|$)/g;
// -R / --repo だけの並び（個数の上限なし）。値が同じ語にある形と、= だけの語をはさんで次の語が値になる形（値は無くてもよい）
// どの語も 1 通りにしか読めない形に分け、繰り返しても後戻りが増えないようにする
const REPO_OPTS =
  '(?:\\s+(?:-R|--repo)(?:=*[^\\s=]\\S*|=*(?:\\s+=+)*(?!\\S)(?:\\s+(?!-R|--repo|=+(?!\\S))\\S+)?))+';

/**
 * gh pr merge の引数。pr は PR 指定（オプションとその値を除いた位置引数）で、無ければ null（= 現在のブランチの PR）。
 * opts は値を取らないオプションの一覧（値の中の文字列は含まない）。
 * 知らないオプション・2 つ目の位置引数など確実に判定できない形は、別の PR を検査したりオプションを見落としたりしないよう拒否する。
 * ponytail: 引用符だけ扱う簡易な語分割。変数展開と、値の位置に書いたリダイレクトは解釈しない。gh に新しいオプションが増えたら拒否される（その時に表へ足す）
 */
function mergeArgs(seg) {
  // 引用符が残る = 引用符の中の ; | && 改行でセグメントが切れている。\ と ` が残る = エスケープか、次の行へ続く引数がある
  if (/["'\\`]/.test(seg.replace(QUOTED, '')))
    deny(
      `gh pr merge の引数の範囲を判定できない。引用符の外に \\ と \` を、値に ; | & 改行を含めず、${MERGE_FORM}`
    );
  const ws = words(seg);
  const start = ws.findIndex((w, i) => w === 'merge' && ws[i - 1] === 'pr' && ws[i - 2] === 'gh');
  if (start < 0) deny(`gh pr merge の形を判定できない。${MERGE_FORM}`);
  const targets = [];
  const opts = [];
  for (let i = start + 1; i < ws.length; i++) {
    const w = ws[i];
    if (w === '2>&1') continue;
    if (w === '--') {
      targets.push(...ws.slice(i + 1));
      break;
    }
    if (!w.startsWith('-') || w === '-') {
      targets.push(w);
      continue;
    }
    const name = w.startsWith('--') ? w.split('=')[0] : w.slice(0, 2);
    if (name === '-R' || name === '--repo') deny(REPO_REASON);
    if (MERGE_VALUE_OPTS.includes(name)) {
      // --opt=value・-Xvalue・-X=value は値が同じ語に入っている。それ以外は次の語が値
      if (w === name) i++;
    } else if (MERGE_BOOL_OPTS.includes(w)) {
      opts.push(w);
    } else {
      // --squash=false や -dm（連結）もここで拒否する
      deny(`gh pr merge の引数 ${w} を判定できない。${MERGE_FORM}`);
    }
  }
  if (targets.length > 1) deny(`gh pr merge の引数 ${targets[1]} を判定できない。${MERGE_FORM}`);
  return { pr: targets[0] ?? null, opts };
}

/**
 * && || ; | 改行 で分割して1コマンドずつ判定する。各セグメントには、そのセグメントの << で始まったヒアドキュメントの本文
 * （行頭のセグメントには直前に閉じた here-string の本文も）と、直前の区切りがパイプか（piped。行末の | は次の行へつながる）を持たせる。
 * 引用符の中の区切りで << の数が行全体と合わないときは、行の本文をすべてのセグメントに持たせる（拒否側に倒す）
 */
const segments = [];
let piped = false;
for (const { line, bodies, lead } of stripHeredocs(command)) {
  const parts = line.split(/(&&|\|\||[;|])/);
  const counts = parts.map((p, k) => (k % 2 ? 0 : heredocTags(p).length));
  const exact = counts.reduce((a, b) => a + b, 0) === bodies.length;
  let next = 0;
  let first = lead;
  for (let k = 0; k < parts.length; k += 2) {
    const own = exact ? bodies.slice(next, (next += counts[k])) : bodies;
    const seg = parts[k].trim();
    if (seg) {
      segments.push({ seg, body: first + own.join(''), piped });
      first = '';
      piped = false;
    }
    if (k + 1 < parts.length) piped = parts[k + 1] === '|';
  }
}

for (const [i, { seg, body }] of segments.entries()) {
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

  // base は develop。main へは develop からのリリース PR（--base main --head develop）だけを許す
  const opt = (names, value) =>
    new RegExp(`(?:${names})[\\s=]+(["']?)${value}\\1(?=[\\s)]|$)`).test(seg);
  if (
    isGh('pr\\s+create') &&
    !/(--base|-B)[\s=]+develop\b/.test(seg) &&
    !(opt('--base|-B', 'main') && opt('--head|-H', 'develop'))
  ) {
    deny(
      'PR の base は develop を明示する（--base develop）。main への PR は develop からのリリース PR（--base main --head develop）だけ。'
    );
  }

  // gh -R owner/repo pr --admin merge のように間にオプションがある形。空白を含む引用符の値も 1 語と数える
  // pr と merge の間が -R / --repo だけの並びは、個数の上限なしで対象にする
  const split =
    isGh(`pr${REPO_OPTS}\\s+merge`) ||
    MERGE_CMD.test(seg) ||
    MERGE_CMD.test(seg.replace(QUOTED_OR_OPEN, "''"));
  if (split || isGh('pr\\s+merge')) {
    if (agent !== 'orchestrator') {
      deny(
        `gh pr merge は orchestrator だけが実行できる（実行者: ${agent || 'メインセッション'}）。`
      );
    }
    // & の後ろなどに正規の形があると mergeArgs はそちらを読むので、先に拒否する
    if (split) deny(`gh pr merge の形を判定できない。${MERGE_FORM}`);
    const { pr, opts } = mergeArgs(seg);
    // 前後のセグメントの export や $env: も効くので、コマンド全体を見る。PowerShell の環境変数名は大文字・小文字を区別しない
    if (segments.some((s) => /\bGH_(?:REPO|HOST)\b/i.test(s.seg))) deny(REPO_REASON);
    if (opts.includes('--auto') || opts.includes('--admin')) {
      deny(
        '--auto / --admin は禁止。auto-merge 中の追加 push が再レビューなしでマージされるため。CI 完了を待ってから --squash する。'
      );
    }
    const method = opts.filter((o) =>
      ['-s', '--squash', '-m', '--merge', '-r', '--rebase'].includes(o)
    );
    if (!method.length || method.some((o) => o !== '-s' && o !== '--squash')) {
      deny(`develop へのマージは --squash だけ。${MERGE_FORM}`);
    }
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
    // gh が標準入力から本文を読むときは、つながるセグメントの文字列・本文と、cat などの引数・< のリダイレクト先のファイルを検査する。
    // ponytail: 任意プログラムの出力や変数（$body | gh ...）は検査できず、ruleset と目視に頼る。迂回が起きたら gh を専用スクリプト経由に限る
    if (/(?:--body-file|-F|--input)[\s=]+-(?=[\s)]|$)|=@-(?=[\s)]|$)/.test(seg)) {
      // gh 自身と、パイプで直前につながるセグメント
      let sources = [segments[i]];
      for (let j = i; j > 0 && segments[j].piped; j--) sources.push(segments[j - 1]);
      // 複合コマンド（{ cat m.md; } | gh・{ gh ...; } < m.md）はつながるセグメントを特定できないので、全体を検査する（拒否側に倒す）
      if (segments.some((s) => COMPOUND.test(s.seg))) sources = segments;
      for (const s of sources) {
        if (MARKER.test(s.seg) || MARKER.test(s.body))
          deny(
            'review マーカーを含む本文の投稿は禁止。レビュー結果は post-review.mjs で投稿する。'
          );
        const ws = words(s.seg);
        // < file・<file・0<file（<< と <( は除く）
        const files = ws.flatMap((w, k) => {
          const m = w.match(/^\d*<(?![<(&])(.*)$/);
          return m ? [m[1] || ws[k + 1]] : [];
        });
        // /bin/cat・\cat・(cat・cat.exe もコマンド名で判定する。(cat m.md) の閉じ括弧は引数から外す
        const c = ws.findIndex((w) =>
          /^[({]?\\?(?:\S*[\\/])?(?:cat|get-content|gc|type)(?:\.exe)?$/i.test(w)
        );
        if (c >= 0)
          files.push(
            ...ws
              .slice(c + 1)
              .filter((w) => !w.startsWith('-'))
              .map((w) => w.replace(/\)+$/, ''))
          );
        for (const f of files) {
          if (!f) continue;
          const path = resolve(cwd, f);
          if (
            existsSync(path) &&
            statSync(path).isFile() &&
            MARKER.test(readFileSync(path, 'utf8'))
          )
            deny(
              'review マーカーを含む本文の投稿は禁止。レビュー結果は post-review.mjs で投稿する。'
            );
        }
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
