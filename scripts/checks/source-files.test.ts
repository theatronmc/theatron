import { afterAll, describe, expect, test } from "bun:test";
import { relative } from "node:path";
import { fixtureTree, removeFixtures } from "./fixture-tree.ts";
import { codeLines, compareCodeUnits, isTestFile, isTestOrSpecFile, walk } from "./source-files.ts";

afterAll(removeFixtures);

describe("codeLines", () => {
  test("keeps a /* inside a double-quoted JSX attribute and the lines after it", () => {
    const lines = codeLines(['<input accept="image/*" />', "const color = 1;"].join("\n"), false);
    expect(lines).toEqual(['<input accept="image/*" />', "const color = 1;"]);
  });

  test("keeps // inside a single-quoted string", () => {
    expect(codeLines("const a = 'a//b';", false)).toEqual(["const a = 'a//b';"]);
  });

  test("keeps a URL in a string", () => {
    expect(codeLines('const u = "https://x";', false)).toEqual(['const u = "https://x";']);
  });

  test("keeps // inside a template literal", () => {
    expect(codeLines("const u = `a//b`;", false)).toEqual(["const u = `a//b`;"]);
  });

  test("honours an escaped quote inside a string", () => {
    expect(codeLines('const s = "a\\"/*b"; // gone', false)).toEqual(['const s = "a\\"/*b"; ']);
  });

  test("blanks a real block comment, including across lines", () => {
    expect(codeLines("a /* x */ b\nc /* y\nz */ d", false)).toEqual(["a  b", "c ", " d"]);
  });

  test("blanks a real line comment", () => {
    expect(codeLines("a // gone\nb", false)).toEqual(["a ", "b"]);
  });

  test("css keeps // as code but blanks block comments", () => {
    expect(codeLines("a { b: url(//x); } /* c */", true)).toEqual(["a { b: url(//x); } "]);
  });
});

describe("isTestFile and isTestOrSpecFile", () => {
  test("a spec is a test file only for isTestOrSpecFile", () => {
    expect(isTestFile("a.test.ts")).toBe(true);
    expect(isTestFile("a.spec.ts")).toBe(false);
    expect(isTestOrSpecFile("a.test.tsx")).toBe(true);
    expect(isTestOrSpecFile("a.spec.ts")).toBe(true);
    expect(isTestOrSpecFile("a.ts")).toBe(false);
  });
});

describe("walk", () => {
  const root = fixtureTree({
    "a.ts": "",
    "src/b.ts": "",
    ".next/c.ts": "",
    ".hidden/d.ts": "",
    "node_modules/e/e.ts": "",
    "dist/f.ts": "",
  });
  const found = (skipped?: Parameters<typeof walk>[2]) =>
    walk(root, (name) => name.endsWith(".ts"), skipped)
      .map((file) => relative(root, file))
      .sort(compareCodeUnits);

  test("skips dependency, build and .next folders by default", () => {
    expect(found()).toEqual([".hidden/d.ts", "a.ts", "src/b.ts"]);
  });

  test("skips the names of a set", () => {
    expect(found(new Set(["dist", ".hidden"]))).toEqual([".next/c.ts", "a.ts", "node_modules/e/e.ts", "src/b.ts"]);
  });

  test("skips the names a function accepts", () => {
    expect(found((name) => name.startsWith(".") || name === "node_modules")).toEqual(["a.ts", "dist/f.ts", "src/b.ts"]);
  });
});
