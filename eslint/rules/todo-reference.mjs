// A TODO must name its issue: TODO(theatronmc/theatron#<number>).
// FIXME and XXX are refused: file an issue and reference it from a TODO instead.
const MARKER = /\b(TODO|FIXME|XXX)\b(\(theatronmc\/theatron#\d+\))?/g;

/** @type {import("eslint").Rule.RuleModule} */
export const todoReference = {
  meta: {
    type: "problem",
    docs: {
      description: "Require every TODO to reference a Theatron issue and refuse FIXME and XXX.",
    },
    schema: [],
    messages: {
      missingReference:
        "A TODO needs an issue reference. Open an issue and write `TODO(theatronmc/theatron#<issue number>)`, or do the work now.",
      forbiddenTag:
        "`{{tag}}` is not allowed. Open an issue and write `TODO(theatronmc/theatron#<issue number>)`, or fix it now.",
    },
  },
  create(context) {
    const { sourceCode } = context;
    return {
      Program() {
        for (const comment of sourceCode.getAllComments()) {
          const bodyStart = comment.range[0] + 2;
          for (const match of comment.value.matchAll(MARKER)) {
            const [, tag, reference] = match;
            if (tag === "TODO" && reference !== undefined) continue;
            const start = bodyStart + (match.index ?? 0);
            context.report({
              loc: {
                start: sourceCode.getLocFromIndex(start),
                end: sourceCode.getLocFromIndex(start + tag.length),
              },
              messageId: tag === "TODO" ? "missingReference" : "forbiddenTag",
              data: { tag },
            });
          }
        }
      },
    };
  },
};
