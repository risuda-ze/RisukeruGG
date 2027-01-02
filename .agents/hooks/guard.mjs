// PreToolUse(Bash|PowerShell) ガード。違反を exit 2 で拒否し、理由と正しい手順を返す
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
// 起動できなければ拒否する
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
 * ヒアドキュメントの本文（<<EOF / <<'EOF' / <<"EOF" / <<-EOF 〜 終端行）を取り除く。コマンドになりうる本文は runnableBodies が別に判定する。
 * 戻り値は行ごとの { line, bodies, lead }。bodies はその行で始まったヒアドキュメントの本文（<< の出現順）、
 * lead はその行で閉じた PowerShell の here-string（@' 〜 '@ / @" 〜 "@）の本文（gh へ標準入力で渡す本文の検査に使う）。
 * here-string の本文の行はコマンドとしても判定する（@"..."@ の中の $(...) は実行されるため。従来どおり拒否側に倒す）。
 * 引用符の中・コメントの中の << は演算子ではないので無視する。終端行は前後の空白を除いて比べる（bash より早く本文を終える側に倒し、
 * 本文の後ろのコマンドを判定から外さない）。終端が無ければ bash と同じく最後まで本文として扱う。
 * 終端語は英字か _ で始まる語だけ認める。それ以外の形は取り除かず判定する（拒否側に倒す）。
 * ponytail: 行単位の引用符判定。複数行にまたがる引用符の中の << や算術式 $(( a << b )) はヒアドキュメントと誤認し、
 * 後続行を判定から外す。エージェントが書く形では起きない前提。必要になったら字句解析にする
 * exact は終端行を bash と同じく完全一致で比べる（<<- は先頭のタブを外す。行末の CR は除く）。本文を長く取る読み方で、expandedBodies が使う
 */
function stripHeredocs(cmd, exact = false) {
  const out = [];
  const pending = [];
  let ps = null;
  for (const line of cmd.split('\n')) {
    if (pending.length) {
      const { tag, dash } = pending[0];
      const end = exact ? line.replace(dash ? /^\t*|\r$/g : /\r$/g, '') : line.trim();
      if (end === tag) pending.shift();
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
    for (const tag of heredocTags(line)) {
      const dash = new RegExp(`<<-\\s*['"]?${tag}(?!\\w)`).test(line);
      pending.push({ tag, dash, i: entry.bodies.push('') - 1 });
    }
  }
  return out;
}

/**
 * text の閉じた引用符の塊（QUOTED と同じ読み方）を closed(塊) に、閉じない引用符を unclosed に置き換える。
 * 引用符の中身を、閉じる引用符の手前か、それ以上読めない位置（文字列の終わり・改行の前の \）まで読む。そこで閉じなければ、
 * 読んだ範囲にある同じ種類の引用符も同じ位置で止まって閉じない（" は前の " から読むと \ の直後にあり、そこから先は同じ読み方になる。' は後ろに ' が無い）。
 * 読んだ範囲を読み直さないので、時間は長さに比例する
 */
function replaceQuoted(text, closed, unclosed) {
  const inside = { '"': /"(?:\\.|[^"\\])*/y, "'": /'[^']*/y };
  // この位置より前で始まる引用符は閉じない
  const dead = { '"': 0, "'": 0 };
  const open = /["']/g;
  let out = '';
  let last = 0;
  for (let m; (m = open.exec(text));) {
    const c = m[0];
    let end = m.index;
    if (end >= dead[c]) {
      inside[c].lastIndex = end;
      end += inside[c].exec(text)[0].length;
      if (text[end] !== c) dead[c] = end;
    }
    const piece = m.index < dead[c] ? (unclosed ?? c) : closed(text.slice(m.index, end + 1));
    out += text.slice(last, m.index) + piece;
    last = open.lastIndex = m.index < dead[c] ? m.index + 1 : end + 1;
  }
  return out + text.slice(last);
}
// 閉じた引用符の塊を取り除く（閉じない引用符はそのまま残す）
const dropQuoted = (text) => replaceQuoted(text, () => '');
// words と同じ語分割。閉じない引用符は words でも語の区切りなので、先に空白にして、words が閉じない引用符を読み直さないようにする
const wordsOf = (seg) => words(replaceQuoted(seg, (q) => q, ' '));

// text の中で始まるヒアドキュメントの終端語（<< の出現順）
function heredocTags(text) {
  const bare = dropQuoted(text.replace(/(?<!<)<<(-?)\s*(['"])([A-Za-z_]\w*)\2/g, '<<$1$3'))
    // 語頭の # 以降はコメント。コメント内の << でヒアドキュメントは始まらない
    .replace(/(^|[\s;&|()])#.*$/, '$1');
  return [...bare.matchAll(/(?<!<)<<-?\s*([A-Za-z_]\w*)(?=[\s;&|<>]|$)/g)].map((m) => m[1]);
}

// bash は引用符の外の \ を外す（.\m.md は .m.md）。そう読んだ形を返す。空白や記号は引用符で囲み、区切りにしない
const asBash = (text) =>
  text.replace(new RegExp(ATOM, 'g'), (q) => {
    if (q[0] !== '\\') return q;
    if (/[\p{L}\p{N}_.:/-]/u.test(q[1])) return q[1];
    return q[1] === "'" ? `"'"` : `'${q[1]}'`;
  });

// ファイルを本文として読む gh のオプション（--input・--field は gh api）。-cF のように短いオプションを連結した形も読む
const FILE_OPT = /^(?:--body-file|--input|--field|-[A-Za-z]*?F)(.*)$/;
/**
 * オプションやリダイレクトの値 v から作る、ファイル名の候補。そのままの形・key=@m.md（gh api の -F）の m.md・後ろの閉じ括弧を外した形と、
 * シェルが語を終える記号（) & < >。; と | はセグメントの分割で除いてある）の手前まで
 */
const pathsOf = (v) =>
  [v, v.replace(/^[^=]*=@/, '')].flatMap((p) => [
    p,
    p.replace(/\)+$/, ''),
    p.replace(/[)&<>].*$/, ''),
  ]);
/**
 * gh のセグメントで、ファイルを本文として読むオプションの値を全部集める（- は標準入力）。gh が使う値を 1 つに決めず、次の両方を検査の対象にする。
 * - 語に分けた読み方: -F m.md・--body-file=m.md・-Fm.md・-F-。重複も、他のオプションの値になっている語も入る
 * - セグメントの文字列への正規表現の一致の全部（引用符の中の --body-file x も入る）
 * 値は pathsOf の候補を全部読む
 */
function optionFiles(seg) {
  const ws = wordsOf(seg);
  return [
    ...ws.flatMap((w, k) => {
      const m = w.match(FILE_OPT);
      return m ? [m[1] ? m[1].replace(/^=/, '') : ws[k + 1]] : [];
    }),
    // 先読みにして重なる一致も読む（"--field -F m.md" の m.md を、--field の値を読んだ続きで落とさない）
    ...[
      ...seg.matchAll(/(?:--body-file|--field|-[A-Za-z]*?F)(?=[\s=]+("[^"]+"|'[^']+'|\S+))/g),
    ].map((m) => m[1].replace(/^["']|["']$/g, '')),
  ].flatMap((v) => (v ? pathsOf(v) : []));
}
// /bin/cat・\cat・(cat・cat.exe もコマンド名で判定する
const READ_CMD = /^[({]?\\?(?:\S*[\\/])?(?:cat|get-content|gc|type)(?:\.exe)?$/i;
/**
 * seg の中で読まれるファイルの候補。cat などの引数（最初の cat などより後ろの、- で始まらない語の全部）と、< のリダイレクト先。
 * 引用符を外した語（空白を含むパス）と、引用符・括弧・$ ・` を空白にした語（"$(cat m.md)"・`cat m.md`・$(< m.md) の中）の両方で読む。
 * それぞれ、書かれたままと bash の読み方（asBash）で語に分ける
 */
function readFiles(seg) {
  const bare = (text) => text.replace(/["'`(){}$]/g, ' ');
  // bash は引用符の中の \ を残すので、引用符の塊を消してから外す。置換があると塊の区切りが bash とずれる（"$(cat "x" .\m.md)"）ので、
  // そのセグメントは何も消さない（'.\m.md' の \ も外して読み、多めに拒否する）
  const outer = SUBSTITUTION.test(seg)
    ? seg
    : seg.replace(new RegExp(ATOM, 'g'), (q) => (q[0] === '\\' ? q : ' '));
  return [
    wordsOf(seg),
    wordsOf(asBash(seg)),
    bare(seg).split(/\s+/),
    wordsOf(asBash(bare(outer))),
  ].flatMap((ws) => {
    // < file・<file・0<file（<< と <( は除く）
    const files = ws.flatMap((w, k) => {
      const m = w.match(/^\d*<(?![<(&])(.*)$/);
      return m ? [m[1] || ws[k + 1]] : [];
    });
    const c = ws.findIndex((w) => READ_CMD.test(w));
    if (c >= 0)
      files.push(
        ...ws
          .slice(c + 1)
          .filter((w) => !w.startsWith('-'))
          // (cat m.md) の閉じ括弧は引数から外す
          .map((w) => w.replace(/\)+$/, ''))
      );
    return files.flatMap((f) => (f ? pathsOf(f) : []));
  });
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
// gh pr create の値を取るオプションと値を取らないオプション（gh 2.92.0 の gh pr create --help の FLAGS と INHERITED FLAGS の全部）
const CREATE_VALUE_OPTS = [
  '-a',
  '--assignee',
  '-B',
  '--base',
  '-b',
  '--body',
  '-F',
  '--body-file',
  '-H',
  '--head',
  '-l',
  '--label',
  '-m',
  '--milestone',
  '-p',
  '--project',
  '--recover',
  '-r',
  '--reviewer',
  '-T',
  '--template',
  '-t',
  '--title',
  '-R',
  '--repo',
];
const CREATE_BOOL_OPTS = [
  '-d',
  '--draft',
  '--dry-run',
  '-e',
  '--editor',
  '-f',
  '--fill',
  '--fill-first',
  '--fill-verbose',
  '--no-maintainer-edit',
  '-w',
  '--web',
  '--help',
];
const CREATE_RULE =
  'PR の base は develop を明示する（--base develop）。main への PR は develop からのリリース PR（--base main --head develop）だけ。';
const CREATE_FORM = `gh pr create --base develop --title <タイトル> --body-file <ファイル> の形で実行する。${CREATE_RULE}`;
const REPO_REASON = `check-review は現在のリポジトリの PR を検査するので、マージのコマンドに別のリポジトリの指定（-R / --repo / GH_REPO / GH_HOST）を書けない。${MERGE_FORM}`;
/**
 * gh・pr・サブコマンドの間に書ける語の並び。オプション（- で始まる語）かリダイレクト（< > を含む語）と、続く値 1 語（値の前の = の語も含む）。
 * 値は - で始まらず < > を含まない語に限り、どの語も 1 通りにしか読めないようにする。
 * ponytail: 並びは 20 個まで。上限が無いと `gh -a` の繰り返しで長さの 2 乗の時間がかかる。超える形が実際に出たら上限を上げる
 */
const GH_SKIP = '(?:\\s+(?:-|(?!-)[^\\s<>]*[<>])\\S*(?:\\s+(?:=+\\s+)*[^\\s<>-][^\\s<>]*)?){0,20}';
// 語の文字の前の \ と ` は読み飛ばす（bash の p\r、PowerShell の p`r は pr として実行される）
const escaped = (w) => [...w].map((c) => `[\\\\\`]?${c}`).join('');
// gh pr <sub> の形。gh はパス付き・.exe 付きも、間にオプション・リダイレクトがある形も対象にする
const ghPr = (sub) =>
  new RegExp(
    `(?<!\\w)${escaped('gh')}(?:\\.exe)?${GH_SKIP}\\s+${escaped('pr')}${GH_SKIP}\\s+${escaped(sub)}\\b`,
    'gi'
  );
// 検査できる形のマージ・PR 作成。gh の前は環境変数の代入だけ
const clean = (sub) => new RegExp(`^(?:\\w+=\\S*\\s+)*gh\\s+pr\\s+${sub}(?=\\s|$)`);
const CLEAN_MERGE = clean('merge');
const CLEAN_CREATE = clean('create');
// git とサブコマンドの間のオプション。次の語を値に取るオプションは値ごと読む
const GIT_VALUE_OPTS =
  '(?:-[Cc]|--(?:git-dir|work-tree|namespace|super-prefix|attr-source|config-env))';
const GIT_OPTS = `(?:\\s+(?:${GIT_VALUE_OPTS}\\s+\\S+|(?!${GIT_VALUE_OPTS}\\s)-\\S+))*`;
// フォルダを移動するコマンド
const MOVE = 'cd|chdir|pushd|popd|sl|(?:set|push|pop)-location';
const CD = new RegExp(`(?:^|[\\s;&|(){}])(?:${MOVE})(?=[\\s;&|)}]|$)`, 'i');

// \ でエスケープした 1 文字と、閉じた引用符の塊。閉じない引用符は引用符として扱わない（複数行にまたがる引用符は行ごとに判定する）
const ATOM = '\\\\[^]|"(?:\\\\[^]|[^"\\\\])*"|\'[^\']*\'';
// text を、引用符・エスケープの外にある区切り sep（キャプチャなしの正規表現）で分ける。戻り値は [文字列, 区切り, 文字列, ...]
function splitOutside(text, sep, atom = ATOM) {
  const parts = [];
  let last = 0;
  for (const m of text.matchAll(new RegExp(`${atom}|(${sep})`, 'g'))) {
    if (m[1] === undefined) continue;
    parts.push(text.slice(last, m.index), m[1]);
    last = m.index + m[1].length;
  }
  parts.push(text.slice(last));
  return parts;
}

/**
 * 行継続（行末の \ + 改行。\ は奇数個）を連結したコマンド。bash は \ と改行を取り除いて次の行とつなぐ。ヒアドキュメントの本文の中は連結しない。
 * PowerShell は行末の \ で行をつながないので、連結しない読み方（1 行ずつ）と連結した読み方の両方を判定し、どちらかが拒否すれば拒否する
 * ponytail: 単一引用符の中の行末の \（bash はつながない）も連結する。連結した読み方は足すだけなので、拒否が増える側にしか働かない
 */
function joinContinued(cmd) {
  const out = [];
  const pending = [];
  const src = cmd.split('\n');
  const continued = (line) => {
    let k = line.length;
    while (k > 0 && line[k - 1] === '\\') k--;
    return (line.length - k) % 2 === 1;
  };
  for (let n = 0; n < src.length; n++) {
    let line = src[n];
    if (pending.length) {
      if (line.trim() === pending[0]) pending.shift();
    } else {
      // つないだ行は最後に 1 回だけ連結する（処理時間を長さに比例させる）
      const head = [];
      while (n + 1 < src.length && continued(line)) {
        head.push(line.slice(0, -1));
        line = src[++n];
      }
      if (head.length) line = head.join('') + line;
      pending.push(...heredocTags(line));
    }
    out.push(line);
  }
  return out.join('\n');
}
/**
 * 引用符の範囲を、bash と PowerShell のどちらでも同じに読めるコマンドか。次のどれかがあると読み方が食い違いうる。
 * - 単一引用符の外の \ と `（片方のシェルだけでエスケープになる）・$(（中で引用符が入れ子になる）・<#（PowerShell のコメント）
 * - 単一引用符の塊の直前の $（bash の $'...' は中の \' で閉じない。PowerShell は $ の後ろを普通の '...' と読む）
 * - Unicode の引用符（PowerShell は引用符として読む）・here-string の開始（次の行以降の終端行の引用符が対にならない）
 * - 閉じない引用符（複数行にまたがる引用符。次の行の引用符の範囲が逆になる）
 * ponytail: どちらのシェルのコマンドかを見ない。\ を含む PowerShell のパスや、" " の中に \ を書いた検索パターンがあると false になる。
 * 誤拒否が問題になったら、hook の入力の tool_name でシェルごとに読み分ける
 */
function isPlain(line) {
  const outside = line.replace(new RegExp(ATOM, 'g'), (q) => (q[0] === "'" ? '' : q));
  return (
    !/[\\`]|\$\(|<#/.test(outside) &&
    !/[\u2018-\u201f]|@["']\s*$/.test(line) &&
    // 単一引用符の塊を ' に、他の塊を空にして、塊の直前の $ を探す（"..." の中の $' は対象外）
    !/\$'/.test(line.replace(new RegExp(ATOM, 'g'), (q) => (q[0] === "'" ? "'" : ''))) &&
    !/["']/.test(line.replace(new RegExp(ATOM, 'g'), ''))
  );
}
// コマンド名 names のどれかで始まるセグメント（前の環境変数の代入は読み飛ばす）
const startsWith = (names) =>
  new RegExp(`^(?:\\w+=\\S*\\s+)*(?:${names})(?:\\.exe)?(?=\\s|$)`, 'i');
// 引数の文字列を実行しない、検索・表示のコマンド。
// ponytail: 表で決める。表に無いコマンド（git commit -m など）の引用符の中の形は、今までどおり形があるとみなす。誤拒否が問題になったコマンドを足す
const DATA = 'rg|grep|egrep|fgrep|findstr|echo|printf|select-string|sls|write-host|write-output';
const DATA_CMD = startsWith(DATA);
// 標準入力を実行しないコマンド（検索・表示のコマンドと同じコマンドに書いてよいコマンド）。less・more は LESSOPEN の指定で標準入力をコマンドに渡すので入れない
const FILTER_CMD = startsWith(
  `${DATA}|head|tail|wc|sort|uniq|cut|cat|tee|select-object|measure-object|out-string|out-host`
);
const MOVE_CMD = startsWith(MOVE);
// 表のコマンドのうち、オプションで引数・標準入力を実行するもの。printf -v は変数名の添字の $( ) を実行し、
// sort --compress-program（GNU の長いオプションは先頭部分で指定できるので --c で始まるもの全部）は標準入力を別のプログラムに渡す
const SELF_EXEC = [
  [startsWith('printf'), /\s-v/],
  [startsWith('sort'), /\s--c/i],
];
// コマンド名の表 cmd のコマンドで始まり、引数の中でも別のコマンドを起動しないセグメントか。
// 括弧・波括弧（$( )・<( )・>( )・スクリプトブロック）と &（リダイレクトの 2>&1・&> 以外）が無いこと
function inert(seg, cmd) {
  const blank = views(seg)[1];
  return cmd.test(seg) && !/[(){}]/.test(blank) && !/&/.test(blank.replace(/\d*>&\d|&>/g, ''));
}
/**
 * コマンドの形の判定に使う、セグメントの 2 つの読み方。どちらかに形があれば、その形があるとみなす（拒否側に倒す）。
 * [0] は引用符を外して中身を出したもの（bash -c "..." や Start-Process の引数のように、引用符の中が実行される形を見つける）。
 * [1] は引用符の塊を '' に置き換えたもの（空白を含む値を 1 語として読む）。
 * hide が true（引用符の中身が実行されないセグメント）なら、[0] でも中身を出さない。
 */
function views(seg, hide = false) {
  const view = (open) =>
    seg.replace(new RegExp(ATOM, 'g'), (q) => (q[0] === '\\' ? q : open ? q.slice(1, -1) : "''"));
  return [view(!hide), view(false)];
}

/**
 * ヒアドキュメントの本文を外せる（本文がコマンドにならないと分かる）コマンド。標準入力も、書いたファイルも実行しない。
 * 検索・表示のコマンドと git push / fetch は、オプションで別のコマンドを起動できるので入れない。gh は alias・extension が本文を実行できるので、サブコマンドを限る。
 * コマンド名の後ろは空白か行末だけ（PowerShell は cat<<EOF・x=<<EOF を 1 つのコマンド名と読み、構文エラーにせず次の行を実行する）。
 * 環境変数の代入が前にある形は含めない（後段が実行するコマンドを差し替えられる）。
 * ponytail: 表で決める。表に無いコマンドと並べると本文も判定する（本文が無害なら通る）。誤拒否が問題になったら、実行しないと確かめたコマンドを足す
 */
const KEEPS_DATA = new RegExp(
  `^(?:(?:cat|echo|${MOVE}|ls|mkdir|rm` +
    '|gh\\s+(?:pr|issue|release|api)' +
    "|git(?:\\s+-C\\s+(?:''|[^\\s']+))?\\s+(?:add|commit|status|log|diff|show|switch|checkout)" +
    '|node\\s+scripts/agent/(?:file-issue|post-review|publish-report)\\.mjs' +
    ')(?=\\s|$))',
  'i'
);
// --body "$(cat <<'EOF' 〜 )" の形（本文を外した後）。値になるだけで実行されない
const CAT_VALUE = /"\$\(cat <<-?[ \t]*(['"]?)\w+\1[ \t]*\n[ \t]*\)"/g;
// 引用符なしの終端語の本文で、bash が実行するコマンド置換（$( )・` `・${ cmd; }）
const SUBSTITUTION = /\$\(|`|\$\{[\s|]/;

// エスケープした文字と直後の #、引用符の塊、語の先頭の # 以降のコメント。左から順に読むので、コメント内の引用符は次の行と対にならない。
// 語の区切りに \s は使わない（NBSP などは bash の語の区切りではないので、後ろの # はコメントにならない）
const ATOM_OR_COMMENT = new RegExp(`\\\\[^]#*|${ATOM}|(?<![^ \\t\\n;&|()])#[^\\n]*`, 'g');

/**
 * 本文を除いたコマンド code の全部が、本文を実行しないと分かる形か。1 つでも分からなければ false。
 * --% とコメントを消した後も残る # は分からない形（PowerShell は <# #>・{}# の後ろの << を演算子と読まず、次の行を実行する）
 */
function keepsData(code) {
  const text = code
    .replace(ATOM_OR_COMMENT, (q) => (q[0] === '#' ? '' : q))
    .replace(CAT_VALUE, "'<cat>'")
    .replace(/\d*>&\d|&>/g, ' ');
  const exposed = text.replace(new RegExp(ATOM, 'g'), (q) => (q[0] === "'" ? "''" : q));
  const bare = text.replace(new RegExp(ATOM, 'g'), '');
  // 二重引用符の中も含む置換と bash の $'...'、引用符の外の括弧（サブシェル・関数定義・プロセス置換）、閉じない引用符、
  // 語に続く <<（PowerShell はコマンド名や引数の一部と読む）、--% と残った #
  if (/\$\(|`|\$''/.test(exposed) || /["'()#]|--%|[^\s<]<</.test(bare)) return false;
  return splitOutside(text, '&&|\\|\\||[;|&\\n]').every((part, k) => {
    const seg = part.trim();
    if (k % 2 || !seg) return true;
    return KEEPS_DATA.test(views(seg)[1]);
  });
}

// line で始まる tag の本文が、終端語が引用符なしで置換を持つか。bash はその置換を実行する（行末の \ は次の行とつないで読む）
const substitutes = (line, tag, body) =>
  new RegExp(`(?<!<)<<-?\\s*${tag}(?!\\w)`).test(line) &&
  SUBSTITUTION.test(body.replace(/\\\n/g, ''));

// cmd のヒアドキュメントの本文のうち、コマンドとして判定するもの
function runnableBodies(cmd) {
  const ls = stripHeredocs(cmd);
  if (!ls.some(({ bodies }) => bodies.length)) return [];
  const safe = keepsData(ls.map((l) => l.line).join('\n'));
  return ls.flatMap(({ line, bodies }) => {
    const tags = heredocTags(line);
    return bodies.filter((body, i) => !safe || substitutes(line, tags[i], body));
  });
}

/**
 * cmd の本文のうち、置換を bash が実行するもの。中の引用符や << は字面のままなので、本文をそのままコマンドとして読むと置換を見落とす。
 * 終端行は bash と同じに読む（字下げした終端語で本文を早く終えると、続きを引用符付きの本文と読んで見落とす）
 */
const expandedBodies = (cmd) =>
  stripHeredocs(cmd, true).flatMap(({ line, bodies }) => {
    const tags = heredocTags(line);
    return bodies.filter((body, i) => substitutes(line, tags[i], body));
  });

// 判定する読み方。コマンド全体と、その中でコマンドになりうるヒアドキュメントの本文（入れ子も）。それぞれ行継続を連結した読み方を足す。
// Set は反復中に足した要素も回る。置換を実行する本文は << を外した読み方も足す。
const readingSet = new Set(
  // PowerShell は U+0085 も空白として読むが JavaScript の \s は含まないので、空白にした読み方も足す
  [command, command.replace(/\u0085/g, ' ')].flatMap((c) => [c, joinContinued(c)])
);
// 先頭の base 個が元のコマンド、後ろが本文の読み方。本文の読み方は引用符の中身を隠さない
const base = readingSet.size;
for (const r of readingSet) {
  for (const body of runnableBodies(r)) readingSet.add(body).add(joinContinued(body));
  for (const body of expandedBodies(r)) {
    const open = body.replace(/<</g, '  ');
    readingSet.add(open).add(joinContinued(open));
  }
}
const readings = [...readingSet];
const lineSets = readings.map((r) => stripHeredocs(r));
const lines = lineSets.slice(0, base).flat();
const plain = lines.every(({ line }) => isPlain(line));

// -R / --repo だけの並び（個数の上限なし）。値が同じ語にある形と、= だけの語をはさんで次の語が値になる形（値は無くてもよい）
// どの語も 1 通りにしか読めない形に分け、繰り返しても後戻りが増えないようにする
const REPO_OPTS =
  '(?:\\s+(?:-R|--repo)(?:=*[^\\s=]\\S*|=*(?:\\s+=+)*(?!\\S)(?:\\s+(?!-R|--repo|=+(?!\\S))\\S+)?))+';

/**
 * 引用符の塊（そのまま残す）か、語の先頭から始まるリダイレクト。外すのは、bash と PowerShell が同じ範囲をリダイレクトと読む形
 * （PowerShell が構文エラーにして何も実行しない形を含む）だけ。残りは外さず、ghArgs の「リダイレクトを判定できない」で拒否する。
 * - 入力（[n]< << <<- <<< <> <&）: PowerShell は構文エラー
 * - 出力（> >>）: 前の数字は 1〜6 の 1 桁まで（PowerShell は他の数字と前置の & をリダイレクトの一部と読まない）
 * - fd の複製（[n]>&m・>&-）: 2>&1 以外は PowerShell では構文エラー
 * 先は 1 語で、語の終わりまで（>- の先は -）。& と括弧を含まず（>x& は両シェルでバックグラウンド実行の区切り）、
 * 引用符の塊で始まるならその塊だけ（PowerShell は >'x'--admin の --admin を別の引数と読む）
 */
const REDIRECT_TO = `(?:${QUOTED.source}|[^\\s"'<>&(){}](?:${QUOTED.source}|[^\\s"'<>&(){}])*)(?!\\S)`;
const REDIRECT = new RegExp(
  `(${QUOTED.source})|(?<!\\S)(?:(?:\\d*<[<>]*&?|[1-6]?>>?)\\s*${REDIRECT_TO}|[1-6]?>&[\\d-](?!\\S))`,
  'g'
);

/**
 * gh pr <sub> の引数。targets は位置引数（オプションとその値を除いた語）、opts は値を取らないオプションの一覧（値の中の文字列は含まない）、
 * values は値を取るオプションの [名前, 値] の一覧（書いた順。重複もそのまま入る）、bare は引数からリダイレクトと引用符の塊を除いた文字列。
 * 知らないオプションなど確実に判定できない形は、別の PR を検査したりオプションを見落としたりしないよう拒否する。
 * リダイレクト・ヒアドキュメント（2>&1・<<EOF・<file・< file・>"a b"）は、演算子が引用符の外にあり語の先頭から始まるものだけ、先の語ごと引数から外す。
 * 引用符の中の < >（"<"・"<x"・'2>x'）は gh の引数として読む。
 * ponytail: 引用符だけ扱う簡易な語分割。変数展開は解釈しない。語の途中から始まるリダイレクト（a>b・"2">x・<a>b）と先の無いリダイレクト、
 * 片方のシェルでだけリダイレクトになる形（&>x・7>x・>'x'y）は拒否する。
 * gh に新しいオプションが増えたら拒否される（その時に表へ足す）。誤拒否が問題になったら字句解析にする
 */
function ghArgs(seg, sub, valueOpts, boolOpts, form, loose = false) {
  // 引用符が残る = 引用符が行をまたいでいる。\ と ` が残る = エスケープか、次の行へ続く引数がある。引用符の中の ; | && || も今までどおり拒否する。
  // loose（PR 作成）では、呼び出し側が確かめた \（SAFE_ESC）と、引用符の中の ; | && || を通す
  if (
    (loose ? /["'`]/ : /["'\\`]/).test(seg.replace(QUOTED, '')) ||
    (!loose && (seg.match(QUOTED) ?? []).some((q) => /&&|\|\||[;|]/.test(q)))
  )
    deny(
      `gh pr ${sub} の引数の範囲を判定できない。引用符の外に \\ と \` を、値に ; | & 改行を含めず、${form}`
    );
  const args = seg.replace(REDIRECT, (m, quoted) => quoted ?? ' ');
  const bare = args.replace(QUOTED, '');
  if (/[<>]/.test(bare))
    deny(`gh pr ${sub} のリダイレクトを判定できない。リダイレクトは語の先頭から書き、${form}`);
  // PowerShell が bash より多くの語に分ける形（pwsh 7.6.11 と bash 5.3.15 で、引数を表示するコマンドに置き換えて確かめた）。
  // 閉じる引用符の直後の文字（"a"--admin は a と --admin の 2 語）と、- 1 つで始まる語の中の .（-t=a.b は -t=a と .b の 2 語）
  if (/\0\S|(?<!\S)-(?!-)\S+\./.test(args.replace(QUOTED, '\0')))
    deny(
      `gh pr ${sub} の引数の範囲を判定できない。閉じる引用符の直後に文字を続けず、- 1 つで始まる語に . を含めず（値は空白で分けて引用符で囲む）、${form}`
    );
  const ws = words(args);
  const start = ws.findIndex((w, i) => w === sub && ws[i - 1] === 'pr' && ws[i - 2] === 'gh');
  if (start < 0) deny(`gh pr ${sub} の形を判定できない。${form}`);
  const targets = [];
  const opts = [];
  const values = [];
  for (let i = start + 1; i < ws.length; i++) {
    const w = ws[i];
    if (w === '--') {
      targets.push(...ws.slice(i + 1));
      break;
    }
    if (!w.startsWith('-') || w === '-') {
      targets.push(w);
      continue;
    }
    const name = w.startsWith('--') ? w.split('=')[0] : w.slice(0, 2);
    if (valueOpts.includes(name)) {
      // --opt=value・-Xvalue・-X=value は値が同じ語に入っている。それ以外は次の語が値
      values.push([name, w === name ? ws[++i] : w.slice(name.length).replace(/^=/, '')]);
    } else if (boolOpts.includes(w)) {
      opts.push(w);
    } else if (name === '-R' || name === '--repo') {
      // 表に -R / --repo が無いサブコマンド（マージ）
      deny(REPO_REASON);
    } else {
      // --squash=false や -dm（連結）もここで拒否する
      deny(`gh pr ${sub} の引数 ${w} を判定できない。${form}`);
    }
  }
  return { targets, opts, values, bare };
}
// gh pr merge の引数。pr は PR 指定で、無ければ null（= 現在のブランチの PR）。2 つ目の位置引数は拒否する
function mergeArgs(seg) {
  const { targets, opts } = ghArgs(seg, 'merge', MERGE_VALUE_OPTS, MERGE_BOOL_OPTS, MERGE_FORM);
  if (targets.length > 1) deny(`gh pr merge の引数 ${targets[1]} を判定できない。${MERGE_FORM}`);
  return { pr: targets[0] ?? null, opts };
}

/**
 * && || ; | 改行 で分割して1コマンドずつ判定する（閉じた引用符の中の && || ; | では分割しない）。各セグメントには、そのセグメントの << で始まったヒアドキュメントの本文
 * （行頭のセグメントには直前に閉じた here-string の本文も）と、直前の区切りがパイプか（piped。行末の | は次の行へつながる）を持たせる。
 * 閉じない引用符の中の区切りで << の数が行全体と合わないときは、行の本文をすべてのセグメントに持たせる（拒否側に倒す）
 */
function toSegments(lines, atom) {
  const segments = [];
  let piped = false;
  for (const { line, bodies, lead } of lines) {
    const parts = splitOutside(line, '&&|\\|\\||[;|]', atom);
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
  return segments;
}
// 読み方ごとに分ける（パイプのつながりを読み方の間でまたがない）
const segments = lineSets.flatMap((ls, i) =>
  toSegments(ls).map((s) => ({ ...s, inBody: i >= base }))
);

/**
 * 引用符の中身がどこでも実行されないコマンドか（元のコマンドで 1 回求める）。次の 3 つをすべて満たすときだけ true。
 * 本文の読み方は入れない（無害な本文の行や置換で、本文の外の検索語まで判定してしまう）。
 * 1. どのセグメントも、標準入力を実行しないコマンドかフォルダの移動で、inert を満たす
 *    （表示した文字列を実行する側 = eval・iex・$x・trap・代入・シェルの起動を、パイプの先にも前後のセグメントにも書けない）
 * 2. 単一引用符の外に、$? 以外の変数の展開が無い（$ の次が ? " 空白 | ) 行末のどれか。"merge$" と echo $? は通す）。
 *    前のコマンドの文字列やオプションが変数（$_・${x:=...}・$x[0]）から引数に入る形を除く
 * 3. SELF_EXEC のオプションが、引用符を外した読み方でも無い（"-v"・-"v" もオプションとして読まれる）
 * ponytail: 形の列挙ではなく条件で決める。表に無いコマンドと並べた検索（rg ... ; git status）と、変数の展開がある検索（rg ... $HOME/docs）は、
 * 今までどおり引用符の中の形があるとみなす（検索を別のコマンドに分ければ通る）。誤拒否が問題になったら、
 * 引数も標準入力も実行しないと確かめたコマンドを表に足す（引数を実行するオプションがあれば SELF_EXEC にも足す）。
 * ファイルに保存して表のコマンドで実行する形（> g.sh ; rg --pre sh x g.sh）は見ない
 * also は、条件 1 の表に足すコマンド（PR 作成の検査だけで使う）
 */
function quietOf(lines, segments, plain, also = []) {
  return (
    plain &&
    segments.every((s) => [FILTER_CMD, MOVE_CMD, ...also].some((cmd) => inert(s.seg, cmd))) &&
    lines.every(
      ({ line }) =>
        !/\$(?![?"\s|)]|$)/.test(
          line.replace(new RegExp(ATOM, 'g'), (q) => (q[0] === "'" ? '' : q))
        )
    ) &&
    !segments.some((s) =>
      SELF_EXEC.some(([cmd, option]) => cmd.test(s.seg) && option.test(views(s.seg)[0]))
    )
  );
}
const quiet = quietOf(
  lines,
  segments.filter((s) => !s.inBody),
  plain
);

// PR 作成の検査で通す \。次が文字・数字・_ . のもの（C:\a\b.md）。bash は \ を外し、PowerShell は \ をそのまま読むが、
// どちらも語の数と引用符の範囲は変わらない（値の文字だけが変わる）
const SAFE_ESC = /\\(?=[\p{L}\p{N}_.])/gu;
/**
 * --body "$(cat <<'EOF' 〜 EOF 〜 )" の形の値。終端語を単一引用符で囲んだ形だけ（本文は展開されない）。
 * 本文に終端語で始まる行（前の空白・タブは除く）が無く、終端語だけの行の次が )" で始まること。
 * bash 5.3 は $( ) の中で、EOF) や後ろに空白のある EOF の行でも本文を終える（実測）ので、終端語で始まる行は本文と認めない。
 * bash は本文を 1 語の値にし、PowerShell は < を構文エラーにして何も実行しない
 */
const HEREDOC_VALUE = /"\$\(cat <<'([A-Za-z_]\w*)'\n(?:(?![ \t]*\1)[^\n]*\n)*\1\n\)"/y;
// x=$(gh pr create ...) の $( から ) まで。中は 1 行で、引用符の外に括弧・$・\ ・` ・# ・< が無く、二重引用符の中に $ ・\ ・` が無いこと。
// < を認めないのは、) を外した後の <<EOF がヒアドキュメントの開始に読め、PowerShell が実行する次の行が検査から外れるため
const CAPTURED =
  /\$\((gh\s+pr\s+create\s(?:'[^'\n]*'|"[^"\n\\$`]*"|[^()$'"\n\\`#<])*)\)(?=[ \t]*(?:[;&|\n]|$))/y;
/**
 * 引用符の中身を実行しないコマンド（PR 作成の検査だけで、検索・表示のコマンドと同じに扱う）。
 * git の前に環境変数の代入（GIT_EDITOR など）やオプション（-c）がある形は含めない。
 * ponytail: 表で決める。gh pr comment --body "..." など表に無いコマンドは今までどおり拒否する。
 * 誤拒否が問題になったら、引数を実行しないと確かめたコマンドを足す
 */
const MESSAGE_CMD = /^git\s+(?:add|commit)(?=\s|$)/;
/**
 * 引数も標準入力も実行せず、変数にも保存しないコマンド（PR 作成の検査だけで、MESSAGE_CMD や検索・表示のコマンドと同じコマンドに書いてよい）。
 * このセグメント自身の引用符の中身は隠さない。
 * git push は入れない（--receive-pack / --exec の値と ext:: の URL をシェルに渡して実行するので、並べたコミットのメッセージを読み出して実行できる）
 */
const LOOK_CMD = /^(?:git\s+(?:status|log)|ls)(?=\s|$)/;
// 値が引用符の塊と記号の少ない文字だけの代入（t="..."）。コマンドを起動しない
const ASSIGN = new RegExp(`^\\w+=(?:${QUOTED.source}|[\\w./:=,@%+-])*$`);
const CREATE_BODY =
  '本文は --body-file <ファイル> か --body "$(cat <<\'EOF\' 〜 EOF 〜 )" の形（終端語は単一引用符で囲む）で渡す。';

/**
 * PR 作成の検査のために、コマンドを 1 行ずつ読める形に直す。直せない形はコマンドをそのまま返す（そのまま検査して拒否側に倒す）。
 * - 閉じた引用符の中の改行は空白にする（複数行の --body "..."。bash も PowerShell も 1 語の値として読む）
 * - HEREDOC_VALUE は空の値 '' にする
 * - 行・セグメントの先頭の x=$(gh pr create ...) は、中のコマンドにする（bash は中を実行する。PowerShell はその行の全体を 1 つのコマンド名と読み、その行では何も起動しない。次の行は実行するので、次の行も検査する）
 * 引用符の範囲を bash と PowerShell が同じに読める文字だけでできていること。次のどれかがあれば直さない:
 * 引用符の外の ` # % << $( ${ $' $" @' @"、SAFE_ESC 以外の \、二重引用符の中の ` $( ${、閉じない引用符、Unicode の引用符
 * （# はコメント、% は PowerShell の --%。どちらも、後ろの引用符を片方のシェルだけが引用符として読まない）
 */
function createView(cmd) {
  if (/[\u2018-\u201f]/.test(cmd)) return cmd;
  const at = (re, i) => {
    re.lastIndex = i;
    return re.exec(cmd);
  };
  // 読み替えた後の断片。引用符・エスケープの外の文字は 1 文字ずつ入れる。
  // 処理時間を入力の長さに比例させるため、つないだ文字列を途中で読み直さない（1 つにつなぐのは最後の 1 回だけ）
  const out = [];
  for (let i = 0; i < cmd.length;) {
    let m;
    if (cmd[i] === "'") {
      if (!(m = at(/'[^']*'/y, i))) return cmd;
      out.push(m[0].replace(/\n/g, ' '));
    } else if (cmd[i] === '"') {
      if ((m = at(HEREDOC_VALUE, i))) {
        // 空白か = の直後だけ。-b"$(...)" は、本文が空だと bash が -b だけの語にして次の語を値に取る
        if (i > 0 && !/[\s=]/.test(cmd[i - 1])) return cmd;
        out.push("''");
      } else if ((m = at(/"[^"]*"/y, i)) && !/`|\$[({]|\\(?![\p{L}\p{N}_.])/u.test(m[0]))
        out.push(m[0].replace(/\n/g, ' '));
      else return cmd;
    } else if (cmd.startsWith('$(', i)) {
      // 直前が、行・セグメントの先頭の x= であること。$( から前へ読む（= ・名前・空白とタブ・先頭か ; & | 改行）。
      // 名前と空白は引用符の外の文字なので、out の末尾にも同じ文字が 1 文字ずつ入っている
      let from = i - 1;
      while (from > 0 && /\w/.test(cmd[from - 1])) from--;
      let head = from;
      while (head > 0 && (cmd[head - 1] === ' ' || cmd[head - 1] === '\t')) head--;
      if (cmd[i - 1] !== '=' || from === i - 1 || (head > 0 && !';&|\n'.includes(cmd[head - 1])))
        return cmd;
      if (!(m = at(CAPTURED, i))) return cmd;
      // 名前と = を外して、中のコマンドを入れる
      out.length -= i - from;
      out.push(m[1]);
    } else if (at(/[`#%]|\\(?![\p{L}\p{N}_.])|\$[{'"]|@['"]|<</uy, i)) {
      return cmd;
    } else {
      out.push(cmd[i++]);
      continue;
    }
    i += m[0].length;
  }
  return out.join('');
}

/**
 * gh pr create を語に分けて検査する。base は develop、または main（head が develop のとき）だけ。
 * 語に分けて読むのは、bash と PowerShell が同じ語に分けるコマンドだけ。それ以外は拒否する。
 * 通す形は、偽の gh（引数を記録するだけ）で bash 5.3.15 と pwsh 7.6.11 から実行し、両方の引数の base / head が検査した値と同じことを確かめた
 * ponytail: 確かめたのは pwsh 7.3 以降の既定の引数の渡し方だけ。PowerShell 5.1 と $PSNativeCommandArgumentPassing = 'Legacy' では、
 * 空の値（""・空の "$name"）が引数から消えて次の語が値になる。その環境で使うことになったら、空になりうる値を拒否する
 */
function checkCreate(command, i) {
  const flat = createView(command);
  const ls = stripHeredocs(flat);
  const segs = toSegments(ls);
  const readable = ls.every(({ line }) => isPlain(line.replace(SAFE_ESC, '')));
  // HEREDOC_VALUE を '' に読み替えたコマンドでは、引用符の中身を隠さない（値が sort の --compress-program= のようなオプションでも '' に見える）
  const calm =
    i < base &&
    !(flat !== command && command.includes('"$(cat <<')) &&
    quietOf(
      ls,
      segs,
      ls.every(({ line }) => isPlain(line)),
      [MESSAGE_CMD, LOOK_CMD]
    );
  // "$name" と並べられないセグメント（1 回だけ求める）
  let rest;
  for (const { seg } of segs) {
    // 引用符の中身を隠すのは、検索・表示のコマンドと MESSAGE_CMD のセグメントだけ
    const hide = calm && (inert(seg, DATA_CMD) || inert(seg, MESSAGE_CMD));
    if (!views(seg, hide).some((v) => ghPr('create').test(v))) continue;
    // 二重引用符の中の $ は、bash が "$@"・"${a[@]}" を要素の数だけの語に分ける（PowerShell は 1 語）。通すのは、展開されない $（次が空白・" . ,）と $1 と $name だけ。
    // 行末の "$@" は下の readable も false にする（@" の並び）ので、理由が分かるよう先に見る。"$( )" は見ない（readable が false になり、下のメッセージが本文の渡し方を示す）
    if ((seg.match(QUOTED) ?? []).some((q) => q[0] === '"' && /\$(?![\w\s".,(])/.test(q)))
      deny(
        `gh pr create の引数を判定できない。二重引用符の中に書ける $ は、文字としての $（次が空白・. , か引用符の終わり）と "$name"・"$1" だけ（$ を含む値は単一引用符で囲む）。${CREATE_FORM}`
      );
    // x=$( ) の中の <（CAPTURED が認めず、読み替えていない）
    if (!readable && /=\$\(gh\s[^()\n]*</.test(flat))
      deny(
        `gh pr create の x=$( ) の中に < を書けない（入力のリダイレクト・ヒアドキュメントは、) を外して読むと次の行が検査から外れる）。本文は --body-file <ファイル> で渡す。${CREATE_FORM}`
      );
    if (!readable)
      deny(
        `gh pr create の引用符の範囲を判定できない。\` と、パスの区切り以外の \\（行末の \\・\\" など）を書かず、1 行で書く。${CREATE_BODY}` +
          `$( ) は x=$(gh pr create ...) と上の --body の形だけ。${CREATE_FORM}`
      );
    if (!CLEAN_CREATE.test(seg))
      deny(
        `gh pr create の形を判定できない。行・セグメントの先頭から gh pr create と書く（括弧・bash -c・gh.exe は使えない。-R は gh pr create -R <リポジトリ> の位置に書く）。${CREATE_FORM}` +
          '別のコマンドの引用符の中に gh pr create と書いた形も拒否する。通すのは、同じコマンドの他の部分が git add / git commit と git status / git log / ls、検索・表示、cd だけで、変数の展開が無いとき（git push など他のコマンドは別のコマンドに分けるか、メッセージをファイルから渡す: git commit -F・--body-file）。'
      );
    // 複数行の --body "..." の 2 行目以降は、下の本文の検査（1 行ずつ）からは gh の引数に見えない。ここで値の全体を見る
    if (MARKER.test(seg))
      deny('review マーカーを直接書くことは禁止。レビュー結果は post-review.mjs で投稿する。');
    for (const { 0: q, index } of seg.matchAll(QUOTED)) {
      if (q[0] !== '"') continue;
      // 展開は空になりうる。-t"$t" は、空だと -t だけの語になって次の語を値に取る（--title "$t"・--title="$t" は空でも 1 語の値）
      if (/\$\w/.test(q) && index > 0 && !/[\s=]/.test(seg[index - 1]))
        deny(
          `gh pr create の引数を判定できない。"$name" は空白か = の直後に書く（-t"$t" ではなく --title "$t"）。${CREATE_FORM}`
        );
      // "$name" は、name が配列への名前参照（declare -n）だと bash が語を増やす。名前参照を作れないコマンド（代入と、検索・表示・フォルダの移動）としか並べられない
      if (/\$[A-Za-z_]/.test(q)) {
        rest ??= new Set(
          segs
            .map((s) => s.seg)
            .filter((x) => !(ASSIGN.test(x) || inert(x, FILTER_CMD) || inert(x, MOVE_CMD)))
        );
        // 残ってよいのは、この PR 作成のセグメント（と同じ文字列のセグメント）だけ
        if (rest.size > (rest.has(seg) ? 1 : 0))
          deny(
            `gh pr create の引数を判定できない。"$name" を使うときは、同じコマンドに書けるのは代入（name='値'）と検索・表示のコマンドだけ（値を直接書くか、単一引用符で囲む）。${CREATE_FORM}`
          );
      }
    }
    const { targets, values, bare } = ghArgs(
      seg,
      'create',
      CREATE_VALUE_OPTS,
      CREATE_BOOL_OPTS,
      CREATE_FORM,
      true
    );
    // 引用符の外は、文字・数字と _ . / : = - と空白・タブ、SAFE_ESC の \、文字・数字にはさまれた , # だけ。
    // 展開（$ * ~ { }）・語頭の #（コメント）・括弧・@（PowerShell は @me を展開して引数を消す）・Unicode の空白や記号は、シェルごとに語の数や範囲が変わりうる
    const outside = bare
      .replace(SAFE_ESC, '')
      .replace(/(?<=[\p{L}\p{N}_])[,#](?=[\p{L}\p{N}_])/gu, '');
    if (!/^[\p{L}\p{N}_./:= \t-]*$/u.test(outside))
      deny(
        `gh pr create の引数を判定できない。引用符の外に書けるのは文字・数字と _ . / : = - だけ（$t は "$t"、@me は "@me"、#1 を含む値は "..." のように引用符で囲む）。${CREATE_FORM}`
      );
    // gh pr create は位置引数を取らない
    if (targets.length) deny(`gh pr create の引数 ${targets[0]} を判定できない。${CREATE_FORM}`);
    const of = (...names) => values.filter(([n]) => names.includes(n)).map(([, v]) => v);
    const base = of('-B', '--base');
    const head = of('-H', '--head');
    // gh は重複したオプションの最後の値を使う。どの値を検査するかを決めず、重複そのものを拒否する
    if (base.length > 1 || head.length > 1) deny(`--base / --head は 1 回だけ書く。${CREATE_FORM}`);
    // 値は develop・main との完全一致で読む（引用符の中の $ や \ を含む値は一致しない）
    if (!(base[0] === 'develop' || (base[0] === 'main' && head[0] === 'develop')))
      deny(`${CREATE_RULE}base / head の値は展開・置換を使わず、そのまま書く。`);
  }
}
readings.forEach(checkCreate);

// PowerShell の引用符の読み方（エスケープは ` で、\ はただの文字）
const PS_ATOM = '`[^]|"(?:`[^]|[^"`])*"|\'[^\']*\'';

// ls の行のうち、引用符の中の改行でつながる行を 1 行にして、コメントを除いてからセグメントに分ける
function quotedSegments(ls, atom) {
  const comment = new RegExp(`${atom}|(?<![^ \\t\\n;&|()])#[^\\n]*`, 'g');
  const text = ls
    .map((l) => l.line)
    .join('\n')
    .replace(comment, (q) => (q[0] === '#' ? '' : q));
  let n = 0;
  const entries = splitOutside(text, '\\n', atom)
    .filter((_, k) => !(k % 2))
    .map((line) => {
      const own = ls.slice(n, (n += line.split('\n').length));
      return { line, bodies: own.flatMap((l) => l.bodies), lead: own.map((l) => l.lead).join('') };
    });
  return toSegments(entries, atom);
}

// 本文を送る gh のコマンド。引用符の中に書いただけの文（git commit -m など）は除く
const POSTS = new RegExp(
  `(?<!\\w)gh(?:\\.exe)?${GH_SKIP}\\s+(?:(?:pr|issue)${GH_SKIP}\\s+(?:comment|create|new|edit|review|close|reopen|merge)(?![\\w-])` +
    '|api(?=\\s(?:[^]*?\\s)?(?:-[A-Za-z]*[fF]|--(?:raw-)?field|--input)))',
  'i'
);
const posts = (seg) => POSTS.test(views(seg)[1]);
const VARIABLE = /\$\{?\w/;
const ASSIGNMENT = /^(?:(?:export|declare|local|readonly)\s+)?\$?[\w:]+\s*\+?=/;
// 本文を取る指定（--body / -b、close の --comment / -c、gh api の body=）の値に、変数の展開があるか
const bodyFromVariable = (seg) =>
  wordsOf(seg).some((w, k, ws) => {
    const m = w.match(/(?:^(?:--(?:body|comment)(?:=|$)|-[A-Za-z]*?[bc]=?)|\bbody=)(.*)$/s);
    return !!m && VARIABLE.test(m[1] || ws[k + 1] || '');
  });

// 本文を送る gh のセグメント segments[i] に、review マーカーがあれば拒否する
function checkBody(segments, i) {
  const { seg, body } = segments[i];
  if (MARKER.test(seg) || MARKER.test(body))
    deny('review マーカーを直接書くことは禁止。レビュー結果は post-review.mjs で投稿する。');
  const posted =
    'review マーカーを含む本文の投稿は禁止。レビュー結果は post-review.mjs で投稿する。';
  // パスは、書かれたまま（PowerShell）と bash の読み方の両方を読む
  const given = [seg, asBash(seg)].flatMap(optionFiles);
  // gh 自身（--body "$(cat m.md)"・--body (Get-Content m.md) の置換で読むファイルも検査する）
  let sources = [segments[i]];
  // gh が標準入力から本文を読むときは、つながるセグメントの文字列・本文と、cat などの引数・< のリダイレクト先のファイルも検査する。
  // ponytail: 任意プログラムの出力と、値が同じコマンドに無い変数は検査できず、ruleset と目視に頼る。迂回が起きたら gh を専用スクリプト経由に限る
  const stdin =
    given.includes('-') || /(?:--body-file|-F|--input)[\s=]+-(?=[\s)]|$)|=@-(?=[\s)]|$)/.test(seg);
  if (stdin) {
    // パイプで直前につながるセグメント
    for (let j = i; j > 0 && segments[j].piped; j--) sources.push(segments[j - 1]);
    // 複合コマンド（{ cat m.md; } | gh・{ gh ...; } < m.md）はつながるセグメントを特定できないので、全体を検査する（拒否側に倒す）
    if (segments.some((s) => COMPOUND.test(s.seg))) sources = segments;
    if (sources.some((s) => MARKER.test(s.seg) || MARKER.test(s.body))) deny(posted);
  }
  // 本文が変数（b='...'; gh ... --body "$b"・$b | gh ... -F -・引用符なしの <<EOF の中の $b）
  const variable =
    posts(seg) &&
    (bodyFromVariable(seg) ||
      (stdin &&
        (/<<<\s*"?\$\{?\w/.test(seg) ||
          sources.some(
            (s) =>
              (s !== segments[i] && VARIABLE.test(s.seg)) ||
              (/<<-?\s*[A-Za-z_]/.test(s.seg) && VARIABLE.test(s.body))
          ))));
  // 変数に入れた本文は、代入で読むファイル（b=$(cat m.md)・$b = Get-Content m.md）も検査する
  const assigned = variable ? segments.filter((s) => ASSIGNMENT.test(s.seg)) : [];
  // 同じ名前は 1 回だけ読む
  const files = new Set(
    [...given, ...[...sources, ...assigned].flatMap((s) => readFiles(s.seg))].filter(
      (f) => f && f !== '-'
    )
  );
  // 本文のファイルは同じコマンドの中で書ける（cat > n.md <<EOF 〜 の次の行で投稿する形。hook の時点ではファイルが無いか、古い中身）。
  // 変数の値も同じ。本文の中身がこのセグメントに無いときは、コマンドのどこかにマーカーがあれば拒否する
  if ((files.size || variable) && readings.some((r) => MARKER.test(r))) deny(posted);
  for (const f of files) {
    const path = resolve(cwd, f);
    if (existsSync(path) && statSync(path).isFile() && MARKER.test(readFileSync(path, 'utf8')))
      deny(posted);
  }
}

// pnpm verify の結果（最初の push で実行する）
let verified;
for (const [i, { seg, inBody }] of segments.entries()) {
  // 引用符の中身を隠すのは、検索・表示のコマンドのセグメントだけ
  const hide = quiet && !inBody && inert(seg, DATA_CMD);
  const vs = views(seg, hide);
  // 形の数（2 つの読み方の多い方）
  const count = (re) => Math.max(...vs.map((v) => (v.match(re) ?? []).length));
  const isGit = (sub) => count(new RegExp(`\\bgit(?:\\.exe)?${GIT_OPTS}\\s+${sub}\\b`, 'gi')) > 0;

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
    // push 前に CI と同じ検証を通す。同じコマンドの中では 1 回だけ実行する（行継続のある push は 2 つの読み方の両方にある）
    // AGENT_VERIFY_REUSE: 同じ内容で合格済みなら verify.mjs が省く。環境変数で渡すのは、verify.mjs の無い古いブランチでも動かすため
    verified ??= runPnpm(['verify'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, AGENT_VERIFY_REUSE: '1' },
    });
    const r = verified;
    if (r.status !== 0) {
      const out = `${r.stdout}\n${r.stderr}`.trim().split('\n').slice(-40).join('\n');
      deny(`pnpm verify が失敗したので push を拒否した。直してから再度 push する。\n${out}`);
    }
  }

  // base は develop。main へは develop からのリリース PR（--base main --head develop）だけを許す。
  // ここは文字列の条件だけ（語に分けた検査は checkCreate）。語の検査をどう変えても、この条件が拒否する形は通らない
  const opt = (names, value) =>
    new RegExp(`(?:${names})[\\s=]+(["']?)${value}\\1(?=[\\s)]|$)`).test(seg);
  if (
    count(ghPr('create')) > 0 &&
    !/(--base|-B)[\s=]+develop\b/.test(seg) &&
    !(opt('--base|-B', 'main') && opt('--head|-H', 'develop'))
  ) {
    deny(
      `${CREATE_RULE}base は gh pr create と同じ行に（複数行の値より前に）、--base develop / -B develop の形で書く（-Bdevelop・--base "develop" は使えない）。` +
        '複数行の引用符の中の行と、別のコマンドの引用符の中に gh pr create と書いた文にも同じ条件を掛ける（その文はファイルから渡す: --body-file・git commit -F）。'
    );
  }

  // マージの形の数。pr と merge の間が -R / --repo だけの並びは、個数の上限なしで対象にする
  const merges = count(ghPr('merge'));
  const repeated = count(new RegExp(`\\bgh\\s+pr${REPO_OPTS}\\s+merge\\b`, 'g')) > 0;
  if (merges || repeated) {
    if (agent !== 'orchestrator') {
      deny(
        `gh pr merge は orchestrator だけが実行できる（実行者: ${agent || 'メインセッション'}）。`
      );
    }
    // 検査するのは、セグメントの先頭から gh pr merge と書いた 1 つだけ。間にオプション・リダイレクトがある形、パス付き・括弧・引用符の中の形、
    // 2 つ以上の形（& の前後など）は、検査する引数と実行される引数が食い違うので拒否する
    if (merges !== 1 || repeated || !CLEAN_MERGE.test(seg))
      deny(`gh pr merge の形を判定できない。${MERGE_FORM}`);
    // check-review は hook の入力のフォルダで実行するので、移動した先のリポジトリ・ブランチを検査できない
    if (segments.some((s) => CD.test(views(s.seg)[1])))
      deny(
        `マージと同じコマンドでフォルダを移動（cd / Set-Location / pushd）できない。移動とマージを別のコマンドに分け、${MERGE_FORM}`
      );
    const { pr, opts } = mergeArgs(seg);
    // 前後のセグメントの export や $env: も効くので、コマンド全体を見る。PowerShell の環境変数名は大文字・小文字を区別しない
    if (segments.some((s) => /\bGH_(?:REPO|HOST)\b/i.test(s.seg))) deny(REPO_REASON);
    // URL は別のリポジトリの PR を指せる。ブランチ名は検査する PR と食い違いうる
    if (pr !== null && !/^\d+$/.test(pr))
      deny(`PR は番号で指定する（URL・ブランチ名は使えない）。${MERGE_FORM}`);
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
  } else if (/\bgh\b/i.test(seg)) {
    checkBody(segments, i);
  }
}

// 引用符の中の改行を区切りにしないで分ける。上の 1 行ずつの検査では、複数行の値の 2 行目以降と、その後ろの引数が gh の引数に見えない。
// 引用符の範囲は bash と PowerShell の両方で読む。読むだけの gh の複数行の --jq などを拒否しないよう、本文を送る gh だけを見る
for (const atom of [ATOM, PS_ATOM]) {
  for (const ls of lineSets) {
    const joined = quotedSegments(ls, atom);
    joined.forEach(({ seg }, i) => {
      if (seg.includes('\n') && posts(seg)) checkBody(joined, i);
    });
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
