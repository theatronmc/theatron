import { afterAll, describe, expect, test } from "bun:test";
import { fixtureTree, removeFixtures, runCheck } from "./fixture-tree.ts";

afterAll(removeFixtures);

const STEPS = `export const STEPS = [
  { name: "unit", commands: [["bun", "run", "test:unit"]] },
  { name: "app", commands: [["bun", "run", "--cwd", "apps/web", "test"]] },
  { name: "engine", cwd: "apps/engine", commands: [["bun", "--no-env-file", "test", "--timeout", "60000", "./test"]] },
];
`;

const WIRED: Record<string, string> = {
  "gate-steps.ts": STEPS,
  "package.json": JSON.stringify({ scripts: { "test:unit": "bun test scripts packages" } }),
  "apps/web/package.json": JSON.stringify({ scripts: { test: "bun test --isolate src" } }),
  "scripts/a.test.ts": "",
  "packages/ui/src/b.test.tsx": "",
  "apps/web/src/c.test.ts": "",
  "apps/engine/test/d.e2e.test.ts": "",
};

function check(files: Record<string, string>, extra: string[] = []) {
  return runCheck("test-wiring.ts", fixtureTree(files), ["--steps", "gate-steps.ts", ...extra]);
}

describe("test-wiring check", () => {
  test("passes when every test file is under a suite root", () => {
    const result = check(WIRED);
    expect(result.output).toContain("test wiring: ok (4 test files, 3 suites)");
    expect(result.status).toBe(0);
  });

  test("refuses a test file outside every suite root", () => {
    const result = check({ ...WIRED, "apps/web/e2e/lost.test.ts": "", "tools/old.test.ts": "" });
    expect(result.status).toBe(1);
    expect(result.output).toContain("tools/old.test.ts");
    expect(result.output).not.toContain("apps/web/src/c.test.ts");
  });

  test("a root is relative to the folder the step runs in", () => {
    const result = check({ ...WIRED, "apps/engine/other/e.test.ts": "" });
    expect(result.status).toBe(1);
    expect(result.output).toContain("apps/engine/other/e.test.ts");
  });

  test("leaves out ignored folders and paths", () => {
    const files = {
      ...WIRED,
      "apps/plugin/x.test.ts": "",
      "scripts/fixtures/y.test.ts": "",
      "node_modules/z/z.test.ts": "",
    };
    expect(check(files).status).toBe(1);
    const result = check(files, ["--ignore", "fixtures", "--ignore", "apps/plugin"]);
    expect(result.output).toContain("4 test files");
    expect(result.status).toBe(0);
  });

  test("follows cd and a glob in a package script", () => {
    const result = check({
      "gate-steps.ts": 'export const STEPS = [{ name: "all", commands: [["bun", "run", "t"]] }];\n',
      "package.json": JSON.stringify({
        scripts: { t: "cd apps/web && bun test 'src/**/*.test.ts' && bun test ../lib" },
      }),
      "apps/web/src/deep/a.test.ts": "",
      "apps/lib/b.test.ts": "",
    });
    expect(result.status).toBe(0);
  });

  test("refuses a root that holds no test file", () => {
    const result = check({
      ...WIRED,
      "package.json": JSON.stringify({ scripts: { "test:unit": "bun test scripts packages gone" } }),
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain("gone");
  });

  test("a bun test with no path runs every test under its folder", () => {
    const result = check({
      "gate-steps.ts": 'export const STEPS = [{ name: "all", commands: [["bun", "test"]] }];\n',
      "a/b.test.ts": "",
    });
    expect(result.status).toBe(0);
  });

  test("refuses a steps module that exports no STEPS", () => {
    const result = check({ "gate-steps.ts": "export const OTHER = [];\n" });
    expect(result.status).toBe(1);
    expect(result.output).toContain("does not export STEPS");
  });

  test("describes every option with --help", () => {
    const result = runCheck("test-wiring.ts", fixtureTree({}), ["--help"]);
    expect(result.status).toBe(0);
    expect(result.output).toContain("--steps <module>");
    expect(result.output).toContain("--ignore <path>");
  });
});
