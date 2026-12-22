const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const FORBIDDEN_CHARACTERS = /[\\\0:]/;
const STORE_URL_PATH = /^\/(?!\/)[^\\\0\s]*$/;

/** The longest path, in UTF-16 code units, a manifest may name. */
export const MANIFEST_PATH_MAX = 512;
/** The longest file address a manifest may carry. */
export const MANIFEST_URL_MAX = 2048;

/**
 * A relative path that is safe on every platform: no `.`/`..`/empty segment, backslash, NUL, `:`
 * (so no drive prefix), leading slash, or Windows reserved name (`CON`, `NUL.txt`, `COM1`...).
 */
export function isManifestPath(path: unknown): path is string {
  return (
    typeof path === "string" &&
    path.length >= 1 &&
    path.length <= MANIFEST_PATH_MAX &&
    !FORBIDDEN_CHARACTERS.test(path) &&
    !path.startsWith("/") &&
    path.split("/").every((part) => part !== "" && part !== "." && part !== ".." && !WINDOWS_RESERVED.test(part))
  );
}

/**
 * A file's address: a path on the store API origin (one leading `/`, never `//`), so a manifest
 * cannot send the instance credential to another host.
 */
export function isStoreUrlPath(url: unknown): url is string {
  return typeof url === "string" && url.length <= MANIFEST_URL_MAX && STORE_URL_PATH.test(url);
}

/** No two paths may differ only by case, so a manifest installs the same on every filesystem. */
export function hasUniquePaths(files: readonly { path: string }[]): boolean {
  return new Set(files.map((file) => file.path.toLowerCase())).size === files.length;
}
