import { ENGINE_SRC, repoPath, targetOf } from "./engine-paths.mjs";

const ENTRY = /^apps\/engine\/src\/modules\/[^/]+\/index\.ts$/;

/**
 * The one repository base class that a public entry exports: the tenant seam, which the
 * repositories of other modules extend. It sits beside the tenant context, not under
 * `database/repositories/`, and holds the scoped queries (find, save, update, delete) that every
 * subclass inherits. It is the only exception, named here.
 */
const TENANT_SEAM = {
  file: `${ENGINE_SRC}/modules/tenancy/context/tenant-scoped-repository.ts`,
  className: "TenantScopedRepository",
};

/** A repository file: under `database/repositories/`, or named `*.repository.ts` or `*-repository.ts`. */
const isRepositoryFile = (target) =>
  target !== TENANT_SEAM.file &&
  (/(^|\/)database\/repositories\//.test(target) || /[.-]repository(\.ts)?$/.test(target));

/** @type {import("eslint").Rule.RuleModule} */
export const enginePublicEntryNoRepository = {
  meta: {
    type: "problem",
    docs: {
      description: "Refuse a module's public entry exporting a repository.",
    },
    schema: [],
    messages: {
      repository:
        "The public entry of a module does not export a repository (`{{name}}`). Expose a service method, or a port: an abstract class in `ports/` that the repository implements, bound with `useExisting` in the module, and export that (CODING_STANDARDS.md, section Import graph).",
    },
  },
  create(context) {
    const importerPath = repoPath(context.cwd, context.filename);
    if (importerPath === null || !ENTRY.test(importerPath)) return {};

    const fromRepository = (source) => {
      if (typeof source?.value !== "string") return false;
      const target = targetOf(importerPath, source.value);
      return target !== null && isRepositoryFile(target);
    };
    /** Names this entry imports from a repository file, so `import { X } …; export { X }` is caught too. */
    const imported = new Set();
    const nameOf = (node) => node.exported?.name ?? node.local?.name ?? "*";

    return {
      ImportDeclaration(node) {
        if (!fromRepository(node.source)) return;
        for (const specifier of node.specifiers) imported.add(specifier.local.name);
      },
      ExportAllDeclaration(node) {
        if (fromRepository(node.source)) context.report({ node, messageId: "repository", data: { name: "*" } });
      },
      ExportNamedDeclaration(node) {
        if (node.source) {
          if (!fromRepository(node.source)) return;
          for (const specifier of node.specifiers) {
            context.report({ node: specifier, messageId: "repository", data: { name: nameOf(specifier) } });
          }
          return;
        }
        for (const specifier of node.specifiers) {
          if (imported.has(specifier.local.name)) {
            context.report({ node: specifier, messageId: "repository", data: { name: specifier.local.name } });
          }
        }
        const declaration = node.declaration;
        if (
          declaration?.type === "ClassDeclaration" &&
          /Repository$/.test(declaration.id?.name ?? "") &&
          declaration.id.name !== TENANT_SEAM.className
        ) {
          context.report({ node: declaration, messageId: "repository", data: { name: declaration.id.name } });
        }
      },
    };
  },
};
