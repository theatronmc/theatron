// One flat config for every TypeScript file in Core. One block per area, so later rule sets
// (import graph, Studio structure, framework rules) add a block here without touching the rest.
import tseslint from "typescript-eslint";
import globals from "globals";
import { theatron } from "./eslint/plugin.mjs";

const ENGINE = ["apps/engine/**/*.ts", "migrations/**/*.ts"];
const STUDIO = ["apps/community-panel/studio/src/**/*.{ts,tsx}"];
const PACKAGES = ["packages/*/src/**/*.{ts,tsx}"];
const SCRIPTS = ["scripts/**/*.ts"];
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
