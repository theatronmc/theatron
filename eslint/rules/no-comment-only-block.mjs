const FUNCTION_PARENTS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

/** @type {import("eslint").Rule.RuleModule} */
export const noCommentOnlyBlock = {
  meta: {
    type: "problem",
    docs: {
      description: "Refuse a block (a catch included) whose only content is a comment: `no-empty` accepts it.",
    },
    schema: [],
    messages: {
      commentOnly:
        "This block holds only a comment, so it still does nothing. Move the intent into code: call a named helper that returns the fallback, or write an explicit `return`.",
    },
  },
  create(context) {
    const { sourceCode } = context;
    return {
      BlockStatement(node) {
        if (node.body.length > 0 || FUNCTION_PARENTS.has(node.parent.type)) return;
        if (sourceCode.getCommentsInside(node).length === 0) return;
        context.report({ node, messageId: "commentOnly" });
      },
    };
  },
};
