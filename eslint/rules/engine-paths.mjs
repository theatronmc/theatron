import path from "node:path";

/** Repository-relative root of the engine source. */
export const ENGINE_SRC = "apps/engine/src";
/** Repository-relative folder that holds the engine modules. */
const MODULES = `${ENGINE_SRC}/modules`;

const toPosix = (file) => file.split(path.sep).join("/");

/** The path of `file` under the repository root, which is where ESLint runs, or `null` outside it. */
export function repoPath(cwd, file) {
  const relative = toPosix(path.relative(cwd, file));
  return relative.startsWith("..") ? null : relative;
}

/** The file an import specifier names, under the repository root, or `null` for a package. */
export function targetOf(importerPath, specifier) {
  if (specifier.startsWith("engine/")) return `${ENGINE_SRC}/${specifier.slice("engine/".length)}`;
  if (specifier.startsWith("repo/")) return specifier.slice("repo/".length);
  if (specifier.startsWith("."))
    return path.posix.normalize(path.posix.join(path.posix.dirname(importerPath), specifier));
  return null;
}

/** The module and the path inside it for a target under `modules/`, or `null`. */
export function moduleOf(target) {
  if (!target.startsWith(`${MODULES}/`)) return null;
  const [name, ...rest] = target.slice(MODULES.length + 1).split("/");
  return { name, inside: rest.join("/") };
}
