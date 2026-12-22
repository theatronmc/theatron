// Helpers the check scripts share: walk a source tree and read code without its comments.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const SKIPPED_FOLDERS = new Set(["node_modules", ".next", "dist", "build", ".git"]);
const TEST_FILE = /\.test\.[jt]sx?$/;

export function isTestFile(name: string): boolean {
  return TEST_FILE.test(name);
}

/** Every file under `dir` whose name `accepts`, skipping dependency and build folders. */
export function walk(
  dir: string,
  accepts: (name: string) => boolean,
  skipped: ReadonlySet<string> = SKIPPED_FOLDERS,
): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (skipped.has(name)) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full, accepts, skipped);
    return accepts(name) ? [full] : [];
  });
}

/** The lines of `text` with comments blanked, so a comment that mentions a color or a key is not one. */
export function codeLines(text: string, css: boolean): string[] {
  let inBlock = false;
  return text.split("\n").map((line) => {
    let rest = line;
    let out = "";
    while (rest.length > 0) {
      if (inBlock) {
        const end = rest.indexOf("*/");
        if (end === -1) return out;
        rest = rest.slice(end + 2);
        inBlock = false;
        continue;
      }
      const start = rest.indexOf("/*");
      if (start === -1) {
        out += rest;
        break;
      }
      out += rest.slice(0, start);
      rest = rest.slice(start + 2);
      inBlock = true;
    }
    return css ? out : out.replace(/(^|\s)\/\/.*$/, "$1");
  });
}
