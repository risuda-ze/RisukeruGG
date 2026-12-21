// リポジトリ独自の ESLint ルール。eslint.config.mjs で `local/<ルール名>` として使う。
// ルールを足すときは 1 ルール 1 ファイルで作り、下の rules に並べる
import maxCommentLines from './max-comment-lines.mjs';
import todoNeedsIssue from './todo-needs-issue.mjs';

const plugin = {
  meta: { name: 'local' },
  rules: {
    'max-comment-lines': maxCommentLines,
    'todo-needs-issue': todoNeedsIssue,
  },
};

export default plugin;
