import path from "node:path";

export const ENGINE_SRC = "apps/engine/src";
const MODULES = `${ENGINE_SRC}/modules`;

const toPosix = (file) => file.split(path.sep).join("/");

export function repoPath(cwd, file) {
  const relative = toPosix(path.relative(cwd, file));
  return relative.startsWith("..") ? null : relative;
}

export function targetOf(importerPath, specifier) {
  if (specifier.startsWith("engine/")) return `${ENGINE_SRC}/${specifier.slice("engine/".length)}`;
  if (specifier.startsWith("repo/")) return specifier.slice("repo/".length);
  if (specifier.startsWith("."))
    return path.posix.normalize(path.posix.join(path.posix.dirname(importerPath), specifier));
  return null;
}

export function moduleOf(target) {
  if (!target.startsWith(`${MODULES}/`)) return null;
  const [name, ...rest] = target.slice(MODULES.length + 1).split("/");
  return { name, inside: rest.join("/") };
}
