import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { AreaReport, BaselineReport } from "./baseline/types.ts";

const SCRIPT = resolve(import.meta.dirname, "baseline.ts");

function repeatedLines(count: number): string {
  return Array.from({ length: count }, (_, index) => `  const value${index} = ${index};`).join("\n");
}

const FIRST_ITEM = "const list: number[] = [];\nexport const first: number = list[0];\n";

const FIXTURE: Record<string, string> = {
  "apps/engine/tsconfig.json": JSON.stringify({
    compilerOptions: {
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      baseUrl: ".",
      paths: { "engine/*": ["./src/*"] },
    },
    include: ["src/**/*.ts"],
  }),
  "apps/engine/src/modules/a/a.ts": [
    'import type { Local } from "./local";',
    'import type { B } from "../b/b";',
    'import type { S } from "../../shared/s";',
    "export type A = { local?: Local; b?: B; s?: S };",
    "",
  ].join("\n"),
  "apps/engine/src/modules/a/local.ts": "export type Local = number;\n",
  "apps/engine/src/modules/a/types.d.ts": "export type Skipped = number;\n",
  "apps/engine/src/modules/a/node_modules/skipped.ts": "export type Skipped = number;\n",
  "apps/engine/src/modules/b/b.ts": 'import type { A } from "engine/modules/a/a";\nexport type B = { a?: A };\n',
  "apps/engine/src/shared/s.ts": [
    'import type { A } from "engine/modules/a/a";',
    'import type { B } from "../modules/b/b";',
    "export type S = { a?: A; b?: B };",
    "",
  ].join("\n"),
  "apps/engine/src/modules/c/c.ts": 'import type { D } from "../d/d";\nexport type C = { d?: D };\n',
  "apps/engine/src/modules/d/d.ts": 'export type D = { e?: import("../e/e").E };\n',
  "apps/engine/src/modules/e/e.ts": 'import type { C } from "../c/c";\nexport type E = { c?: C };\n',
  "apps/engine/src/modules/f/index.ts": "export type F = number;\n",
  "apps/engine/src/modules/g/g.ts": 'import type { F } from "engine/modules/f";\nexport type G = F;\n',
  "apps/engine/src/bootstrap.ts": 'import type { A } from "engine/modules/a/a";\nexport type Root = A;\n',
  "apps/engine/src/community/main.ts": FIRST_ITEM,
  "apps/community-panel/studio/tsconfig.json": JSON.stringify({
    compilerOptions: {
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      jsx: "preserve",
      paths: { "@/*": ["./src/*"] },
    },
    include: ["src/**/*.ts", "src/**/*.tsx"],
  }),
  "apps/community-panel/studio/src/locale.d.ts": "export type Locale = string;\n",
  "apps/community-panel/studio/src/features/alpha/public.ts": "export const alpha = 1;\n",
  "apps/community-panel/studio/src/features/alpha/components/a.ts": "export const a = 1;\n",
  "apps/community-panel/studio/src/features/alpha/components/c.tsx": [
    'import { beta } from "@/features/beta/public";',
    "export const c = beta;",
    "",
  ].join("\n"),
  "apps/community-panel/studio/src/features/beta/public.ts": "export const beta = 1;\n",
  "apps/community-panel/studio/src/features/beta/components/b.ts": [
    'import { alpha } from "@/features/alpha/public";',
    'import { a } from "@/features/alpha/components/a";',
    'import { a as again } from "../../alpha/components/a";',
    "export const b = alpha + a + again;",
    "",
  ].join("\n"),
  "apps/community-panel/studio/src/components/shared.ts": [
    'import { beta } from "@/features/beta/public";',
    'import { a } from "@/features/alpha/components/a";',
    "export const shared = beta + a;",
    "",
  ].join("\n"),
  "apps/community-panel/studio/src/lib/first.ts": FIRST_ITEM,
  "packages/p/src/big.ts": `export function big() {\n${repeatedLines(300)}\n}\n`,
  "packages/p/src/medium.ts": `export const medium = () => {\n${repeatedLines(158)}\n};\n`,
  "packages/p/node_modules/skipped/index.ts": "export const skipped = 1;\n",
  "scripts/commented.ts": [
    "/**",
    " * Copyright 2026 Example.",
    " * Licensed under a made-up license.",
    " */",
    "",
    "// A note that counts.",
    'export const url = "http://example.test//path";',
    "/* Two lines",
    "   in one block */",
    "export const pattern = /\\/\\//;",
    "// eslint-disable-next-line no-console",
    "console.log(url, pattern); // trailing note",
    "// @ts-expect-error not counted",
    'export const bad: number = "x";',
    "",
  ].join("\n"),
  "packages/p/src/lint.ts": [
    "export function check(a) {",
    "  var x = 1;",
    "  // if (x > 1) {",
    "  //   compute(x);",
    "  // }",
    "  return a == x;",
    "}",
    "",
  ].join("\n"),
  // The config uses the parser the repository already has, so the fixture needs no install.
  "eslint.config.mjs": [
    `import * as espree from ${JSON.stringify(import.meta.resolve("espree"))};`,
    "export default [",
    '  { files: ["**/*.ts"], languageOptions: { parser: espree }, rules: { eqeqeq: "error", "no-var": "error" } },',
    "];",
    `export { plannedQuality } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, "../eslint/quality.mjs")).href)};`,
    "",
  ].join("\n"),
  "scripts/ugly.ts": "export const   ugly=1\n",
};

let workDir = "";
let report: BaselineReport;
let stdout = "";

async function runCli(args: string[]): Promise<{ output: string; exitCode: number }> {
  const child = Bun.spawn([process.execPath, SCRIPT, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [output, exitCode] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  return { output, exitCode };
}

function area(name: AreaReport["name"]): AreaReport {
  const found = report.areas.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`No ${name} area in the report`);
  return found;
}

beforeAll(async () => {
  workDir = mkdtempSync(join(tmpdir(), "baseline-fixture-"));
  const root = join(workDir, "repo");
  for (const [path, content] of Object.entries(FIXTURE)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  const out = join(workDir, "out", "baseline.json");
  const result = await runCli(["--root", root, "--out", out]);
  expect(result.exitCode).toBe(0);
  stdout = result.output;
  report = JSON.parse(readFileSync(out, "utf8")) as BaselineReport;
}, 120_000);

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

describe("baseline command", () => {
  test("prints the table and the JSON location", () => {
    expect(stdout).toContain("Engine module graph");
    expect(stdout).toContain("a <-> b");
    expect(stdout).toContain("JSON written to");
  });

  test("counts source files and skips declarations and dependencies", () => {
    expect(report.areas.map((entry) => [entry.name, entry.files])).toEqual([
      ["engine", 11],
      ["studio", 7],
      ["packages", 3],
      ["scripts", 2],
    ]);
  });

  test("reports mutual pairs and longer cycles between engine modules, apart from shared", () => {
    expect(report.engineGraph.mutualPairs).toEqual([{ a: "a", b: "b", aToB: 1, bToA: 1 }]);
    expect(report.engineGraph.cycles).toEqual([
      ["a", "b"],
      ["c", "d", "e"],
    ]);
  });

  test("counts edges across relative, alias and import-type specifiers", () => {
    expect(report.engineGraph.edges).toEqual([
      { from: "a", to: "b", count: 1 },
      { from: "a", to: "shared", count: 1 },
      { from: "b", to: "a", count: 1 },
      { from: "c", to: "d", count: 1 },
      { from: "d", to: "e", count: 1 },
      { from: "e", to: "c", count: 1 },
      { from: "g", to: "f", count: 1 },
      { from: "shared", to: "a", count: 1 },
      { from: "shared", to: "b", count: 1 },
    ]);
  });

  test("counts imports that skip a module's public entry, apart from the composition root", () => {
    expect(report.engineGraph.publicEntryBypasses).toBe(7);
    expect(report.engineGraph.bypassPairs).toContainEqual({ from: "b", to: "a", count: 1 });
    expect(report.engineGraph.bypassPairs).not.toContainEqual(expect.objectContaining({ from: "g" }));
    expect(stdout).toContain("Public-entry bypasses between modules: 7");
  });

  test("reports what shared imports from modules", () => {
    expect(report.engineGraph.sharedIntoModules.map((edge) => edge.to)).toEqual(["a", "b"]);
  });

  test("counts relative imports, and those that leave their module or feature", () => {
    expect(area("engine")).toMatchObject({
      relativeImports: 7,
      relativeCrossingImports: 6,
    });
    expect(area("studio")).toMatchObject({
      relativeImports: 1,
      relativeCrossingImports: 1,
    });
    expect(area("packages")).toMatchObject({ relativeImports: 0 });
  });

  test("counts Studio imports that skip a feature's public entry", () => {
    expect(report.studioBoundaries.publicEntryBypasses).toBe(2);
    expect(report.studioBoundaries.bypassPairs).toEqual([{ from: "beta", to: "alpha", count: 2 }]);
  });

  test("counts imports from shared Studio folders into features", () => {
    expect(report.studioBoundaries.sharedFolderImportsIntoFeatures).toBe(2);
  });

  test("lists the longest functions and counts those over 300 and 150 lines", () => {
    const { functions } = area("packages");
    expect(functions.over300).toBe(1);
    expect(functions.over150).toBe(2);
    expect(functions.top).toEqual([
      { file: "packages/p/src/big.ts", line: 1, name: "big", lines: 302 },
      { file: "packages/p/src/medium.ts", line: 1, name: "medium", lines: 160 },
      { file: "packages/p/src/lint.ts", line: 1, name: "check", lines: 7 },
    ]);
  });

  test("counts comment lines without license headers or tool directives", () => {
    expect(area("scripts").commentLines).toBe(4);
    expect(area("engine").commentLines).toBe(0);
  });

  test("counts files Prettier would change", () => {
    expect(area("scripts").unformattedFiles).toBe(1);
    expect(area("engine").unformattedFiles).toBe(0);
    expect(area("studio").unformattedFiles).toBe(0);
  });

  test("shows the extra errors noUncheckedIndexedAccess finds", () => {
    expect(report.typecheck?.engine).toMatchObject({
      errors: 0,
      errorsWithNoUncheckedIndexedAccess: 1,
    });
    expect(report.typecheck?.studio).toMatchObject({
      errors: 0,
      errorsWithNoUncheckedIndexedAccess: 1,
    });
  });

  test("counts violations per rule with the repository's own config", () => {
    expect(area("packages").lint?.rules).toEqual({ eqeqeq: 1, "no-var": 1 });
    expect(area("engine").lint?.rules).not.toHaveProperty("eqeqeq");
  });

  test("counts planned rules that are off in the config, headline rules even at zero", () => {
    expect(area("packages").lint?.planned).toMatchObject({
      "sonarjs/no-commented-code": 1,
      "max-lines-per-function": 1,
      "sonarjs/cognitive-complexity": 0,
    });
    expect(area("engine").lint?.planned["sonarjs/no-commented-code"]).toBe(0);
    expect(stdout).toContain("Planned rules");
    expect(stdout).toContain("Lint violations per rule");
  });

  test("leaves the lint out with --skip-lint", async () => {
    const out = join(workDir, "no-lint.json");
    const result = await runCli(["--root", join(workDir, "repo"), "--out", out, "--skip-tsc", "--skip-lint"]);
    expect(result.exitCode).toBe(0);
    const skipped = JSON.parse(readFileSync(out, "utf8")) as BaselineReport;
    expect(skipped.lintSeconds).toBeNull();
    expect(skipped.areas.every((entry) => entry.lint === null)).toBe(true);
  }, 60_000);

  test("leaves the typecheck out with --skip-tsc", async () => {
    const out = join(workDir, "skipped.json");
    const result = await runCli(["--root", join(workDir, "repo"), "--out", out, "--skip-tsc", "--skip-lint"]);
    expect(result.exitCode).toBe(0);
    expect((JSON.parse(readFileSync(out, "utf8")) as BaselineReport).typecheck).toBeNull();
  }, 60_000);

  test("refuses an unknown argument", async () => {
    expect((await runCli(["--nope"])).exitCode).not.toBe(0);
  });
});
