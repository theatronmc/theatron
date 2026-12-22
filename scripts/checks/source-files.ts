// Helpers the check scripts share: walk a source tree and read code without its comments.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const SKIPPED_FOLDERS = new Set(["node_modules", ".next", "dist", "build", ".git"]);
const TEST_FILE = /\.test\.[jt]sx?$/;
const TEST_OR_SPEC_FILE = /\.(test|spec)\.[jt]sx?$/;

export function isTestFile(name: string): boolean {
  return TEST_FILE.test(name);
}

/** @public Like `isTestFile`, and a Playwright `*.spec.ts` as well. */
export function isTestOrSpecFile(name: string): boolean {
  return TEST_OR_SPEC_FILE.test(name);
}

/** Orders strings by UTF-16 code unit, the order of a plain `sort()`, whatever the locale. */
export function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** @public The names `walk` leaves out: a set of exact names, or a test run on each name. */
export type Skipped = ReadonlySet<string> | ((name: string) => boolean);

/** Every file under `dir` whose name `accepts`, skipping dependency and build folders (or what `skipped` names). */
export function walk(dir: string, accepts: (name: string) => boolean, skipped: Skipped = SKIPPED_FOLDERS): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (typeof skipped === "function" ? skipped(name) : skipped.has(name)) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full, accepts, skipped);
    return accepts(name) ? [full] : [];
  });
}

/**
 * The lines of `text` with comments blanked, so a comment that mentions a color or a key is not one.
 * Quoted strings (', ", `) are skipped when looking for a comment start, so `"image/*"` and
 * `"https://x"` stay code. A string ends at its closing quote or at the end of the line.
 */
export function codeLines(text: string, css: boolean): string[] {
  let inBlock = false;
  return text.split("\n").map((line) => {
    let out = "";
    let quote = "";
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inBlock) {
        if (ch === "*" && line[i + 1] === "/") {
          inBlock = false;
          i++;
        }
        continue;
      }
      if (quote) {
        out += ch;
        if (ch === "\\" && i + 1 < line.length) out += line[++i];
        else if (ch === quote) quote = "";
        continue;
      }
      if (ch === "/" && line[i + 1] === "*") {
        inBlock = true;
        i++;
        continue;
      }
      if (!css && ch === "/" && line[i + 1] === "/") break;
      if (ch === "'" || ch === '"' || ch === "`") quote = ch;
      out += ch;
    }
    return out;
  });
}
