import { ENGINE_SRC, moduleOf, repoPath, targetOf } from "./engine-paths.mjs";

const ENGINE_ROOT = "apps/engine";

/**
 * Files that assemble the application and may reach into any module: the process bootstrap, the
 * module registry, the ORM entity list and the resource-pack worker providers. Paths are
 * relative to the repository root.
 */
export const COMPOSITION_ROOT = [
  `${ENGINE_SRC}/bootstrap.ts`,
  `${ENGINE_SRC}/module-ports.module.ts`,
  `${ENGINE_SRC}/registered-modules.ts`,
  `${ENGINE_SRC}/community/entities.ts`,
  `${ENGINE_SRC}/resource-pack-worker.providers.ts`,
];

/** Engine tests (`apps/engine/test/`, `*.test.ts`) read module internals to test them. */
const isEngineTest = (file) => file.startsWith(`${ENGINE_ROOT}/test/`) || file.endsWith(".test.ts");

const isEntry = (inside) => inside === "" || inside === "index" || inside === "index.ts";

/** @type {import("eslint").Rule.RuleModule} */
export const enginePublicEntry = {
  meta: {
    type: "problem",
    docs: {
      description: "Refuse an import into another engine module that does not go through its public entry.",
    },
    schema: [
      {
        type: "object",
        properties: { exempt: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
    messages: {
      deepImport:
        "Import the `{{name}}` module through its public entry, `engine/modules/{{name}}`. If the symbol is missing there, export it from `modules/{{name}}/index.ts`, but never a repository: expose a service or a port instead (CODING_STANDARDS.md, section Import graph).",
    },
  },
  create(context) {
    const exempt = new Set(context.options[0]?.exempt ?? COMPOSITION_ROOT);
    const importerPath = repoPath(context.cwd, context.filename);
    if (importerPath === null || exempt.has(importerPath) || isEngineTest(importerPath)) return {};
    const own = moduleOf(importerPath)?.name;

    const check = (node, specifier) => {
      const target = targetOf(importerPath, specifier);
      const entered = target === null ? null : moduleOf(target);
      if (entered === null || entered.name === own || isEntry(entered.inside)) return;
      context.report({ node, messageId: "deepImport", data: { name: entered.name } });
    };
    const fromSource = (node) => {
      if (typeof node.source?.value === "string") check(node, node.source.value);
    };
    return {
      ImportDeclaration: fromSource,
      ExportNamedDeclaration: fromSource,
      ExportAllDeclaration: fromSource,
      ImportExpression(node) {
        if (node.source.type === "Literal" && typeof node.source.value === "string") check(node, node.source.value);
      },
    };
  },
};
