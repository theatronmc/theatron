import { afterAll, describe, expect, test } from "bun:test";
import { fixtureTree, removeFixtures, runCheck } from "./fixture-tree.ts";

afterAll(removeFixtures);

const ALLOW = "allow.json";

function check(files: Record<string, string>, extra: string[] = []) {
  const root = fixtureTree({ [ALLOW]: "[]", ...files });
  return runCheck("design-tokens.ts", root, ["--src", "src", "--allowlist", ALLOW, ...extra]);
}

describe("design-tokens check", () => {
  test("passes a tree that uses tokens only", () => {
    const result = check({
      "src/card.tsx": 'export const Card = () => <div className="bg-surface text-foreground" />;\n',
      "src/styles.css":
        ":root {\n  --brand: #5865f2;\n  --shadow:\n    0 1px 2px rgb(0 0 0 / 0.5),\n    0 4px 8px oklch(0.2 0 0);\n}\n.a { color: var(--brand); }\n",
    });
    expect(result.output).toContain("design tokens: ok");
    expect(result.status).toBe(0);
  });

  test("refuses a hex color and names the file and line", () => {
    const result = check({ "src/card.tsx": 'const a = 1;\nexport const color = "#1a1a1a";\n' });
    expect(result.status).toBe(1);
    expect(result.output).toContain("src/card.tsx:2");
    expect(result.output).toContain("#1a1a1a");
  });

  test("refuses a Tailwind arbitrary color", () => {
    const result = check({ "src/card.tsx": 'export const c = <div className="rounded bg-[#c6c6c6] p-2" />;\n' });
    expect(result.status).toBe(1);
    expect(result.output).toContain("Tailwind arbitrary color #c6c6c6");
  });

  test("refuses rgb, hsl and oklch literals", () => {
    const result = check({
      "src/a.ts":
        'export const a = "rgb(10, 20, 30)";\nexport const b = `hsl(${hue} 50% 50%)`;\nexport const c = "oklch(0.5 0.1 200)";\n',
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain("rgb(10, 20, 30)");
    expect(result.output).toContain("hsl(");
    expect(result.output).toContain("oklch(0.5 0.1 200)");
  });

  test("refuses a Tailwind palette class", () => {
    const result = check({ "src/a.tsx": 'export const c = <p className="text-emerald-500" />;\n' });
    expect(result.status).toBe(1);
    expect(result.output).toContain("Tailwind palette color text-emerald-500");
  });

  test("tells a black or white scrim from a color, whatever separates the channels", () => {
    const scrims = check({
      "src/a.ts":
        'export const a = ["rgb(0 0 0 / 0.5)", "rgb(255 255 255 / 0.2)", "rgba(255,255,255,0.1)", "rgba(0 , 0 , 0 , 1)"];\n',
    });
    expect(scrims.status).toBe(0);
    const color = check({ "src/a.ts": 'export const a = "rgb(0 0 1 / 0.5)";\n' });
    expect(color.status).toBe(1);
    expect(color.output).toContain("rgb(0 0 1 / 0.5)");
  });

  test("reads a long run of spaces in a color function in linear time", () => {
    const started = performance.now();
    const result = check({ "src/a.ts": `export const a = "rgb(0${" ".repeat(200_000)}x)";\n` });
    expect(result.status).toBe(1);
    expect(performance.now() - started).toBeLessThan(3000);
  });

  test("lets a scrim and a color built from a token through", () => {
    const result = check({
      "src/a.ts":
        'export const a = "rgba(0, 0, 0, 0.5)";\nexport const b = "rgb(var(--x) / 0.5)";\nexport const c = "color-mix(in oklch, var(--x) 20%, transparent)";\n',
    });
    expect(result.status).toBe(0);
  });

  test("ignores comments and test files", () => {
    const result = check({
      "src/a.ts": "// was #ff0000\n/*\n * #00ff00\n */\nexport const a = 1; // old #0000ff\n",
      "src/a.test.ts": 'export const colors = ["#123456"];\n',
    });
    expect(result.status).toBe(0);
  });

  test("refuses a raw color in CSS outside a token declaration", () => {
    const result = check({ "src/styles.css": ".card {\n  background: #101010;\n}\n" });
    expect(result.status).toBe(1);
    expect(result.output).toContain("src/styles.css:2");
  });

  test("lets an allowlisted file hold raw colors", () => {
    const root = fixtureTree({
      "colors.json": JSON.stringify([{ path: "src/palette.ts", reason: "game palette" }]),
      "src/palette.ts": 'export const red = "#FF5555";\n',
    });
    const result = runCheck("design-tokens.ts", root, ["--src", "src", "--allowlist", "colors.json"]);
    expect(result.status).toBe(0);
  });

  test("refuses an allowlist entry without a reason", () => {
    const root = fixtureTree({
      "colors.json": JSON.stringify([{ path: "src/palette.ts", reason: " " }]),
      "src/palette.ts": 'export const red = "#FF5555";\n',
    });
    const result = runCheck("design-tokens.ts", root, ["--src", "src", "--allowlist", "colors.json"]);
    expect(result.status).toBe(1);
    expect(result.output).toContain('needs a "path" and a non-empty "reason"');
  });

  test("refuses a stale allowlist entry", () => {
    const root = fixtureTree({
      "colors.json": JSON.stringify([{ path: "src/palette.ts", reason: "game palette" }]),
      "src/palette.ts": "export const red = 1;\n",
    });
    const result = runCheck("design-tokens.ts", root, ["--src", "src", "--allowlist", "colors.json"]);
    expect(result.status).toBe(1);
    expect(result.output).toContain("Remove the entry");
  });

  test("checks the contrast of token pairs", () => {
    const tokens =
      ":root {\n  --background: oklch(0.15 0 0);\n  --foreground: oklch(0.95 0 0);\n  --dim: oklch(0.25 0 0);\n  --alias: var(--dim);\n}\n";
    const pairs = (fg: string) =>
      JSON.stringify({ tokens: "tokens.css", pairs: [{ fg, bg: "background", floor: 4.5, why: "body text" }] });
    const passing = check({ "src/a.ts": "export {};\n", "tokens.css": tokens, "pairs.json": pairs("foreground") }, [
      "--contrast",
      "pairs.json",
    ]);
    expect(passing.output).toContain("1 contrast pairs");
    expect(passing.status).toBe(0);
    const failing = check({ "src/a.ts": "export {};\n", "tokens.css": tokens, "pairs.json": pairs("alias") }, [
      "--contrast",
      "pairs.json",
    ]);
    expect(failing.status).toBe(1);
    expect(failing.output).toContain("--alias on --background");
  });

  test("describes every option with --help", () => {
    const result = runCheck("design-tokens.ts", fixtureTree({}), ["--help"]);
    expect(result.status).toBe(0);
    expect(result.output).toContain("--src <dir>");
    expect(result.output).toContain("--allowlist <file>");
    expect(result.output).toContain("--contrast <file>");
  });
});
