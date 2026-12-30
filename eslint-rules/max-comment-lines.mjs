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

    // 行にコメントだけがあるか。JSX のコメントは、波かっこだけで囲んだ形を認める
    const isOwnLine = ({ loc }) => {
      const before = sourceCode.lines[loc.start.line - 1].slice(0, loc.start.column).trim();
      const after = sourceCode.lines[loc.end.line - 1].slice(loc.end.column).trim();
      return (before === '' && after === '') || (before === '{' && after === '}');
    };

    return {
      Program() {
        // 行を空けずに続くコメント（// と /* */ の混在も含む）を 1 つのまとまりとして数える
        let run = null;
        const closeRun = () => {
          if (run) check(run.start, run.end);
          run = null;
        };
        for (const comment of sourceCode.getAllComments()) {
          const { start, end } = comment.loc;
          // 数えないのは 1 行目の #! と JSDoc。JSDoc は /** だけで、/*** 以上で始まる見出しは対象にする
          if (comment.type === 'Shebang') continue;
          if (comment.type === 'Block' && /^\*(?!\*)/.test(comment.value)) continue;
          if (isOwnLine(comment)) {
            if (run?.end.line !== start.line - 1) closeRun();
            run = { start: run?.start ?? start, end };
          } else if (comment.type === 'Block') {
            // コードと同じ行で始まる・終わる /* */ は単独で数える
            check(start, end);
          }
        }
        closeRun();
      },
    };
  },
};

export default rule;
