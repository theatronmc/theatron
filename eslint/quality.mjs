// The quality rules the repository is working toward, as a block that is not applied yet. The
// baseline report turns them on to count what would fail. Applying them is one line in
// `eslint.config.mjs`: add `...plannedQuality` to the config. Recommended SonarJS rules, minus
// the ones that are noise or need more than a source file, plus three limits.
import sonarjs from "eslint-plugin-sonarjs";

const LEFT_OUT = ["todo-tag", "fixme-tag", "null-dereference", "argument-type"].map((name) => `sonarjs/${name}`);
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
