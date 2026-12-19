// やり残しの印には対応する Issue 番号を書く。番号のない印は放置されるため。
// 認めるのは印の直後の「(#123)」「 #123」だけ。離れた #333 は色などの可能性がある
const MARKER_WITHOUT_ISSUE = /\b(TODO|FIXME)\b(?!\(#\d+\)| #\d+\b)/;

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'suggestion',
    docs: { description: 'TODO / FIXME コメントの直後に Issue 番号（#123）を必須にする' },
    schema: [],
    messages: {
      missingIssue:
        '{{marker}} の直後に対応する Issue 番号を書く（例: `{{marker}}(#123): …`）。Issue が無ければ起票してから書く。',
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const marker = MARKER_WITHOUT_ISSUE.exec(comment.value);
          if (marker) {
            context.report({
              loc: comment.loc,
              messageId: 'missingIssue',
              data: { marker: marker[1] },
            });
          }
        }
      },
    };
  },
};

export default rule;
