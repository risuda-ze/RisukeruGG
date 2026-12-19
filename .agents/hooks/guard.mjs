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

// コマンド名の gh（gh.exe・/usr/bin/gh・$(gh なども）
const GH = /(?:^|[^\w.-])gh(?:\.exe)?$/i;
// サブコマンドの前に書けるオプションの並び。値を取るかは区別せず、次の語が値の場合も値でない場合も認める
const GH_OPTS = '(?:-\\S* (?:[^-]\\S* )??)*';
// 引数の文字列をコマンドとして実行するもの
const SHELL =
  /(?:^|[\\/(&])(?:(?:ba|z|da)?sh|pwsh|powershell|cmd|eval|iex|invoke-expression)(?:\.exe)?$/i;
// 単一引用符の外にコマンド置換があるか（二重引用符の中は実行される）
const unquoteSingle = (seg) => seg.replace(QUOTED, (q) => (q[0] === "'" ? "''" : q));
const hasSubst = (seg) => /\$\(|`/.test(unquoteSingle(seg));

// 語の並びで gh [オプション] pr [オプション] <sub> が始まる位置（gh の添字）の一覧。語の中の空白は _ にして 1 語のまま比べる
function prCalls(ws, sub) {
  const re = new RegExp(`^${GH_OPTS}pr ${GH_OPTS}${sub}(?![\\w-])`);
  const flat = ws.map((w) => w.replace(/\s/g, '_') || '_');
  return ws.flatMap((w, i) =>
    GH.test(w) && re.test(`${flat.slice(i + 1).join(' ')} `) ? [i] : []
  );
}

// seg が gh pr <sub> を実行するか。引用符の中は、シェルに渡す文字列とコマンド置換のときだけ見る
function runsPr(seg, sub) {
  if (prCalls(words(seg), sub).length) return true;
  const inner = words(seg).some((w) => SHELL.test(w)) ? seg : hasSubst(seg) && unquoteSingle(seg);
  return (
    !!inner &&
    prCalls(
      inner
        .replace(/[\\"'`]/g, ' ')
        .trim()
        .split(/\s+/),
      sub
    ).length > 0
  );
}

const CLOSE = { '(': ')', '{': '}', '[': ']' };
const OPEN_CASE = /(?:^|[\s;&|(])case\s[^;]*?\sin\s(?![^]*\besac\b)/;
const CONTROL = { n: '\n', r: '\r', t: '\t' };

/**
 * text をコマンドごとの語の並びに分ける。引用符・エスケープ・括弧・置換は、中に空白や区切りがあっても 1 語の一部にする。
 * ps は PowerShell の読み方（エスケープは `）、それ以外は bash の読み方（エスケープは \）。
 * cmds は { ws: 引用符を外した語, at: 各語の開始位置, end: 終了位置, text }。括弧と $(...) の中のコマンドも入る。
 * nested は別に読み直す文字列（bash の `...` の中身）。閉じていない引用符・括弧は普通の文字として読み続け、
 * その後ろにサブコマンドの名前があれば、そこまでの語に続けた形を open に入れる。
 * ponytail: $'\x6d' などの文字コードと変数の値は解釈しない。迂回が起きたら、gh を専用スクリプト経由に限る
 */
function parse(text, ps) {
  const esc = ps ? '`' : '\\';
  const space = ps ? /\s/ : /[ \t\r\n]/;
  const cmds = [];
  const open = [];
  const nested = [];
  const memo = new Map();

  // i で始まる引用符・括弧・置換の { end, value }。始まらなければ undefined、閉じていなければ null
  function chunk(i, word, inQuote) {
    const c = text[i];
    const next = text[i + 1];
    const expands = c === '$' && (next === '(' || next === '{' || (next === '[' && !ps));
    const groups =
      !inQuote && (c === '(' || (ps && (c === '{' || (c === '[' && word.startsWith('$')))));
    const quote = !inQuote && /["']/.test(c);
    const dollarQuote = !inQuote && !ps && c === '$' && /["']/.test(next);
    const tick = !ps && c === '`';
    const here = !inQuote && ps && c === '@' && /["']/.test(next);
    if (!(expands || groups || quote || dollarQuote || tick || here)) return undefined;
    const key = `${i} ${inQuote}`;
    if (!memo.has(key)) memo.set(key, read());
    return memo.get(key);

    function read() {
      if (expands || groups) {
        const at = expands ? i + 1 : i;
        const end = commands(at + 1, CLOSE[text[at]], expands && next !== '(');
        return end < 0 ? null : { end, value: text.slice(i, end) };
      }
      if (here) {
        const m = text.slice(i).match(/^@(["'])[ \t\r]*\n([^]*?)\n[ \t]*\1@/);
        // here-string でなければ @ は普通の文字
        return m ? { end: i + m[0].length, value: m[2] } : { end: i + 1, value: '@' };
      }
      if (tick)
        return string(i + 1, '`', (n) => n === '`' || /[$\\]/.test(n) || (inQuote && n === '"'));
      if (c === '"') return string(i + 1, '"', (n) => ps || /[$`"\\\n]/.test(n));
      if (dollarQuote && next === '"') return chunk(i + 1, '', false);
      if (dollarQuote) return string(i + 2, "'", () => true);
      return string(i + 1, "'", () => false);
    }
  }

  // from から quote までの文字列。escapes は esc の次の文字がエスケープになるか
  function string(from, quote, escapes) {
    let i = from;
    let value = '';
    while (i < text.length) {
      const c = text[i];
      // PowerShell の "" と '' は引用符 1 文字
      if (ps && c === quote && text[i + 1] === quote) {
        value += quote;
        i += 2;
        continue;
      }
      if (c === quote) {
        if (quote === '`') nested.push(value);
        return { end: i + 1, value };
      }
      if (c === esc && i + 1 < text.length && escapes(text[i + 1])) {
        const n = text[i + 1];
        if (n !== '\n') value += ((ps || quote === "'") && CONTROL[n]) || n;
        i += 2;
        continue;
      }
      const part = quote === '"' ? chunk(i, '', true) : null;
      value += part ? part.value : c;
      i = part ? part.end : i + 1;
    }
    return null;
  }

  // from からのコマンドを cmds に加え、close の次の位置（閉じていなければ -1）を返す。expansion は ${...} の中で、# はコメントではない
  function commands(from, close, expansion) {
    let i = from;
    let ws = [];
    let at = [];
    let word = null;
    const endWord = () => {
      if (word !== null) ws.push(word);
      word = null;
    };
    const endCommand = (end) => {
      endWord();
      if (ws.length) cmds.push({ ws, at, end, text });
      ws = [];
      at = [];
    };
    const add = (value, start) => {
      if (word === null) at.push(start);
      word = (word ?? '') + value;
    };
    while (i < text.length) {
      const c = text[i];
      // case の「a)」は閉じ括弧ではない
      if (c === close && !(!ps && c === ')' && OPEN_CASE.test(text.slice(from, i)))) {
        endCommand(i);
        return i + 1;
      }
      if (c === esc) {
        const n = text[i + 1] ?? '';
        if (n !== '\n') add((ps && CONTROL[n]) || n, i);
        else if (ps) endWord();
        i += 2;
        continue;
      }
      if (ps && text.startsWith('<#', i) && text.includes('#>', i + 2)) {
        endWord();
        i = text.indexOf('#>', i + 2) + 2;
        continue;
      }
      if (c === '#' && !expansion && (word === null || /^\([^]*\)$/.test(word))) {
        const eol = text.indexOf('\n', i);
        i = eol < 0 ? text.length : eol;
        continue;
      }
      // 2>&1 と &> の & は区切りではない
      const redirect = c === '&' && (/[<>]/.test(text[i - 1] ?? '') || text[i + 1] === '>');
      if (/[;|&\n]/.test(c) && !redirect) {
        endCommand(i++);
        continue;
      }
      if (space.test(c)) {
        endWord();
        i++;
        continue;
      }
      const part = chunk(i, word ?? '', false);
      if (part === null) {
        const head = word === null ? ws : [...ws, word];
        const starts = word === null ? [...at, i] : at;
        for (const sub of new Set(text.slice(i).match(/\b(?:merge|create|new)\b/g)))
          for (const tail of [[sub], ['pr', sub]])
            open.push({ ws: [...head, ...tail], at: starts, end: text.length, text });
      }
      add(part ? part.value : c, i);
      i = part ? part.end : i + 1;
    }
    endCommand(i);
    return close ? -1 : i;
  }

  commands(0);
  return { cmds, open, nested };
}

// text が実行するコマンドを、bash と PowerShell の両方の読み方で集める。シェルに渡す文字列の中も読む
function allCommands(text, seen = new Set()) {
  if (seen.has(text)) return [];
  seen.add(text);
  // PowerShell は “ ” ‘ ’ も引用符として扱う
  const reads = [
    parse(text, false),
    parse(text.replace(/[“”„]/g, '"').replace(/[‘’‚‛]/g, "'"), true),
  ];
  const cmds = reads.flatMap((r) => r.cmds);
  // 片方の読み方で閉じていれば、閉じていないのは読み違い（# don't や "C:\dir\" など）
  if (reads.every((r) => r.open.length)) cmds.push(...reads.flatMap((r) => r.open));
  const nested = reads.flatMap((r) => r.nested);
  for (const { ws } of cmds) {
    const sh = ws.findIndex((w) => SHELL.test(w));
    if (sh >= 0) nested.push(...ws.slice(sh + 1), ws.slice(sh + 1).join(' '));
  }
  return [...cmds, ...nested.flatMap((t) => allCommands(t, seen))];
}

// gh pr merge の値を取るオプション（gh pr merge --help の FLAGS。-R/--repo は別に拒否する）と値を取らないオプション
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
  if (hasSubst(seg)) deny(`コマンド置換を含む gh pr merge は判定できない。${MERGE_FORM}`);
  const ws = words(seg);
  // 最初の gh だけを見る。後ろから探すと gh -R gh pr merge 1 の値の gh をコマンドと取り違える
  const gh = ws.findIndex((w) => GH.test(w));
  const start = gh + 2;
  if (ws[gh] !== 'gh' || ws[gh + 1] !== 'pr' || ws[start] !== 'merge')
    deny(
      `gh pr merge の形を判定できない。gh・pr・merge の間にオプション（-R / --repo など）を書かず、${MERGE_FORM}`
    );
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
    if (name === '-R' || name === '--repo') {
      deny(
        `gh pr merge にリポジトリ指定（${name}）は使えない。マージ前検査は現在のリポジトリの PR を見るため、別の PR の判定で通ってしまう。${MERGE_FORM}`
      );
    } else if (MERGE_VALUE_OPTS.includes(name)) {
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
const lines = stripHeredocs(command);
const segments = [];
let piped = false;
for (const { line, bodies, lead } of lines) {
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

const isMerge = (seg) =>
  /\bgh\s+pr(?:\s+(?:-R|--repo)[\s=]*\S+)*\s+merge\b/.test(seg) || runsPr(seg, 'merge');

function denyOthersMerge() {
  if (agent !== 'orchestrator')
    deny(
      `gh pr merge は orchestrator だけが実行できる（実行者: ${agent || 'メインセッション'}）。`
    );
}

// base は develop。main へは develop からのリリース PR（--base main --head develop）だけを許す
function checkBase(text) {
  const opt = (names, value) =>
    new RegExp(`(?:${names})[\\s=]+(["']?)${value}\\1(?=[\\s)]|$)`).test(text);
  if (
    !/(--base|-B)[\s=]+develop\b/.test(text) &&
    !(opt('--base|-B', 'main') && opt('--head|-H', 'develop'))
  )
    deny(
      'PR の base は develop を明示する（--base develop）。main への PR は develop からのリリース PR（--base main --head develop）だけ。'
    );
}

// セグメントに切ると値の途中で切れる形（gh pr -t "a; b" merge 1）があるので、切る前の全体でも判定する。
// 正規の並び（gh・pr・merge が続く形）は、下のループがそのセグメントをマージとして検査するときだけ任せ、それ以外は拒否する
let commands;
try {
  commands = allCommands(lines.map((l) => l.line).join('\n'));
} catch (e) {
  deny(`コマンドを解析できない: ${e.message}`);
}
for (const { ws, at, end, text } of commands) {
  for (const i of prCalls(ws, '(?:create|new)')) checkBase(text.slice(at[i], end));
  for (const i of prCalls(ws, 'merge')) {
    const head = text
      .slice(at[i], end)
      .match(/^gh[ \t]+(["']?)pr\1[ \t]+(["']?)merge\2(?=\s|$)/)?.[0];
    const owners = segments.filter((s) => head && s.seg.includes(head));
    if (owners.length && owners.every((s) => isMerge(s.seg))) continue;
    denyOthersMerge();
    deny(
      `gh pr merge の形を判定できない。gh・pr・merge の間にオプション（-R / --repo など）を書かず、${MERGE_FORM}`
    );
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

  if (isGh('pr\\s+create') || runsPr(seg, '(?:create|new)')) checkBase(seg);

  // gh・pr・merge の間にオプションがある形も対象にする（mergeArgs が判定できない形として拒否する）
  if (isMerge(seg)) {
    denyOthersMerge();
    // 環境変数でのリポジトリ指定は check-review に渡らない（export GH_REPO=... を先に書く形も含む）
    if (segments.some((s) => /\bGH_(?:REPO|HOST)\b/.test(s.seg)))
      deny(
        `gh pr merge に GH_REPO / GH_HOST は使えない。マージ前検査は現在のリポジトリの PR を見るため、別の PR の判定で通ってしまう。${MERGE_FORM}`
      );
    const { pr, opts } = mergeArgs(seg);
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
