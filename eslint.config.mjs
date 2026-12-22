// One flat config for every TypeScript file in Core: the base rules, the import graph, one block
// per area, and the Studio rules from `eslint/studio.mjs`. `plannedQuality` is exported for the
// baseline report and is not applied yet.
import tseslint from "typescript-eslint";
import globals from "globals";
import { importX } from "eslint-plugin-import-x";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import { theatron } from "./eslint/plugin.mjs";
import { studioGraph } from "./eslint/studio.mjs";

const ENGINE = ["apps/engine/**/*.ts", "migrations/**/*.ts"];
const STUDIO_ROOT = "apps/community-panel/studio/src";
const STUDIO = [`${STUDIO_ROOT}/**/*.{ts,tsx}`];
const PACKAGES = ["packages/*/src/**/*.{ts,tsx}"];
const SCRIPTS = ["scripts/**/*.ts"];
// Areas whose import graph must be acyclic. The Studio block enables the rule for itself.
const ACYCLIC = [...ENGINE, ...PACKAGES, ...SCRIPTS];
const LINTED = [...ENGINE, ...STUDIO, ...PACKAGES, ...SCRIPTS, "eslint/**/*.ts"];

// Process entry points that print to the terminal on purpose.
const CLI_ENTRIES = [
  "apps/engine/dev-flow.ts",
  "apps/engine/browser/desktop.ts",
  "apps/engine/src/community/setup.ts",
  "apps/engine/src/community/trust-setup.ts",
];

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/build/**",
      "**/.next/**",
      "**/.local/**",
      "**/.local-*/**",
      "**/.baseline/**",
      "**/*.tsbuildinfo",
      "**/next-env.d.ts",
      "apps/plugin/**",
      "specs/fixtures/**",
      "scripts/fixtures/**",
      "**/specs/fixtures/**",
    ],
  },
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },

  // Typed parsing for every linted TypeScript file.
  {
    files: LINTED,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: ["./tsconfig.lint.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { "@typescript-eslint": tseslint.plugin, theatron },
  },

  // Base rules, the same in every area.
  {
    files: LINTED,
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          args: "all",
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
        },
      ],
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      eqeqeq: "error",
      "no-console": "error",
      "theatron/todo-reference": "error",
    },
  },

  // Import graph: no file-level cycles. Type-only imports (`import type`) are not runtime edges,
  // so they are not followed.
  {
    files: ACYCLIC,
    plugins: { "import-x": importX },
    settings: {
      "import-x/extensions": [".ts", ".tsx", ".mts", ".js", ".mjs"],
      "import-x/parsers": { "@typescript-eslint/parser": [".ts", ".tsx", ".mts"] },
      "import-x/resolver-next": [createTypeScriptImportResolver({ project: "./tsconfig.lint.json" })],
    },
    rules: { "import-x/no-cycle": "error" },
  },

  // Area: engine
  {
    files: ENGINE,
    languageOptions: { globals: { ...globals.node } },
  },

  // Area: Studio
  {
    files: STUDIO,
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },

  // Studio rules: import graph, structure, framework rule sets.
  ...studioGraph(STUDIO_ROOT),

  // Area: packages
  {
    files: PACKAGES,
    languageOptions: { globals: { ...globals.node } },
  },

  // Area: scripts
  {
    files: SCRIPTS,
    languageOptions: { globals: { ...globals.node } },
    rules: { "no-console": "off" },
  },

  // CLI entry points may print.
  {
    files: CLI_ENTRIES,
    rules: { "no-console": "off" },
  },
);

// Rules planned but not applied. The baseline report counts what they would flag.
export { plannedQuality } from "./eslint/quality.mjs";
