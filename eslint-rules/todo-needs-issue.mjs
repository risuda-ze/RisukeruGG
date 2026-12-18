// TODO / FIXME のコメントには対応する Issue 番号（#123）を書く。番号のない TODO は放置されるため
const MARKER = /\b(TODO|FIXME)\b/;
const ISSUE_NUMBER = /#\d+/;

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'suggestion',
    docs: { description: 'TODO / FIXME コメントに Issue 番号（#123）を必須にする' },
    schema: [],
    messages: {
      missingIssue:
        '{{marker}} には対応する Issue 番号を書く（例: `{{marker}}(#123): …`）。Issue が無ければ起票してから書く。',
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const marker = MARKER.exec(comment.value);
          if (marker && !ISSUE_NUMBER.test(comment.value)) {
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
