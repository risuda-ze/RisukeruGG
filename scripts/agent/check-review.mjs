// 使い方: node scripts/agent/check-review.mjs [PR番号]。guard hook が gh pr merge の前に呼ぶ。exit 0 の条件は、base が develop で、
// HEAD への最終レビューセット（一次・二次とも scope=full で pass）とレポートが揃い、仕様 PR（docs/ 配下だけの変更）か同じリポジトリの bug ラベル付き Issue を閉じる PR であること
import { sh, ghJson, args, patchId, closesBug, isSpecOnly, MARKER_RE, REPORT_RE } from './lib.mjs';

const { positionals } = args({});
const pr = ghJson([
  'pr',
  'view',
  ...positionals,
  '--json',
  'number,headRefOid,baseRefName,comments,closingIssuesReferences,files,changedFiles',
]);
if (pr.baseRefName !== 'develop') {
  console.log(
    `PR #${pr.number} の base は ${pr.baseRefName}。エージェントがマージできるのは develop 向けの PR だけ。main へのリリース PR は人間がマージする。`
  );
  process.exit(1);
}
const head = pr.headRefOid;
const base = `origin/${pr.baseRefName}`;

// リベースなどで SHA だけが変わり、変更内容（patch-id）が同じコミットへの判定は、現在の HEAD への判定として扱う。
// SHA ごとに 1 回だけ比較する。コミットを取得できない・差分を取れないときは別物として扱う（従来どおり拒否になる）
const same = new Map([[head, true]]);
function isHead(sha) {
  if (!same.has(sha)) {
    sh('git', ['fetch', '--quiet', 'origin', pr.baseRefName, head, sha], { allowFail: true });
    const id = patchId(base, sha);
    same.set(sha, id !== null && id === patchId(base, head));
  }
  return same.get(sha);
}

const latest = {};
let report = false;
for (const c of pr.comments) {
  for (const [, kind, verdict, sha, scope] of c.body.matchAll(MARKER_RE)) {
    if (isHead(sha)) latest[kind] = { verdict, scope }; // 後のコメントで上書き = 最新の判定
  }
  for (const [, sha] of c.body.matchAll(REPORT_RE)) if (isHead(sha)) report = true;
}
const problems = [];
for (const [kind, who] of [
  ['primary', '一次（code-reviewer / spec-reviewer）'],
  ['audit', '二次（review-auditor）'],
]) {
  const l = latest[kind];
  if (l?.verdict !== 'pass') problems.push(`${who}レビューの合格がない`);
  else if (l.scope !== 'full')
    problems.push(`${who}の最新レビューが PR 全体（scope=full）を対象にしていない`);
}
if (!report) problems.push('最終レポート（publish-report.mjs）が投稿されていない');
if (problems.length) {
  console.log(
    `PR #${pr.number} の HEAD ${head.slice(0, 7)}: ${problems.join('。')}。review-rules スキル（.agents/skills/review-rules/SKILL.md）の最終セットを行う。`
  );
  process.exit(1);
}
// closingIssuesReferences はラベルを持たないので Issue ごとに URL で取得する。数えるのは、現在のリポジトリの同じ番号を読んで
// 同じ Issue（url が一致）になるものだけ。別のリポジトリの番号は現在のリポジトリに無いことがあるので、その失敗だけは「数えない」にする
const closing = () =>
  pr.closingIssuesReferences.flatMap((i) => {
    const issue = ghJson(['issue', 'view', i.url, '--json', 'url,labels']);
    const args = ['issue', 'view', String(i.number), '--json', 'url'];
    const here = sh('gh', args, { allowFail: true });
    if (here.status === 0) return JSON.parse(here.stdout).url === issue.url ? [issue] : [];
    // 通信エラーやレート制限まで「数えない」にすると、マージできる PR が理由なく人間に回る
    const missing = `Could not resolve to an issue or pull request with the number of ${i.number}.`;
    if (here.stderr.includes(missing)) return [];
    throw new Error(`gh ${args.join(' ')} が失敗: ${here.stderr || here.stdout}`);
  });
if (!isSpecOnly(pr.files, pr.changedFiles) && !closesBug(closing())) {
  console.log(
    `PR #${pr.number} は仕様 PR でも、bug ラベル付き Issue を閉じる PR でもない（別のリポジトリの Issue は数えない）。エージェントがマージできるのは仕様 PR と Bug 対応の PR だけ。人間にマージを依頼して終了する。`
  );
  process.exit(1);
}
console.log(`PR #${pr.number}: 最終レビューセット合格・レポート投稿済み（${head.slice(0, 7)}）`);
