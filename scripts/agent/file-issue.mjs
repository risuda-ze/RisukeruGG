// 使い方: node scripts/agent/file-issue.mjs --kind task|finding|bug --title <タイトル> --body-file <本文.md>
// 同じタイトルの open Issue があればコメント追記、なければ作成する。発見元のブランチ・PR を本文に付ける。
//   task:    作業中に見つけた範囲外の課題（ラベル agent-found）
//   bug:     作業中に見つけたバグ（ラベル bug と agent-found）。本文に必須見出し（BUG_SECTIONS）が無いと起票しない
//   finding: レビューで出た共通指摘（ラベル review-finding）。コメント数 = 発生回数
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sh, ghJson, args, assertNoSensitive, missingBugSections } from './lib.mjs';

const LABELS = {
  task: {
    name: 'agent-found',
    color: 'FBCA04',
    desc: 'エージェントが作業中に見つけた範囲外の課題',
  },
  finding: { name: 'review-finding', color: 'D93F0B', desc: 'レビューの共通指摘（lint 化候補）' },
};
// bug は agent-found に加えて既存の bug ラベルを付ける（bug は作り直さず、色・説明を上書きしない）
LABELS.bug = { ...LABELS.task, extra: 'bug' };
const { values: v } = args({
  kind: { type: 'string' },
  title: { type: 'string' },
  'body-file': { type: 'string' },
});
const label = LABELS[v.kind];
if (!label || !v.title || !v['body-file']) {
  console.error('--kind task|finding|bug --title <タイトル> --body-file <path> が必須');
  process.exit(1);
}

const rawBody = readFileSync(v['body-file'], 'utf8').trim();
if (v.kind === 'bug') {
  const missing = missingBugSections(rawBody);
  if (missing.length) {
    console.error(
      `Bug の本文に必須の見出しが無いか空のため起票しない。次の見出しを書いて再実行する: ${missing.join('、')}`
    );
    process.exit(1);
  }
}

const branch = sh('git', ['branch', '--show-current']).stdout.trim();
const prUrl = sh('gh', ['pr', 'view', '--json', 'url', '-q', '.url'], {
  allowFail: true,
}).stdout.trim();
const body = `${rawBody}\n\n---\n発見元: ブランチ \`${branch}\`${prUrl ? ` / ${prUrl}` : ''}`;
assertNoSensitive(v.title, 'Issue のタイトル');
assertNoSensitive(body, 'Issue の本文');
// 本文はファイルで渡す。引数で渡すと Windows のコマンドライン長の上限（約 32,000 文字）を超えて失敗する
const bodyFile = join(mkdtempSync(join(tmpdir(), 'issue-')), 'body.md');
writeFileSync(bodyFile, body);

sh('gh', [
  'label',
  'create',
  label.name,
  '--color',
  label.color,
  '--description',
  label.desc,
  '--force',
]);
const title = v.title.trim();
const dup = ghJson([
  'issue',
  'list',
  '--state',
  'open',
  '--label',
  label.name,
  '--search',
  `${title} in:title`,
  '--json',
  'number,title,url',
]).find((i) => i.title.trim().toLowerCase() === title.toLowerCase());

if (dup) {
  sh('gh', ['issue', 'comment', String(dup.number), '--body-file', bodyFile]);
  console.log(`既存 Issue に追記: ${dup.url}`);
} else {
  console.log(
    sh('gh', [
      'issue',
      'create',
      '--title',
      title,
      '--label',
      label.name,
      ...(label.extra ? ['--label', label.extra] : []),
      '--body-file',
      bodyFile,
    ]).stdout.trim()
  );
}
