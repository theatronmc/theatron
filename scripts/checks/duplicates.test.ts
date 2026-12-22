import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fixtureTree, removeFixtures, runCheck } from "./fixture-tree.ts";

afterAll(removeFixtures);

const CONFIG = readFileSync(resolve(import.meta.dirname, "../../.jscpd.json"), "utf8");

function copyable(name: string): string {
  return `export function ${name}(input: { items: string[]; limit: number; prefix: string }): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of input.items) {
    const trimmed = item.trim().toLowerCase();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    if (result.length >= input.limit) break;
    result.push(input.prefix + ":" + trimmed);
  }
  return result.sort((left, right) => left.localeCompare(right));
}
`;
}

function check(files: Record<string, string>) {
  return runCheck("duplicates.ts", fixtureTree({ ".jscpd.json": CONFIG, ...files }), []);
}

describe("duplicates check", () => {
  test("passes a tree with no copied block", () => {
    const result = check({ "src/a.ts": copyable("first"), "src/b.ts": "export const two = 2;\n" });
    expect(result.output).toContain("duplicates: ok");
    expect(result.status).toBe(0);
  });

  test("refuses a block copied into a second file, names both places and the fix", () => {
    const result = check({ "src/a.ts": copyable("first"), "src/b.ts": copyable("second") });
    expect(result.status).toBe(1);
    expect(result.output).toContain("src/a.ts:");
    expect(result.output).toContain("src/b.ts:");
    expect(result.output).toContain("How to fix: move the shared code");
  });

  test("refuses a block copied inside one file", () => {
    const result = check({ "src/a.ts": copyable("first") + "\n" + copyable("second") });
    expect(result.status).toBe(1);
    expect(result.output).toContain("src/a.ts:");
  });

  test("leaves a fixtures folder out", () => {
    const result = check({ "src/a.ts": copyable("first"), "fixtures/b.ts": copyable("second") });
    expect(result.status).toBe(0);
  });

  test("fails when the config is missing", () => {
    const result = runCheck("duplicates.ts", fixtureTree({ "src/a.ts": "export {};\n" }), []);
    expect(result.status).toBe(1);
    expect(result.output).toContain(".jscpd.json is missing");
  });

  test("describes its option with --help", () => {
    const result = runCheck("duplicates.ts", fixtureTree({}), ["--help"]);
    expect(result.status).toBe(0);
    expect(result.output).toContain("--root <dir>");
  });
});
