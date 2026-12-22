import sonarjs from "eslint-plugin-sonarjs";
import tseslint from "typescript-eslint";

const LEFT_OUT = ["todo-tag", "fixme-tag", "null-dereference", "argument-type"].map((name) => `sonarjs/${name}`);
const COGNITIVE_COMPLEXITY_LIMIT = 30;
const MAX_FUNCTION_LINES = 300;

const rules = { ...sonarjs.configs.recommended.rules };
for (const name of LEFT_OUT) delete rules[name];

export const plannedQuality = [
  {
    files: ["**/*.ts", "**/*.tsx"],
    plugins: { sonarjs, "@typescript-eslint": tseslint.plugin },
    rules: {
      ...rules,
      "sonarjs/cognitive-complexity": ["error", COGNITIVE_COMPLEXITY_LIMIT],
      "sonarjs/no-commented-code": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
      "no-empty": "error",
      "max-lines-per-function": ["error", { max: MAX_FUNCTION_LINES }],
    },
  },
];
