// エージェント用スクリプトの共通処理
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

export function sh(cmd, args, { allowFail = false, env } = {}) {
  // シェルを介さない。shell: true は引数を引用符なしで連結するため、Windows で空白を含む引数が分割される。
  // 呼び出すのは gh / git（Windows でも .exe）だけ。.cmd のコマンドは起動できず、r.error で失敗する
  const r = spawnSync(cmd, args, { encoding: 'utf8', env });
  if (r.error) throw new Error(`${cmd} を起動できない: ${r.error.message}`);
  if (r.status !== 0 && !allowFail) {
    throw new Error(`${cmd} ${args.join(' ')} が失敗: ${r.stderr || r.stdout}`);
  }
  return r;
}

// 標準入力の本文を <dir>/report.md に保存する。
// サブエージェントは Write ツールで report.md を作れないため、Bash のヒアドキュメントで本文を受け取る
export function saveReportFromStdin(dir) {
  const body = readFileSync(0, 'utf8');
  if (!body.trim()) throw new Error('標準入力のレポート本文が空');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'report.md'), body);
}

// 公開の場（PR コメント・Issue・review-reports ブランチ）に出してはいけない記述。リポジトリは公開
const SENSITIVE = [
  // 4 つ組だけ。`10.4.1` のようなバージョン番号は当てない
  [
    'プライベート IP',
    /(?<![\d.])(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}(?!\d|\.\d)/,
  ],
  // Windows・Git Bash・WSL の形（`users` の大文字小文字を区別しない）と、macOS・Linux の形（区別する。`/users/…` は API のパスに出る）。
  // URL などの途中の /home/（直前が語・`.`・`-`・`}`）、CI のランナー（/home/runner）、`<名前>` のような説明用の書き方は当てない
  [
    'ユーザーのホームのパス',
    /(?:[A-Za-z]:[\\/]+[Uu][Ss][Ee][Rr][Ss]|(?<![\w.}-])\/(?:(?:mnt\/)?[A-Za-z]\/[Uu][Ss][Ee][Rr][Ss]|Users|home))[\\/]+(?!runner\b)[^\\/\s"'`)<>{}]+/,
  ],
  // シードの example.com、予約済みの .test、`git@github.com`、noreply、`next@16.4.5`、`icon@2x.png` は当てない
  [
    'メールアドレス',
    /(?<!\bgit|noreply)(?<=[\w.+-])@(?!example\.(?:com|org|net)\b|[\w.-]*\.test\b|\dx\.)[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}/,
  ],
  // Firebase の API キー、Stripe、GitHub、Slack、Google OAuth、秘密鍵、JWT（Firebase の ID トークン）、Discord Bot トークン
  [
    '鍵・トークン',
    /AIza[\w-]{35}|(?:sk|rk)_(?:live|test)_\w{10,}|whsec_\w{10,}|gh[pousr]_\w{36,}|github_pat_\w{20,}|xox[baprs]-[\w-]{10,}|GOCSPX-[\w-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]+|(?<![\w.-])[\w-]{24,}\.[\w-]{6}\.[\w-]{27,}/,
  ],
  ['Discord Webhook の URL', /discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+/],
];

/**
 * 本文に機密に当たる記述があれば、行番号と種類を返す（値そのものは返さない。エラー出力がログに残るため）
 * ponytail: 正規表現の決め打ち。画像の中身と、上の形に当てはまらない機密（形の決まっていないパスワードなど）は検出できない。
 * すり抜けか誤検知が review-finding に 2 回出たら、秘密検査の専用ツール（gitleaks など）に置き換える
 */
export function findSensitive(text) {
  return text
    .split('\n')
    .flatMap((line, i) =>
      SENSITIVE.filter(([, re]) => re.test(line)).map(([kind]) => `${i + 1} 行目: ${kind}`)
    );
}

// 投稿する本文を検査し、機密に当たる記述があれば投稿せずに終了する
export function assertNoSensitive(text, what) {
  const found = findSensitive(text);
  if (!found.length) return;
  console.error(
    `${what}に、公開できない記述がある。該当の記述を外すか言い換えてから再実行する。\n${found.join('\n')}`
  );
  process.exit(1);
}

/**
 * srcDir の中身を、ブランチ branch の destName/ に置いて origin へ push する。
 * branch がリモートに無ければ、履歴を共有しない orphan ブランチとして作る。repo は作業するリポジトリ。
 * include（ファイル名 → 真偽）を渡すと、srcDir 直下の該当するファイルだけを置く
 * @param {{ repo?: string, branch: string, srcDir: string, destName: string, message: string, include?: (name: string) => boolean }} opts
 */
export function pushDirToBranch({ repo = '.', branch, srcDir, destName, message, include }) {
  const git = (a, opts) => sh('git', ['-C', repo, ...a], opts);
  const wt = mkdtempSync(join(tmpdir(), `${branch}-`));
  try {
    // 前回の後始末に失敗すると、branch を使う一時ワークツリーが残る（ディレクトリだけ消えた prunable なものを含む）。
    // 残っていると worktree add -B も branch -D も失敗するので先に外す。外すのはこの関数が作ったもの（tmpdir 直下の `${branch}-*`）だけ
    const ours = (p) =>
      dirname(resolve(p)) === resolve(tmpdir()) && basename(p).startsWith(`${branch}-`);
    for (const block of git(['worktree', 'list', '--porcelain']).stdout.split(/\n\n/)) {
      const path = block.match(/^worktree (.+)$/m)?.[1];
      if (path && block.split('\n').includes(`branch refs/heads/${branch}`) && ours(path)) {
        git(['worktree', 'remove', '--force', path]);
      }
    }
    if (git(['ls-remote', '--heads', 'origin', branch]).stdout.trim()) {
      git(['fetch', 'origin', branch]);
      git(['worktree', 'add', '--force', '-B', branch, wt, `origin/${branch}`]);
    } else {
      git(['worktree', 'add', '--force', '--detach', wt]);
      // 前回 push だけ失敗すると未公開のローカルブランチが残り、switch --orphan が失敗するので作り直す（中身は srcDir からコピーし直す）
      if (
        git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { allowFail: true })
          .status === 0
      ) {
        // ほかのワークツリーが使っているブランチなら、ここで失敗して知らせる
        git(['branch', '-D', branch]);
      }
      sh('git', ['-C', wt, 'switch', '--orphan', branch]);
    }
    const dest = join(wt, destName);
    rmSync(dest, { recursive: true, force: true });
    cpSync(srcDir, dest, {
      recursive: true,
      filter: (src) => resolve(src) === resolve(srcDir) || !include || include(basename(src)),
    });
    sh('git', ['-C', wt, 'add', '-A']);
    // 同じ内容の再投稿では差分が無い。そのときだけ commit を省く（commit の失敗は握りつぶさない）
    if (sh('git', ['-C', wt, 'status', '--porcelain']).stdout.trim()) {
      sh('git', ['-C', wt, 'commit', '-m', message]);
    }
    sh('git', ['-C', wt, 'push', 'origin', branch]);
  } finally {
    // 一時ワークツリーの後始末。失敗しても push の成否は変わらず、次回は残ったワークツリーを外して作り直せる
    git(['worktree', 'remove', '--force', wt], { allowFail: true });
  }
}

export function ghJson(args) {
  return JSON.parse(sh('gh', args).stdout);
}

// 画面に影響する変更（最終レポートに「画面の変更」節とスクリーンショットを求める）。
// src/app/api/ は Route Handler で画面を持たないので除く
export const UI_RE =
  /^(src\/(app\/(?!api\/)|components\/|hooks\/|stores\/)|src\/.*\.css$|public\/)/;

/**
 * ラベル label の open Issue から、タイトルが一致するもの（前後の空白と大文字小文字は無視）を返す。無ければ undefined。
 * 検索 API は使わない。作成直後の Issue が検索インデックスに載っておらず、見つからないことがある。
 * gh issue list は --label・--search などの絞り込みを付けると検索 API に切り替わるので、--state だけで一覧を取り、ラベルは取得後に絞る
 * ponytail: 一覧は 1000 件まで。open Issue 全体がそれを超えたら、gh api --paginate での全件取得に変える
 */
export function findOpenIssueByTitle(label, title) {
  const want = title.trim().toLowerCase();
  return ghJson([
    'issue',
    'list',
    '--state',
    'open',
    '--limit',
    '1000',
    '--json',
    'number,title,url,labels',
  ]).find((i) => i.labels.some((l) => l.name === label) && i.title.trim().toLowerCase() === want);
}

export function args(options) {
  return parseArgs({ options, allowPositionals: true });
}

// レビュー結果マーカー。post-review.mjs / publish-report.mjs が書き、check-review.mjs が読む。
//   scope=delta: 前回レビュー以降の修正差分だけを見たセット / scope=full: PR 全体を見た最終セット
export const MARKER_RE =
  /<!--\s*review:(primary|audit)\s+(pass|fail)\s+sha=([0-9a-f]{40})\s+scope=(delta|full)\s*-->/g;
export const marker = (kind, verdict, sha, scope) =>
  `<!-- review:${kind} ${verdict} sha=${sha} scope=${scope} -->`;
export const REPORT_RE = /<!--\s*review:report\s+sha=([0-9a-f]{40})\s*-->/g;
export const reportMarker = (sha) => `<!-- review:report sha=${sha} -->`;
// 書き込み前に既存マーカーを除去する（偽装防止）
export const stripMarkers = (s) => s.replace(/<!--\s*review:[^>]*-->/g, '');

// PR の変更内容の識別子（base との merge-base からの差分の patch-id）。リベースしても差分が同じなら変わらない。
// 差分を取れない（コミットが手元に無いなど）・差分が空のときは null
export function patchId(base, sha, cwd = process.cwd()) {
  const git = (a, input) =>
    spawnSync('git', a, { cwd, encoding: 'utf8', input, maxBuffer: Infinity });
  const diff = git(['diff', `${base}...${sha}`]);
  if (diff.status !== 0) return null;
  return git(['patch-id', '--stable'], diff.stdout).stdout.split(' ')[0] || null;
}

// エージェントがマージできる PR は、仕様 PR と、閉じる Issue のどれかに bug ラベルがある PR。
// bug 以外の実装 PR は人間がマージする
export const closesBug = (issues) => issues.some((i) => i.labels.some((l) => l.name === 'bug'));
// 仕様 PR か。変更が docs/ 配下だけであること。files が途中までしか取れていない（changedFiles と数が違う）なら仕様 PR として扱わない
export const isSpecOnly = (files, changedFiles) =>
  files.length > 0 &&
  files.length === changedFiles &&
  files.every((f) => f.path.startsWith('docs/'));

/** --label で足せるラベル。bug は本文の必須見出しを検査するため --kind bug だけで付ける */
export const EXTRA_LABELS = ['pending', 'enhancement', 'documentation', 'security', 'agent'];

/** 重要度のラベルの色と説明（基準の全文は docs/開発手順書.md） */
export const PRIORITIES = {
  高: {
    color: 'B60205',
    desc: '他人のデータの読み書き、課金・上限の回避、データの消失・破損が起こりうる',
  },
  中: { color: 'D4A72C', desc: '機能が仕様どおり動かない、失敗が利用者・運営に見えない' },
  低: { color: 'BFBFBF', desc: 'ごく限られたエッジケースだけ、影響が小さい、動作に影響しない負債' },
};
/** Issue の先頭に置く重要度の行。重要度か理由が無ければ例外にする */
export function priorityLine(priority, reason) {
  if (!Object.hasOwn(PRIORITIES, priority ?? '') || !reason?.trim()) {
    throw new Error('--priority 高|中|低 と --reason <その重要度にした理由> が必須');
  }
  return `**重要度: ${priority}** — ${reason.trim()}`;
}

// Bug Issue の本文に必須の見出し。人間用の .github/ISSUE_TEMPLATE/bug.yml の項目名と揃える
export const BUG_SECTIONS = ['根拠', '期待する挙動の出典', '確認していないこと'];
// 本文に無い、または中身が空の必須見出しを返す。見出しのレベル（## / ###）は問わない。
// 中身は次の見出しまで。空白と HTML コメントだけなら空とみなす
export function missingBugSections(body) {
  const lines = body.split(/\r?\n/);
  return BUG_SECTIONS.filter((name) => {
    const start = lines.findIndex((l) => new RegExp(`^#{1,6}\\s+${name}\\s*$`).test(l.trim()));
    if (start < 0) return true;
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((l) => /^#{1,6}\s/.test(l.trim()));
    const content = (end < 0 ? rest : rest.slice(0, end)).join('\n');
    return !content.replace(/<!--[\s\S]*?-->/g, '').trim();
  });
}

/**
 * Codex の返答（codex-review.mjs の SCHEMA の形）を読む。レビューが成立していなければ例外にする。
 * Codex は、差分を読めなかったときも正常終了し、指摘 0 件を返すことがある
 */
export function parseCodexReview(json) {
  const review = JSON.parse(json);
  if (review.status !== 'reviewed') throw new Error(`読めなかった: ${review.summary}`);
  if (!review.files_read.length) throw new Error('ファイルを 1 つも読んでいない');
  return review;
}
