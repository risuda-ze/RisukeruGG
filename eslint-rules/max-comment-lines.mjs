// 3 行以上のコメントを検出する。長い説明は読まれず、コードとずれたまま残るため
const MAX_LINES = 2;

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'suggestion',
    docs: { description: 'コメントを 2 行までにする（JSDoc は対象外）' },
    schema: [],
    messages: {
      tooLong:
        'コメントが {{lines}} 行ある。{{max}} 行までに短くする（残すのは理由・制約・Issue 番号。宣言の説明なら JSDoc にする）。',
    },
  },
  create(context) {
    const { sourceCode } = context;

    function check(start, end) {
      const lines = end.line - start.line + 1;
      if (lines > MAX_LINES) {
        context.report({
          loc: { start, end },
          messageId: 'tooLong',
          data: { lines: String(lines), max: String(MAX_LINES) },
        });
      }
    }

    /** コードの行末ではなく、行にコメントだけがあるか */
    const isOwnLine = ({ loc }) =>
      sourceCode.lines[loc.start.line - 1].slice(0, loc.start.column).trim() === '';

    return {
      Program() {
        // 途切れずに続く // コメントを 1 つのまとまりとして数える
        let run = null;
        const closeRun = () => {
          if (run) check(run.start, run.end);
          run = null;
        };
        for (const comment of sourceCode.getAllComments()) {
          const { start, end } = comment.loc;
          if (comment.type === 'Line' && isOwnLine(comment)) {
            if (run?.end.line !== start.line - 1) closeRun();
            run = { start: run?.start ?? start, end };
          } else if (comment.type === 'Block' && !/^\*(?!\*)/.test(comment.value)) {
            // JSDoc は /** だけ。/*** 以上で始まる見出しは対象にする
            check(start, end);
          }
        }
        closeRun();
      },
    };
  },
};

export default rule;
