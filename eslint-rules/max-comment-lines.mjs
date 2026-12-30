// 3 行以上のコメントを検出する。長い説明は読まれず、コードとずれたまま残るため
const MAX_LINES = 2;

// この直前の /** だけを JSDoc として対象外にする（宣言・プロパティ・型のメンバー）
const DOCUMENTABLE = [
  'VariableDeclaration',
  'VariableDeclarator',
  'FunctionDeclaration',
  'ClassDeclaration',
  'TSDeclareFunction',
  'TSTypeAliasDeclaration',
  'TSInterfaceDeclaration',
  'TSEnumDeclaration',
  'TSModuleDeclaration',
  'ExportNamedDeclaration[declaration]',
  // Declar は TSDeclareFunction（export default のオーバーロード）も含む。値の export default は含まない
  'ExportDefaultDeclaration[declaration.type=/Declar/]',
  'ObjectExpression > Property',
  'PropertyDefinition',
  'TSParameterProperty',
  'MethodDefinition',
  'AccessorProperty',
  'TSAbstractPropertyDefinition',
  'TSAbstractMethodDefinition',
  'TSPropertySignature',
  'TSMethodSignature',
  'TSCallSignatureDeclaration',
  'TSConstructSignatureDeclaration',
  'TSIndexSignature',
  'TSEnumMember',
].join(', ');

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'コメントを 2 行までにする（宣言・プロパティ・型のメンバーの直前の JSDoc は対象外）',
    },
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

    const documented = new Set();

    return {
      [DOCUMENTABLE](node) {
        // TypeScript と同じく、間に // や空行があっても直前の /** を宣言の JSDoc とする。/*** の見出しは含めない
        const jsdoc = sourceCode
          .getCommentsBefore(node)
          .findLast((c) => c.type === 'Block' && /^\*(?!\*)/.test(c.value));
        if (jsdoc) documented.add(jsdoc);
      },
      'Program:exit'() {
        // 行を空けずに続くコメント（// と /* */ の混在も含む）を 1 つのまとまりとして数える
        let run = null;
        const closeRun = () => {
          if (run) check(run.start, run.end);
          run = null;
        };
        for (const comment of sourceCode.getAllComments()) {
          const { start, end } = comment.loc;
          // 数えないのは 1 行目の #! と、上で集めた JSDoc
          if (comment.type === 'Shebang' || documented.has(comment)) continue;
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
