import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const SKIPPED_FOLDERS = new Set(["node_modules", ".next", "dist", "build", ".git"]);
const TEST_FILE = /\.test\.[jt]sx?$/;
const TEST_OR_SPEC_FILE = /\.(test|spec)\.[jt]sx?$/;

export function isTestFile(name: string): boolean {
  return TEST_FILE.test(name);
}

/** @public */
export function isTestOrSpecFile(name: string): boolean {
  return TEST_OR_SPEC_FILE.test(name);
}

export function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** @public */
export type Skipped = ReadonlySet<string> | ((name: string) => boolean);

export function walk(dir: string, accepts: (name: string) => boolean, skipped: Skipped = SKIPPED_FOLDERS): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (typeof skipped === "function" ? skipped(name) : skipped.has(name)) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full, accepts, skipped);
    return accepts(name) ? [full] : [];
  });
}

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
