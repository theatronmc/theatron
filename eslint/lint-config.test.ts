// The lint config is code, so its rules are tested like code: one refused and one allowed case
// per rule, linted through the same config `bun run lint` uses. Later rule sets add their cases
// here.
import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import path from "node:path";
import { ESLint } from "eslint";

const ROOT = path.resolve(import.meta.dir, "..");
const eslint = new ESLint({ cwd: ROOT });

/** First real file of an area. Typed linting needs a file the lint tsconfig includes; the text
 * under test replaces its content. */
function areaFile(pattern: string): string {
  const [first] = [...new Glob(pattern).scanSync({ cwd: ROOT })].sort();
  if (first === undefined) throw new Error(`No file matches ${pattern}`);
  return path.join(ROOT, first);
}

const AREAS = {
  engine: areaFile("apps/engine/src/shared/**/*.ts"),
  engineTest: areaFile("apps/engine/test/*.ts"),
  studio: areaFile("apps/community-panel/studio/src/lib/*.ts"),
  packages: areaFile("packages/store-contract/src/*.ts"),
  scripts: areaFile("scripts/*.ts"),
};
const CLI_ENTRY = path.join(ROOT, "apps/engine/src/community/setup.ts");

async function lint(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath });
  if (result === undefined) throw new Error("ESLint returned no result");
  return result.messages;
}

async function ruleIds(code: string, filePath = AREAS.engine) {
  return (await lint(code, filePath)).map((message) => message.ruleId);
}

describe("no-explicit-any", () => {
  test("refuses any", async () => {
    expect(await ruleIds("export const a: any = 1;\n")).toContain("@typescript-eslint/no-explicit-any");
  });
  test("allows unknown", async () => {
    expect(await ruleIds("export const a: unknown = 1;\n")).toEqual([]);
  });
});

describe("no-floating-promises", () => {
  const declaration = "async function load(): Promise<void> {}\n";
  test("refuses a promise that is dropped", async () => {
    expect(await ruleIds(`${declaration}export function run(): void {\n  load();\n}\n`)).toContain(
      "@typescript-eslint/no-floating-promises",
    );
  });
  test("allows an awaited promise and an explicit void", async () => {
    const code = `${declaration}export async function run(): Promise<void> {\n  await load();\n  void load();\n}\n`;
    expect(await ruleIds(code)).toEqual([]);
  });
});

describe("no-unused-vars", () => {
  test("refuses an unused variable and an unused argument", async () => {
    const code = "const unused = 1;\nexport const f = (arg: number) => 2;\n";
    const ids = await ruleIds(code);
    expect(ids.filter((id) => id === "@typescript-eslint/no-unused-vars")).toHaveLength(2);
  });
  test("allows an unused argument that starts with an underscore", async () => {
    expect(await ruleIds("export const f = (_arg: number) => 2;\n")).toEqual([]);
  });
});

describe("no-unnecessary-type-assertion", () => {
  test("refuses an assertion that changes nothing", async () => {
    const code = 'const text: string = "a";\nexport const same = text as string;\n';
    expect(await ruleIds(code)).toContain("@typescript-eslint/no-unnecessary-type-assertion");
  });
  test("allows an assertion that narrows", async () => {
    const code = "declare const value: string | undefined;\nexport const text = value as string;\n";
    expect(await ruleIds(code)).toEqual([]);
  });
});

describe("consistent-type-imports", () => {
  test("refuses a value import used only as a type", async () => {
    const code = 'import { Stats } from "node:fs";\nexport const size = (stats: Stats) => stats.size;\n';
    expect(await ruleIds(code)).toContain("@typescript-eslint/consistent-type-imports");
  });
  test("allows import type", async () => {
    const code = 'import type { Stats } from "node:fs";\nexport const size = (stats: Stats) => stats.size;\n';
    expect(await ruleIds(code)).toEqual([]);
  });
});

describe("eqeqeq", () => {
  test("refuses loose equality", async () => {
    const code = "export const isNone = (value: number | null) => value == null;\n";
    expect(await ruleIds(code)).toContain("eqeqeq");
  });
  test("allows strict equality", async () => {
    const code = "export const isNone = (value: number | null) => value === null;\n";
    expect(await ruleIds(code)).toEqual([]);
  });
});

describe("no-console", () => {
  const code = 'console.log("hello");\n';
  test("refuses console in the engine, Studio and packages", async () => {
    for (const file of [AREAS.engine, AREAS.engineTest, AREAS.studio, AREAS.packages]) {
      expect(await ruleIds(code, file)).toContain("no-console");
    }
  });
  test("allows console in scripts and in CLI entry files", async () => {
    expect(await ruleIds(code, AREAS.scripts)).toEqual([]);
    expect(await ruleIds(code, CLI_ENTRY)).toEqual([]);
  });
});

describe("todo-reference", () => {
  test("refuses a TODO with no issue and says how to fix it", async () => {
    const [message] = await lint("// TODO: later\nexport const a = 1;\n", AREAS.engine);
    expect(message?.ruleId).toBe("theatron/todo-reference");
    expect(message?.message).toContain("TODO(theatronmc/theatron#<issue number>)");
  });
  test("refuses FIXME and XXX", async () => {
    const ids = await ruleIds("// FIXME later\n/* XXX later */\nexport const a = 1;\n");
    expect(ids.filter((id) => id === "theatron/todo-reference")).toHaveLength(2);
  });
  test("allows a TODO that names its issue", async () => {
    expect(await ruleIds("// TODO(theatronmc/theatron#12): later\nexport const a = 1;\n")).toEqual([]);
  });
});

describe("unused disable directives", () => {
  test("refuses a directive that disables nothing", async () => {
    const messages = await lint("// eslint-disable-next-line no-console\nexport const a = 1;\n", AREAS.engine);
    expect(messages.map((message) => message.message)).toEqual([
      expect.stringContaining("Unused eslint-disable directive"),
    ]);
  });
  test("allows a directive that disables a reported problem", async () => {
    const code = '// eslint-disable-next-line no-console -- TODO(theatronmc/theatron#12)\nconsole.log("a");\n';
    expect(await ruleIds(code)).toEqual([]);
  });
});

describe("areas", () => {
  test("every area is linted with the typed rules", async () => {
    for (const file of Object.values(AREAS)) {
      expect(await ruleIds("export const a: any = 1;\n", file)).toContain("@typescript-eslint/no-explicit-any");
    }
  });
});
