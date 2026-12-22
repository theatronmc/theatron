// The quality rules, as a block that a config applies to the areas it chooses. The baseline report
// also turns them on to count what would fail where they are not applied yet. Recommended SonarJS
// rules, minus the ones that are noise, need more than a source file or move to a later step, plus
// three limits.
import sonarjs from "eslint-plugin-sonarjs";

const LEFT_OUT = [
  "todo-tag",
  "fixme-tag",
  "null-dereference",
  "argument-type",
  "prefer-read-only-props",
  "no-nested-conditional",
].map((name) => `sonarjs/${name}`);
const COGNITIVE_COMPLEXITY_LIMIT = 30;
const MAX_FUNCTION_LINES = 300;

const rules = { ...sonarjs.configs.recommended.rules };
for (const name of LEFT_OUT) delete rules[name];

/** Flat config blocks for the planned quality rules. */
export const plannedQuality = [
  {
    files: ["**/*.ts", "**/*.tsx"],
    plugins: { sonarjs },
    rules: {
      ...rules,
      "sonarjs/cognitive-complexity": ["error", COGNITIVE_COMPLEXITY_LIMIT],
      "sonarjs/no-commented-code": "error",
      "max-lines-per-function": ["error", { max: MAX_FUNCTION_LINES }],
    },
  },
];
