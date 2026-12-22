import { afterAll, describe, expect, test } from "bun:test";
import { fixtureTree, removeFixtures, runCheck } from "./fixture-tree.ts";

afterAll(removeFixtures);

const json = (value: unknown) => JSON.stringify(value, null, 2);

const EN = { Home: { title: "Home", greeting: "Hello {name}", count: "{n, plural, one {# item} other {# items}}" } };
const IT = {
  Home: { title: "Home", greeting: "Ciao {name}", count: "{n, plural, one {# elemento} other {# elementi}}" },
};
const SOURCE = `import { useTranslations } from "next-intl";
export function Home() {
  const t = useTranslations("Home");
  return <h1>{t("title")} {t("greeting", { name: "A" })} {t("count", { n: 2 })}</h1>;
}
`;

function check(files: Record<string, string>, extra: string[] = []) {
  const root = fixtureTree({
    "en.json": json(EN),
    "it.json": json(IT),
    "src/home.tsx": SOURCE,
    ...files,
  });
  return runCheck("message-parity.ts", root, ["--pair", "en.json:it.json", "--src", "src", ...extra]);
}

describe("message-parity check", () => {
  test("passes two files with the same keys that are all read", () => {
    const result = check({});
    expect(result.output).toContain("message parity: ok (3 keys in 1 file pairs)");
    expect(result.status).toBe(0);
  });

  test("refuses a key one language lacks", () => {
    const result = check({ "it.json": json({ Home: { title: "Home", greeting: "Ciao {name}" } }) });
    expect(result.status).toBe(1);
    expect(result.output).toContain("it.json: missing key Home.count");
  });

  test("refuses a key only the second file has", () => {
    const result = check({ "it.json": json({ Home: { ...IT.Home, extra: "In più" } }) });
    expect(result.status).toBe(1);
    expect(result.output).toContain("en.json: missing key Home.extra");
  });

  test("refuses a message whose placeholders differ", () => {
    const result = check({ "it.json": json({ Home: { ...IT.Home, greeting: "Ciao {nome}" } }) });
    expect(result.status).toBe(1);
    expect(result.output).toContain("Home.greeting has placeholders [nome]");
  });

  test("refuses a key no source reads", () => {
    const result = check({
      "en.json": json({ Home: { ...EN.Home, old: "Old" } }),
      "it.json": json({ Home: { ...IT.Home, old: "Vecchio" } }),
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain("unused key Home.old");
  });

  test("reads rich, raw and has calls, nested namespaces and awaited translators", () => {
    const result = check({
      "en.json": json({ A: { b: { one: "1", two: "2", three: "3" } }, C: { x: "x" } }),
      "it.json": json({ A: { b: { one: "uno", two: "due", three: "tre" } }, C: { x: "x" } }),
      "src/home.tsx": `const t = useTranslations("A.b");
t.rich("one"); t.raw("two"); t.has("three");
const s = await getTranslations({ locale, namespace: "C" });
s("x");
`,
    });
    expect(result.output).toContain("ok");
    expect(result.status).toBe(0);
  });

  test("counts every key that fits a template or a ternary", () => {
    const result = check({
      "en.json": json({ K: { kind: { a: { title: "A" }, b: { title: "B" } }, yes: "Y", no: "N" } }),
      "it.json": json({ K: { kind: { a: { title: "A" }, b: { title: "B" } }, yes: "S", no: "N" } }),
      "src/home.tsx": 'const t = useTranslations("K");\nt(`kind.${kind}.title`);\nt(on ? "yes" : "no");\n',
    });
    expect(result.status).toBe(0);
  });

  test("strips a trailing `as` cast from a key and stays fast on a long run of spaces", () => {
    const started = performance.now();
    const result = check({
      "en.json": json({ K: { yes: "Y", no: "N" } }),
      "it.json": json({ K: { yes: "S", no: "N" } }),
      "src/home.tsx": `const t = useTranslations("K");\nt(on ? "yes" as const : "no"    as never);\nt(${" ".repeat(200_000)}mystery(as ${" ".repeat(200_000)}x);\n`,
    });
    expect(result.output).toContain("ok");
    expect(result.status).toBe(0);
    expect(performance.now() - started).toBeLessThan(3000);
  });

  test("follows a translator passed as a typed parameter", () => {
    const result = check({
      "src/home.tsx": `type HomeT = ReturnType<typeof useTranslations<"Home">>;
export function label(t: HomeT) { return t("title") + t("greeting", { name: "A" }) + t("count", { n: 1 }); }
`,
    });
    expect(result.status).toBe(0);
  });

  test("a key named in the same file as a call it cannot see counts as read", () => {
    const result = check({
      "src/home.tsx": `const t = useTranslations("Home");
const KEYS = { a: "greeting", b: "count" };
t("title"); t(KEYS[kind]);
`,
    });
    expect(result.status).toBe(0);
  });

  test("a dynamic entry covers keys the check cannot follow, and a stale entry is refused", () => {
    const files = {
      "en.json": json({ Home: { ...EN.Home, mystery: "M" } }),
      "it.json": json({ Home: { ...IT.Home, mystery: "M" } }),
      "dynamic.json": json([{ prefix: "Home.mystery", reason: "read through a registry" }]),
    };
    expect(check(files, ["--dynamic", "dynamic.json"]).status).toBe(0);
    expect(check(files).status).toBe(1);
    const stale = check({ ...files, "dynamic.json": json([{ prefix: "Home.title", reason: "no longer needed" }]) }, [
      "--dynamic",
      "dynamic.json",
    ]);
    expect(stale.output).toContain('dynamic entry "Home.title" covers no unused key');
    expect(stale.status).toBe(1);
  });

  test("refuses a dynamic entry without a reason", () => {
    const result = check({ "dynamic.json": json([{ prefix: "Home.title", reason: "" }]) }, [
      "--dynamic",
      "dynamic.json",
    ]);
    expect(result.status).toBe(1);
    expect(result.output).toContain('needs a "prefix" and a non-empty "reason"');
  });

  test("refuses a read of a key no file has, unless its namespace is external", () => {
    const files = { "src/other.tsx": 'const t = useTranslations("Gone");\nt("title");\n' };
    const result = check(files);
    expect(result.status).toBe(1);
    expect(result.output).toContain("reads Gone.title, which no message file has");
    expect(check(files, ["--external", "Gone"]).status).toBe(0);
  });

  test("a test file does not count as a reader", () => {
    const result = check({
      "en.json": json({ Home: { ...EN.Home, onlyTested: "T" } }),
      "it.json": json({ Home: { ...IT.Home, onlyTested: "T" } }),
      "src/home.test.tsx": 'const t = useTranslations("Home");\nt("onlyTested");\n',
    });
    expect(result.status).toBe(1);
    expect(result.output).toContain("unused key Home.onlyTested");
  });

  test("describes every option with --help", () => {
    const result = runCheck("message-parity.ts", fixtureTree({}), ["--help"]);
    expect(result.status).toBe(0);
    expect(result.output).toContain("--pair <a>:<b>");
    expect(result.output).toContain("--src <dir>");
    expect(result.output).toContain("--dynamic <file>");
    expect(result.output).toContain("--external <name>");
  });
});
