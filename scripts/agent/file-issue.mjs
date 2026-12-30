// 使い方: node scripts/agent/file-issue.mjs --kind task|finding|bug --title <タイトル> --body-file <本文.md> [--priority 高|中|低 --reason <理由>（task・bug は必須）] [--label <ラベル>]...
// 同じタイトルの open Issue があればコメント追記、なければ作成する。発見元のブランチ・PR を本文に付ける
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  sh,
  args,
  assertNoSensitive,
  missingBugSections,
  findOpenIssueByTitle,
  priorityLine,
  PRIORITIES,
  EXTRA_LABELS,
} from './lib.mjs';

/** task: 作業中に見つけた範囲外の課題 / finding: レビューで出た共通指摘（コメント数 = 発生回数） */
const LABELS = {
  task: {
    name: 'agent-found',
    color: 'FBCA04',
    desc: 'エージェントが作業中に見つけた範囲外の課題',
  },
  finding: { name: 'review-finding', color: 'D93F0B', desc: 'レビューの共通指摘（lint 化候補）' },
};
// bug: 作業中に見つけたバグ。本文に必須見出し（BUG_SECTIONS）が無いと起票しない。
// bug は agent-found に加えて既存の bug ラベルを付ける（bug は作り直さず、色・説明を上書きしない）
LABELS.bug = { ...LABELS.task, extra: 'bug' };
const { values: v } = args({
  kind: { type: 'string' },
  title: { type: 'string' },
  'body-file': { type: 'string' },
  priority: { type: 'string' },
  reason: { type: 'string' },
  label: { type: 'string', multiple: true, default: [] },
});
const label = LABELS[v.kind];
if (!label || !v.title || !v['body-file']) {
  console.error('--kind task|finding|bug --title <タイトル> --body-file <path> が必須');
  process.exit(1);
}

const unknown = v.label.filter((l) => !EXTRA_LABELS.includes(l));
if (unknown.length) {
  console.error(`--label に使えるのは ${EXTRA_LABELS.join('・')} だけ: ${unknown.join('、')}`);
  process.exit(1);
}

let rawBody = readFileSync(v['body-file'], 'utf8').trim();
if (v.kind === 'bug') {
  const missing = missingBugSections(rawBody);
  if (missing.length) {
    console.error(
      `Bug の本文に必須の見出しが無いか空のため起票しない。次の見出しを書いて再実行する: ${missing.join('、')}`
    );
    process.exit(1);
  }
}

// finding の優先順位は発生回数（コメント数）で決まるので、重要度を付けない
const priority = v.kind === 'finding' ? null : v.priority;
if (v.kind !== 'finding') {
  try {
    rawBody = `${priorityLine(v.priority, v.reason)}\n\n${rawBody}`;
  } catch (e) {
    console.error(`重要度が無いため起票しない。${e.message}`);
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

const priorityLabel = priority && {
  name: `重要度: ${priority}`,
  ...PRIORITIES[priority],
};
for (const l of [label, priorityLabel].filter(Boolean)) {
  sh('gh', ['label', 'create', l.name, '--color', l.color, '--description', l.desc, '--force']);
}
const title = v.title.trim();
const dup = findOpenIssueByTitle(label.name, title);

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
      ...v.label.flatMap((l) => ['--label', l]),
      ...(priorityLabel ? ['--label', priorityLabel.name] : []),
      '--body-file',
      bodyFile,
    ]).stdout.trim()
  );
}
