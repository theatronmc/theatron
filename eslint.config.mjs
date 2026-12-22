// One flat config for every TypeScript file in Core: the base rules, the import graph, one block
// per area, the Studio rules from `eslint/studio.mjs` and the quality rules from
// `eslint/quality.mjs`. The quality rules are not applied to the Studio yet; the baseline report
// counts what they would flag there.
import tseslint from "typescript-eslint";
import globals from "globals";
import { importX } from "eslint-plugin-import-x";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import { PROCESS_ENV_SELECTORS } from "./eslint/engine-environment.mjs";
import { engineLayers } from "./eslint/engine-layers.mjs";
import { theatron } from "./eslint/plugin.mjs";
import { plannedQuality } from "./eslint/quality.mjs";
import { studioGraph } from "./eslint/studio.mjs";

const ENGINE = ["apps/engine/**/*.ts", "migrations/**/*.ts"];
const ENGINE_SRC = "apps/engine/src";
// Where raw data access is the job: repositories, the entities and migrations beside them, and the
// database plumbing of the Community application. The shared infrastructure that holds a handle
// does so in these named files only; a new one is added here, with its reason.
const REPOSITORY_FILES = [
  "**/*repository.ts",
  "**/database/**",
  `${ENGINE_SRC}/community/database.ts`,
  `${ENGINE_SRC}/community/orm.ts`,
  // Advisory locks run `pg_advisory_*` statements on a session.
  `${ENGINE_SRC}/shared/advisory-lock.ts`,
  // The transaction helper opens a transaction for a service that holds no `DataSource`.
  `${ENGINE_SRC}/shared/transactions.ts`,
];
// Process entry points: the code that starts a process reads its environment. Everything else
// reads it through the config module, `apps/engine/src/shared/environment/`.
const PROCESS_ENTRIES = [
  "apps/engine/dev-flow.ts",
  `${ENGINE_SRC}/community/main.ts`,
  `${ENGINE_SRC}/community/setup.ts`,
  `${ENGINE_SRC}/community/trust-setup.ts`,
  `${ENGINE_SRC}/community/resource-pack-worker.ts`,
];
const ENGINE_TESTS = ["apps/engine/test/**", "**/*.test.ts"];

const STUDIO_ROOT = "apps/community-panel/studio/src";
const STUDIO = [`${STUDIO_ROOT}/**/*.{ts,tsx}`];
const PACKAGES = ["packages/*/src/**/*.{ts,tsx}"];
const SCRIPTS = ["scripts/**/*.ts"];
// Areas whose import graph must be acyclic. The Studio block enables the rule for itself.
const ACYCLIC = [...ENGINE, ...PACKAGES, ...SCRIPTS];
// Where the quality rules apply. The Studio is not in the list yet.
const QUALITY = [...ENGINE, ...PACKAGES, ...SCRIPTS];
const LINTED = [...ENGINE, ...STUDIO, ...PACKAGES, ...SCRIPTS, "eslint/**/*.ts"];

const ENGINE_PARENT_IMPORT_PATTERN = { group: ["..", "../*", "../**"] };
const PORT_REPOSITORY_MESSAGE =
  "A port declares its own method signatures and does not import the repository that implements it. Write the signatures in the port, and move a type both need into the port file (CODING_STANDARDS.md, section Import graph).";

const ENGINE_PARENT_IMPORT_MESSAGE =
  "Use the `engine/` alias for a file in another folder; a `./` import of a file in the same folder or in a folder below it is fine (CODING_STANDARDS.md, section Import graph).";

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
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ ...ENGINE_PARENT_IMPORT_PATTERN, message: ENGINE_PARENT_IMPORT_MESSAGE }] },
      ],
      "theatron/engine-public-entry": "error",
      "theatron/engine-public-entry-no-repository": "error",
    },
  },

  // Engine: a port does not depend on the type of its implementation.
  {
    files: [`${ENGINE_SRC}/modules/*/ports/**/*.ts`],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { ...ENGINE_PARENT_IMPORT_PATTERN, message: ENGINE_PARENT_IMPORT_MESSAGE },
            {
              group: ["**/database/repositories/**", "**/*.repository", "**/*.repository.ts", "**/*-repository.ts"],
              message: PORT_REPOSITORY_MESSAGE,
            },
          ],
        },
      ],
    },
  },

  // Engine: the environment is read in the config module and in process entry points.
  {
    files: ENGINE,
    ignores: [`${ENGINE_SRC}/shared/environment/**`, ...PROCESS_ENTRIES, ...ENGINE_TESTS],
    rules: { "no-restricted-syntax": ["error", ...PROCESS_ENV_SELECTORS] },
  },

  // Engine: only a repository touches the data. These are the files that are not one.
  {
    files: [`${ENGINE_SRC}/**/*.ts`],
    ignores: REPOSITORY_FILES,
    rules: { "theatron/engine-no-raw-data-access": "error" },
  },

  // Engine layer order: a module imports itself and lower layers only.
  engineLayers(),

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

  // Quality rules.
  ...plannedQuality.map((block) => ({ ...block, files: QUALITY })),

  // CLI entry points may print.
  {
    files: CLI_ENTRIES,
    rules: { "no-console": "off" },
  },
);

// Exported for the baseline report, which counts what the quality rules would flag where they are
// not applied.
export { plannedQuality };
