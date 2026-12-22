// The Studio rules: the import graph (`../` imports, the public entry of a feature, the direction
// between layers) and the structure (route-only `app/`, the feature layout, no barrels, file
// names, `process.env`, UI primitives, queries in views). The block depends only on the Studio
// source root, so another assembly of the Studio reuses it as is. Parts of the Studio are found
// by folder pattern, never by a list of features. The block also holds the import cycle rule, with
// the resolver it and the layer rules need for the `@/` alias, and the framework rule sets: the
// React hooks rules, `@next/next`, `jsx-a11y` and `@tanstack/query`.
import path from "node:path";
import nextPlugin from "@next/eslint-plugin-next";
import pluginQuery from "@tanstack/eslint-plugin-query";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import boundaries from "eslint-plugin-boundaries";
import { importX } from "eslint-plugin-import-x";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";

const CODING_STANDARDS = "CODING_STANDARDS.md, section Studio rules";

const PARENT_IMPORT_MESSAGE = `Use the \`@/\` alias for a file in another folder; a \`./\` import of a file in the same folder or in a folder below it is fine (${CODING_STANDARDS}).`;

const PUBLIC_ENTRY_MESSAGE = `Import another feature through its public entry, \`@/features/<name>/public\`. If the symbol is missing there, export it from that \`public.ts\` (${CODING_STANDARDS}).`;

const FEATURES = ["kernel", "studio-feature", "feature"];

// The fixed subfolders of a feature. The list grows only by amending CODING_STANDARDS.md.
const FEATURE_FOLDERS = new Set([
  "api",
  "components",
  "hooks",
  "stores",
  "types",
  "utils",
  "domain",
  "codec",
  "data",
  "session",
  "ports",
]);

// Files Next reads as a route, or as route metadata, when they sit in `app/`.
const ROUTE_FILES = new Set([
  "page",
  "layout",
  "loading",
  "error",
  "global-error",
  "not-found",
  "template",
  "default",
  "route",
  "robots",
  "sitemap",
  "manifest",
  "opengraph-image",
  "twitter-image",
  "icon",
  "apple-icon",
]);

const KEBAB = "[a-z0-9]+(?:-[a-z0-9]+)*";
const PARAM = "[A-Za-z0-9_]+";
const FOLDER_NAME = new RegExp(
  `^(?:${KEBAB}|_${KEBAB}|\\(${KEBAB}\\)|@${KEBAB}|\\((?:\\.|\\.\\.|\\.\\.\\.)\\)${KEBAB}|\\[${PARAM}\\]|\\[\\.\\.\\.${PARAM}\\]|\\[\\[\\.\\.\\.${PARAM}\\]\\]|\\.well-known)$`,
);
const FILE_PART = new RegExp(`^${KEBAB}$`);

const toKebab = (name) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[_\s]+/g, "-")
    .toLowerCase();

const VIEW_QUERY_HOOKS = [
  "useQuery",
  "useQueries",
  "useMutation",
  "useInfiniteQuery",
  "useSuspenseQuery",
  "useSuspenseQueries",
  "useSuspenseInfiniteQuery",
];

const SHARED_COMPONENTS = "@apeyron-engineering/shared-components";

const APP_MESSAGE = (rel) =>
  `\`${rel}\` is not a Next route file. \`app/\` holds route files and route-private folders (\`_components/\`) only. Move the code into the feature that owns it, or into a route-private folder next to its route (${CODING_STANDARDS}).`;

const UI_MESSAGE = `Import UI primitives through \`@/components/ui\`: add or extend the wrapper there and import that. Only the motion primitives (\`${SHARED_COMPONENTS}/motion\`) are imported directly (${CODING_STANDARDS}).`;

const VIEW_QUERY_MESSAGE = `A view component does not call \`useQuery\` or \`useMutation\` (or their infinite, suspense and \`useQueries\` variants). Put the query in the feature's \`api/\`, wrap it in a hook in \`hooks/\`, and call that hook (${CODING_STANDARDS}).`;

const PROCESS_ENV_MESSAGE = `Read the variable in \`config/env.ts\` and import \`env\` from \`@/config/env\`; \`process.env\` is read nowhere else (${CODING_STANDARDS}).`;

/** A plugin's recommended rules, every one of them an error. A rule a preset turns off stays off. */
const asErrors = (rules) =>
  Object.fromEntries(
    Object.entries(rules).map(([name, setting]) => {
      const [level, ...options] = Array.isArray(setting) ? setting : [setting];
      return [name, level === "off" || level === 0 ? "off" : ["error", ...options]];
    }),
  );

/** The import and re-export sources of a file, with the node that carries each. */
function sourcesOf(visit) {
  const check = (node) => {
    if (typeof node.source?.value === "string") visit(node, node.source.value);
  };
  return {
    ImportDeclaration: check,
    ExportNamedDeclaration: check,
    ExportAllDeclaration: check,
    ImportExpression(node) {
      if (node.source.type === "Literal" && typeof node.source.value === "string") visit(node, node.source.value);
    },
  };
}

const START = { line: 1, column: 0 };
const report = (context, node, message) => context.report({ node, messageId: "m", data: { message } });
const reportFile = (context, message) =>
  context.report({ loc: { start: START, end: START }, messageId: "m", data: { message } });
const rule = (create) => ({
  meta: { type: "problem", schema: [], messages: { m: "{{ message }}" } },
  create,
});

/** The path segments of the file under the Studio root, or `null` for a file outside it. */
function segmentsUnder(rootDir, file) {
  const rel = path.relative(rootDir, file);
  return rel.startsWith("..") ? null : rel.split(path.sep);
}

/**
 * Structure rules of the Studio. They are plain ESLint rules held in this file so that the whole
 * Studio rule block is one file.
 */
function structureRules(root) {
  // ESLint may run from the repository root (`eslint .`) or from the Studio folder (`next build`),
  // so the root is found in the file's own path and not resolved against the working directory.
  const marker = `/${root.replace(/^\.\//, "")}/`;
  const rootDirOf = (context) => {
    const at = context.filename.split(path.sep).join("/").lastIndexOf(marker);
    return at === -1 ? path.resolve(context.cwd, root) : context.filename.slice(0, at + marker.length - 1);
  };

  /** Where an import points, as a path, for an `@/` alias or a relative import. */
  const resolveSource = (rootDir, file, source) => {
    if (source.startsWith("@/")) return path.join(rootDir, source.slice(2));
    if (source.startsWith(".")) return path.resolve(path.dirname(file), source);
    return null;
  };

  return {
    "app-routes-only": rule((context) => {
      const rootDir = rootDirOf(context);
      return {
        Program() {
          const segments = segmentsUnder(rootDir, context.filename);
          if (segments?.[0] !== "app") return;
          const inside = segments.slice(1);
          const folders = inside.slice(0, -1);
          if (folders.some((folder) => folder.startsWith("_"))) return;
          const [name = ""] = (inside.at(-1) ?? "").split(".");
          if (ROUTE_FILES.has(name)) return;
          reportFile(context, APP_MESSAGE(segments.join("/")));
        },
      };
    }),

    "route-private": rule((context) => {
      const rootDir = rootDirOf(context);
      const appDir = path.join(rootDir, "app");
      /** The route folder that owns the private folder a path goes through, if any. */
      const ownerOf = (target) => {
        const segments = segmentsUnder(appDir, target);
        if (segments === null) return null;
        const index = segments.findIndex((segment, at) => at < segments.length - 1 && segment.startsWith("_"));
        return index === -1 ? null : path.join(appDir, ...segments.slice(0, index));
      };
      return sourcesOf((node, source) => {
        const target = resolveSource(rootDir, context.filename, source);
        const owner = target === null ? null : ownerOf(target);
        if (owner === null) return;
        const inside = path.relative(owner, path.dirname(context.filename));
        if (!inside.startsWith("..") && !path.isAbsolute(inside)) return;
        report(
          context,
          node,
          `\`${source}\` is private to the route that owns it (a folder that starts with \`_\`). Use it only from that route and the routes below it. Code that two routes use moves to a feature (${CODING_STANDARDS}).`,
        );
      });
    }),

    "feature-layout": rule((context) => {
      const rootDir = rootDirOf(context);
      return {
        Program() {
          const segments = segmentsUnder(rootDir, context.filename);
          if (segments?.[0] !== "features") return;
          const [, feature, folder, ...rest] = segments;
          if (feature === undefined) return;
          const listed = `\`${[...FEATURE_FOLDERS].join("\`, \`")}\``;
          if (folder === undefined) {
            reportFile(
              context,
              `\`features/\` holds feature folders only, but \`${feature}\` is a file. Put the code in a feature (${CODING_STANDARDS}).`,
            );
          } else if (rest.length === 0) {
            if (/^public\.tsx?$/.test(folder)) return;
            reportFile(
              context,
              `\`features/${feature}/${folder}\` is a loose file at the feature root. Only \`public.ts\` sits there. Move it into one of ${listed} (${CODING_STANDARDS}).`,
            );
          } else if (!FEATURE_FOLDERS.has(folder)) {
            reportFile(
              context,
              `\`features/${feature}/${folder}/\` is not a feature folder. A feature has ${listed} only. Move the file into one of them, or amend the list in ${CODING_STANDARDS}.`,
            );
          }
        },
      };
    }),

    "no-barrel": rule((context) => {
      const rootDir = rootDirOf(context);
      const BARREL = `Do not add a barrel or a re-export shim. Import the file that owns the symbol. Only a feature's \`public.ts\` and a \`components/ui\` wrapper re-export (${CODING_STANDARDS}).`;
      return {
        Program(program) {
          const segments = segmentsUnder(rootDir, context.filename);
          if (segments === null) return;
          const file = segments.at(-1) ?? "";
          if (/^index\.[cm]?[jt]sx?$/.test(file)) {
            reportFile(context, `\`${segments.join("/")}\` is an index file. ${BARREL}`);
            return;
          }
          const allowed = /^public\.tsx?$/.test(file) || (segments[0] === "components" && segments[1] === "ui");
          const statements = program.body;
          const reExportsOnly =
            statements.length > 0 &&
            statements.every(
              (statement) =>
                (statement.type === "ExportAllDeclaration" || statement.type === "ExportNamedDeclaration") &&
                statement.source !== null,
            );
          if (reExportsOnly && !allowed) {
            reportFile(context, `\`${segments.join("/")}\` only re-exports other files. ${BARREL}`);
          }
        },
      };
    }),

    "kebab-case-names": rule((context) => {
      const rootDir = rootDirOf(context);
      return {
        Program() {
          const segments = segmentsUnder(rootDir, context.filename);
          if (segments === null) return;
          const folders = segments.slice(0, -1);
          const [name = "", ...middle] = (segments.at(-1) ?? "").split(".").slice(0, -1);
          const badFolder = folders.find((folder) => !FOLDER_NAME.test(folder));
          const badFile = [name, ...middle].find((part) => !FILE_PART.test(part));
          const bad = badFolder ?? (badFile === undefined ? undefined : segments.at(-1));
          if (bad === undefined) return;
          const [head = ""] = bad.split(".");
          const rename = badFolder === undefined ? `${toKebab(head)}${bad.slice(head.length)}` : toKebab(bad);
          reportFile(
            context,
            `\`${bad}\` is not kebab-case. Rename it, for example to \`${rename}\`. Next route segments (\`(group)\`, \`[param]\`, \`@slot\`, \`_private\`), middle extensions (\`*.test.tsx\`) and \`.well-known\` are allowed (${CODING_STANDARDS}).`,
          );
        },
      };
    }),
  };
}

/**
 * The framework rule sets. `react-hooks` is the two hook rules only: the React Compiler rules of
 * its recommended preset are not used. `@next/next` is the recommended and core-web-vitals presets
 * (`no-html-link-for-pages` reads a `pages/` folder, which an App Router Studio does not have).
 * `jsx-a11y` is the recommended preset, with the Studio's own input components as label controls
 * and a focusable `application` surface that takes `onKeyDown`.
 * The query key rule accepts the engine client, `api` and its raw-response form `request`, as a
 * dependency the key does not carry: the client is bound to the workspace and the key already
 * holds the tenant.
 */
function frameworkRules(files) {
  return [
    {
      files,
      plugins: { "react-hooks": reactHooks },
      rules: { "react-hooks/rules-of-hooks": "error", "react-hooks/exhaustive-deps": "error" },
    },
    {
      files,
      plugins: { "@next/next": nextPlugin },
      rules: {
        ...asErrors(nextPlugin.configs.recommended.rules),
        ...asErrors(nextPlugin.configs["core-web-vitals"].rules),
        "@next/next/no-html-link-for-pages": "off",
      },
    },
    {
      files,
      plugins: { "jsx-a11y": jsxA11y },
      rules: {
        ...asErrors(jsxA11y.flatConfigs.recommended.rules),
        // jsx-a11y counts `application` as a non-interactive role. The allowance is for a surface
        // that takes the keyboard itself, which CODING_STANDARDS gives that role: it may be
        // focusable, and a `div` may take `onKeyDown`.
        "jsx-a11y/no-noninteractive-tabindex": [
          "error",
          { tags: [], roles: ["tabpanel", "application"], allowExpressionValues: true },
        ],
        "jsx-a11y/no-noninteractive-element-interactions": [
          "error",
          {
            ...jsxA11y.flatConfigs.recommended.rules["jsx-a11y/no-noninteractive-element-interactions"][1],
            div: ["onKeyDown"],
          },
        ],
        "jsx-a11y/label-has-associated-control": [
          "error",
          { controlComponents: ["Input", "Textarea", "StoryTextField"], allowExpressionValues: true },
        ],
      },
    },
    {
      files,
      plugins: { "@tanstack/query": pluginQuery },
      rules: {
        ...asErrors(pluginQuery.configs["flat/recommended"][0].rules),
        "@tanstack/query/exhaustive-deps": ["error", { allowlist: { variables: ["api", "request"], types: [] } }],
      },
    },
  ];
}

/**
 * @param {string} root Studio source root, relative to the repository root, for example
 *   `apps/community-panel/studio/src`.
 * @param {string} [project] The tsconfig that maps the `@/` alias, relative to where ESLint runs.
 */
export function studioGraph(root, project = "./tsconfig.lint.json") {
  const files = [`${root}/**/*.{ts,tsx}`];

  const elements = [
    { type: "app", mode: "full", pattern: [`${root}/app/**`, `${root}/*.{ts,tsx}`] },
    { type: "kernel", mode: "full", pattern: `${root}/features/authoring-kernel/**` },
    { type: "studio-feature", mode: "full", pattern: `${root}/features/studio-*/**`, capture: ["name"] },
    { type: "feature", mode: "full", pattern: `${root}/features/*/**`, capture: ["name"] },
    { type: "shared", mode: "full", pattern: `${root}/**` },
  ];

  const notPublicEntry = `!${root}/features/*/public.{ts,tsx}`;
  const sameFeature = { captured: { name: "{{ from.captured.name }}" } };
  const direction = {
    default: "disallow",
    message: `{{ from.type }} code ({{ from.path }}) may not import {{ to.type }} code ({{ to.path }}). Move the shared piece down to the shared layer, into authoring-kernel (Studio features only), or compose the features in \`app\` (${CODING_STANDARDS}, direction table).`,
    rules: [
      { from: { type: "app" }, allow: { to: { type: "*" } } },
      { from: { type: "shared" }, allow: { to: { type: "shared" } } },
      { from: { type: "kernel" }, allow: { to: { type: ["shared", "kernel"] } } },
      {
        from: { type: "studio-feature" },
        allow: [{ to: { type: ["shared", "kernel"] } }, { to: { type: "studio-feature", ...sameFeature } }],
      },
      {
        from: { type: "feature" },
        allow: [{ to: { type: "shared" } }, { to: { type: "feature", ...sameFeature } }],
      },
      // Last match wins: where the direction allows a feature, only its public entry is
      // reachable. A pair the direction refuses keeps the direction message. Imports inside
      // one feature are not checked.
      {
        from: { type: "app" },
        disallow: { to: { type: FEATURES, path: notPublicEntry } },
        message: PUBLIC_ENTRY_MESSAGE,
      },
      {
        from: { type: "studio-feature" },
        disallow: { to: { type: "kernel", path: notPublicEntry } },
        message: PUBLIC_ENTRY_MESSAGE,
      },
    ],
  };

  const parentPattern = { group: ["..", "../*", "../**"], message: PARENT_IMPORT_MESSAGE };
  // Everything but the motion primitives, which are not UI primitives.
  const uiPattern = {
    group: [`${SHARED_COMPONENTS}/**`, `!${SHARED_COMPONENTS}/motion`, `!${SHARED_COMPONENTS}/motion/**`],
    message: UI_MESSAGE,
  };
  const uiPackage = { name: SHARED_COMPONENTS, message: UI_MESSAGE };
  const viewQuery = {
    name: "@tanstack/react-query",
    importNames: VIEW_QUERY_HOOKS,
    message: VIEW_QUERY_MESSAGE,
  };
  // A view is a file in a `components/` folder, or in `app/`, other than a test.
  const viewFiles = [`${root}/**/components/**/*.{ts,tsx}`, `${root}/app/**/*.{ts,tsx}`];
  const notViews = [`${root}/**/*.test.{ts,tsx}`];
  const uiFolder = `${root}/components/ui/**`;

  return [
    {
      files,
      plugins: { "import-x": importX },
      settings: {
        "import/resolver": { typescript: { project } },
        "import-x/extensions": [".ts", ".tsx", ".mts", ".js", ".mjs"],
        "import-x/parsers": { "@typescript-eslint/parser": [".ts", ".tsx", ".mts"] },
        "import-x/resolver-next": [createTypeScriptImportResolver({ project })],
      },
      rules: { "import-x/no-cycle": "error" },
    },
    ...frameworkRules(files),
    {
      files,
      rules: {
        // Dynamic imports. Static ones are `no-restricted-imports` below. A later block
        // replaces the options of an earlier one, so each import block repeats the parent pattern.
        "no-restricted-syntax": [
          "error",
          {
            selector: "ImportExpression > Literal[value=/^\\.\\.(\\/|$)/]",
            message: PARENT_IMPORT_MESSAGE,
          },
        ],
      },
    },
    {
      files,
      ignores: [`${root}/config/env.ts`],
      rules: {
        "no-restricted-properties": ["error", { object: "process", property: "env", message: PROCESS_ENV_MESSAGE }],
      },
    },
    {
      files,
      ignores: [uiFolder],
      rules: { "no-restricted-imports": ["error", { patterns: [parentPattern, uiPattern], paths: [uiPackage] }] },
    },
    // `components/ui` is the one door to primitives, so it imports them.
    {
      files: [uiFolder],
      rules: { "no-restricted-imports": ["error", { patterns: [parentPattern] }] },
    },
    {
      files: viewFiles,
      ignores: [...notViews, uiFolder],
      rules: {
        "no-restricted-imports": ["error", { patterns: [parentPattern, uiPattern], paths: [uiPackage, viewQuery] }],
      },
    },
    {
      files,
      plugins: { "studio-structure": { rules: structureRules(root) } },
      rules: {
        "studio-structure/app-routes-only": "error",
        "studio-structure/route-private": "error",
        "studio-structure/feature-layout": "error",
        "studio-structure/no-barrel": "error",
        "studio-structure/kebab-case-names": "error",
      },
    },
    {
      files,
      plugins: { boundaries },
      settings: {
        "boundaries/include": files,
        "boundaries/elements": elements,
      },
      rules: {
        "boundaries/no-unknown": "off",
        "boundaries/no-unknown-files": "off",
        "boundaries/dependencies": ["error", direction],
      },
    },
  ];
}
