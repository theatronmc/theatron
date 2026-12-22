// The lint config is code, so its rules are tested like code: one refused and one allowed case
// per rule, linted through the same config `bun run lint` uses.
import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import path from "node:path";
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import { studioGraph } from "./studio.mjs";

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
  studioApp: areaFile("apps/community-panel/studio/src/app/**/*.ts"),
  studioKernel: areaFile("apps/community-panel/studio/src/features/authoring-kernel/api/*.ts"),
  studioFlow: areaFile("apps/community-panel/studio/src/features/studio-flow/codec/*.ts"),
  studioWorld: areaFile("apps/community-panel/studio/src/features/studio-world/api/*.ts"),
  studioFeature: areaFile("apps/community-panel/studio/src/features/servers/api/*.ts"),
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

// The Studio structure rules read file locations, so their cases name files that do not exist.
// They run against a Studio under another root: the block depends on the root only, and another
// assembly of the Studio reuses it.
const STRUCTURE_ROOT = "assembled-studio/src";
const structureEslint = new ESLint({
  cwd: ROOT,
  overrideConfigFile: true,
  overrideConfig: [
    { files: [`${STRUCTURE_ROOT}/**/*.{ts,tsx}`], languageOptions: { parser: tseslint.parser } },
    ...studioGraph(STRUCTURE_ROOT),
    { files: [`${STRUCTURE_ROOT}/**/*.{ts,tsx}`], rules: { "boundaries/dependencies": "off" } },
  ],
});

/** The messages of one structure rule for `code` placed at `file`, a path under the Studio root. */
async function structure(rule: string, file: string, code = "export const a = 1;\n") {
  const filePath = path.join(ROOT, STRUCTURE_ROOT, file);
  const [result] = await structureEslint.lintText(code, { filePath });
  if (result === undefined) throw new Error("ESLint returned no result");
  return result.messages.filter((message) => message.ruleId === `studio-structure/${rule}`);
}
const STUDIO_RULES = "CODING_STANDARDS.md, section Studio rules";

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

describe("no-cycle", () => {
  // `verify.ts` imports `canonical.ts` at runtime, so a runtime import back from `canonical.ts`
  // closes a cycle. The cycle is detected through the files on disk; the text under test stands
  // in for `canonical.ts`.
  const canonical = path.join(ROOT, "packages/store-contract/src/canonical.ts");
  test("refuses a value import that closes a cycle", async () => {
    const code = 'import { manifestDigest } from "./verify.ts";\nexport const digest = manifestDigest;\n';
    expect(await ruleIds(code, canonical)).toContain("import-x/no-cycle");
  });
  test("allows the same import written as import type", async () => {
    const code = 'import type { ManifestFailure } from "./verify.ts";\nexport type Failure = ManifestFailure;\n';
    expect(await ruleIds(code, canonical)).toEqual([]);
  });
  test("allows a value import that closes no cycle", async () => {
    const code = 'import { isManifestPath } from "./paths.ts";\nexport const check = isManifestPath;\n';
    expect(await ruleIds(code, canonical)).toEqual([]);
  });
});

describe("Studio: no-cycle", () => {
  // `population-page-hooks.ts` imports `get-npc-page-summaries.ts` through the `@/` alias, so a
  // runtime import back from it closes a cycle. The text under test stands in for the api file.
  const api = AREAS.studioWorld;
  test("refuses a value import through the alias that closes a cycle", async () => {
    const code =
      'import { usePopulationPage } from "@/features/studio-world/components/world-map/population-page-hooks";\nexport const page = usePopulationPage;\n';
    expect(await ruleIds(code, api)).toContain("import-x/no-cycle");
  });
  test("allows the same import written as import type", async () => {
    const code =
      'import type { usePopulationPage } from "@/features/studio-world/components/world-map/population-page-hooks";\nexport type Page = typeof usePopulationPage;\n';
    expect(await ruleIds(code, api)).toEqual([]);
  });
  test("allows a value import that closes no cycle", async () => {
    const code = 'import { queryKeys } from "@/lib/query-keys";\nexport const keys = queryKeys;\n';
    expect(await ruleIds(code, api)).toEqual([]);
  });
});

describe("Studio: no parent-relative imports", () => {
  test("refuses ../ and names the alias", async () => {
    const [message] = await lint(
      'import { queryKeys } from "../../lib/query-keys";\nexport const keys = queryKeys;\n',
      AREAS.studioWorld,
    );
    expect(message?.ruleId).toBe("no-restricted-imports");
    expect(message?.message).toContain("`@/` alias");
  });
  test("allows the alias and a same-folder ./ import", async () => {
    const code =
      'import { queryKeys } from "@/lib/query-keys";\nimport { studioKeys } from "./sibling";\nexport const keys = [queryKeys, studioKeys];\n';
    expect(await ruleIds(code, AREAS.studioWorld)).not.toContain("no-restricted-imports");
  });
});

describe("Studio: public entry", () => {
  const kernelFile = "@/features/authoring-kernel/api/invalidate";
  test("refuses a feature file of another feature and says to use public", async () => {
    const [message] = await lint(
      `import { invalidateAuthoringWrite } from "${kernelFile}";\nexport const run = invalidateAuthoringWrite;\n`,
      AREAS.studioWorld,
    );
    expect(message?.ruleId).toBe("boundaries/dependencies");
    expect(message?.message).toContain("@/features/<name>/public");
  });
  test("refuses a route that reaches into a feature's private file", async () => {
    const code =
      'import { keepLinkCode } from "@/features/store/utils/link-code";\nexport const keep = keepLinkCode;\n';
    expect((await lint(code, AREAS.studioApp)).map((message) => message.ruleId)).toContain("boundaries/dependencies");
  });
  test("allows the public entry, and the files of the feature itself", async () => {
    const code =
      'import { invalidateAuthoringWrite } from "@/features/authoring-kernel/public";\nimport { useNpcPageSummaries } from "@/features/studio-world/api/get-npc-page-summaries";\nexport const run = [invalidateAuthoringWrite, useNpcPageSummaries];\n';
    expect(await ruleIds(code, AREAS.studioWorld)).toEqual([]);
  });
});

describe("Studio: direction table", () => {
  const importing = (target: string) => `import { value } from "${target}";\nexport const copy = value;\n`;
  const refused = async (target: string, file: string) => {
    const messages = await lint(importing(target), file);
    const message = messages.find((found) => found.ruleId === "boundaries/dependencies");
    expect(message?.message).toContain("direction table");
  };
  test("refuses shared code importing a feature", async () => {
    await refused("@/features/studio-world/public", AREAS.studio);
  });
  test("refuses the kernel importing a Studio feature", async () => {
    await refused("@/features/studio-world/public", AREAS.studioKernel);
  });
  test("refuses a Studio feature importing another Studio feature", async () => {
    await refused("@/features/studio-world/public", AREAS.studioFlow);
  });
  test("refuses a Studio feature importing a feature that is not the kernel", async () => {
    await refused("@/features/servers/public", AREAS.studioWorld);
  });
  test("refuses another feature importing the kernel", async () => {
    await refused("@/features/authoring-kernel/public", AREAS.studioFeature);
  });
  test("allows each layer to import what the table gives it", async () => {
    const shared = "@/lib/query-keys";
    for (const file of [
      AREAS.studio,
      AREAS.studioKernel,
      AREAS.studioFlow,
      AREAS.studioWorld,
      AREAS.studioFeature,
      AREAS.studioApp,
    ]) {
      expect(await ruleIds(importing(shared), file)).not.toContain("boundaries/dependencies");
    }
    expect(await ruleIds(importing("@/features/authoring-kernel/public"), AREAS.studioFlow)).not.toContain(
      "boundaries/dependencies",
    );
    expect(await ruleIds(importing("@/features/studio-flow/public"), AREAS.studioApp)).not.toContain(
      "boundaries/dependencies",
    );
  });
});

describe("Studio: app holds routes only", () => {
  test("refuses a file that is not a route and says where to put it", async () => {
    const [message] = await structure("app-routes-only", "app/login/desktop-access.tsx");
    expect(message?.message).toContain("route-private folder");
    expect(message?.message).toContain(STUDIO_RULES);
  });
  test("allows route files, route metadata, route tests and files in a route-private folder", async () => {
    for (const file of [
      "app/page.tsx",
      "app/workspace/[serverId]/(standard)/layout.tsx",
      "app/.well-known/theatron-instance/route.ts",
      "app/opengraph-image.tsx",
      "app/workspace/page.test.ts",
      "app/login/_components/desktop-access.tsx",
    ]) {
      expect(await structure("app-routes-only", file)).toEqual([]);
    }
  });
});

describe("Studio: route-private folders", () => {
  const importing = (source: string) => `import { value } from "${source}";\nexport const copy = value;\n`;
  test("refuses another route's private folder", async () => {
    const [message] = await structure(
      "route-private",
      "app/billing/page.tsx",
      importing("@/app/login/_components/desktop-access"),
    );
    expect(message?.message).toContain("private to the route");
    expect(message?.message).toContain(STUDIO_RULES);
  });
  test("refuses a feature that reaches into a route's private folder", async () => {
    const code = importing("@/app/login/_components/desktop-access");
    expect(await structure("route-private", "features/accounts/components/panel.tsx", code)).toHaveLength(1);
  });
  test("allows the route itself and the routes below it", async () => {
    const own = importing("./_components/desktop-access");
    expect(await structure("route-private", "app/login/page.tsx", own)).toEqual([]);
    const below = importing("@/app/login/_components/desktop-access");
    expect(await structure("route-private", "app/login/steps/page.tsx", below)).toEqual([]);
  });
});

describe("Studio: feature layout", () => {
  test("refuses a loose root file and says only public.ts sits there", async () => {
    const [message] = await structure("feature-layout", "features/store/link-code.ts");
    expect(message?.message).toContain("Only `public.ts` sits there");
    expect(message?.message).toContain(STUDIO_RULES);
  });
  test("refuses a folder that is not on the list and names the list", async () => {
    const [message] = await structure("feature-layout", "features/store/messages/labels.ts");
    expect(message?.message).toContain("is not a feature folder");
    expect(message?.message).toContain("`api`, `components`");
  });
  test("allows public.ts and the listed folders at any depth", async () => {
    for (const file of [
      "features/store/public.ts",
      "features/store/api/get-product.ts",
      "features/store/domain/prices/total.ts",
      "features/studio-world/session/use-session.ts",
      "features/authoring-kernel/ports/point-picker.ts",
    ]) {
      expect(await structure("feature-layout", file)).toEqual([]);
    }
  });
});

describe("Studio: no barrel files", () => {
  test("refuses an index file", async () => {
    const [message] = await structure("no-barrel", "lib/index.ts");
    expect(message?.message).toContain("index file");
    expect(message?.message).toContain(STUDIO_RULES);
  });
  test("refuses a file that only re-exports", async () => {
    const [message] = await structure("no-barrel", "lib/shim.ts", 'export { value } from "@/lib/value";\n');
    expect(message?.message).toContain("only re-exports");
  });
  test("allows public.ts, a components/ui wrapper, and a file that holds code next to a re-export", async () => {
    const reExport = 'export { value } from "@/lib/value";\n';
    expect(await structure("no-barrel", "features/store/public.ts", reExport)).toEqual([]);
    expect(await structure("no-barrel", "components/ui/input.tsx", reExport)).toEqual([]);
    expect(await structure("no-barrel", "lib/value.ts", `${reExport}export const other = 1;\n`)).toEqual([]);
  });
});

describe("Studio: kebab-case names", () => {
  test("refuses a camelCase file and suggests the kebab-case name", async () => {
    const [message] = await structure("kebab-case-names", "lib/formatSize.ts");
    expect(message?.message).toContain("`format-size.ts`");
    expect(message?.message).toContain(STUDIO_RULES);
  });
  test("refuses a folder that is not kebab-case", async () => {
    const [message] = await structure("kebab-case-names", "lib/FormatSize/a.ts");
    expect(message?.message).toContain("`FormatSize` is not kebab-case");
  });
  test("allows Next route segments, middle extensions and .well-known", async () => {
    for (const file of [
      "lib/format-size.ts",
      "lib/use-copied.test.tsx",
      "types/image-assets.d.ts",
      "app/.well-known/theatron-instance/route.ts",
      "app/workspace/[serverId]/(standard)/@modal/_components/save-guard.tsx",
      "app/[...slug]/page.tsx",
    ]) {
      expect(await structure("kebab-case-names", file)).toEqual([]);
    }
  });
});

describe("Studio: process.env", () => {
  const code = "export const url = process.env.NEXT_PUBLIC_API_URL;\n";
  test("refuses process.env outside config/env.ts and names the file to use", async () => {
    const [message] = await lint(code, AREAS.studio);
    expect(message?.ruleId).toBe("no-restricted-properties");
    expect(message?.message).toContain("config/env.ts");
    expect(message?.message).toContain(STUDIO_RULES);
  });
  test("allows process.env in config/env.ts", async () => {
    const env = path.join(ROOT, "apps/community-panel/studio/src/config/env.ts");
    expect(await ruleIds(code, env)).toEqual([]);
  });
});

describe("Studio: UI primitives", () => {
  const primitive =
    'import { Button } from "@apeyron-engineering/shared-components/button";\nexport const b = Button;\n';
  test("refuses a primitive imported from the shared-components package", async () => {
    const [message] = await lint(primitive, AREAS.studioWorld);
    expect(message?.ruleId).toBe("no-restricted-imports");
    expect(message?.message).toContain("@/components/ui");
    const bare = 'import { Button } from "@apeyron-engineering/shared-components";\nexport const b = Button;\n';
    expect(await ruleIds(bare, AREAS.studioWorld)).toContain("no-restricted-imports");
  });
  test("allows the motion primitives, and the package inside components/ui", async () => {
    const motion =
      'import { Presence } from "@apeyron-engineering/shared-components/motion";\nexport const p = Presence;\n';
    expect(await ruleIds(motion, AREAS.studioWorld)).toEqual([]);
    const wrapper = path.join(ROOT, "apps/community-panel/studio/src/components/ui/button.tsx");
    expect(await ruleIds(primitive, wrapper)).toEqual([]);
  });
});

describe("Studio: queries stay out of views", () => {
  const query = 'import { useQuery } from "@tanstack/react-query";\nexport const q = useQuery;\n';
  const view = path.join(ROOT, "apps/community-panel/studio/src/features/servers/components/server-connect-gate.tsx");
  test("refuses useQuery in a components folder and points to api", async () => {
    const [message] = await lint(query, view);
    expect(message?.ruleId).toBe("no-restricted-imports");
    expect(message?.message).toContain("feature's `api/`");
    expect(message?.message).toContain(STUDIO_RULES);
  });
  test("allows useQuery in api, and other react-query imports in a view", async () => {
    expect(await ruleIds(query, AREAS.studioFeature)).toEqual([]);
    const client = 'import { useQueryClient } from "@tanstack/react-query";\nexport const q = useQueryClient;\n';
    expect(await ruleIds(client, view)).toEqual([]);
  });
});

// The framework rule sets run on views (`.tsx`), so their cases use a view file; the text under
// test replaces its content.
const VIEW = path.join(ROOT, "apps/community-panel/studio/src/features/servers/components/server-connect-gate.tsx");

describe("Studio: react-hooks", () => {
  test("refuses a hook called conditionally and an effect with a missing dependency", async () => {
    const conditional =
      'import { useState } from "react";\nexport function A({ on }: { on: boolean }) {\n  if (on) useState(0);\n  return null;\n}\n';
    expect(await ruleIds(conditional, VIEW)).toContain("react-hooks/rules-of-hooks");
    const missing =
      'import { useEffect } from "react";\nexport function A({ id }: { id: string }) {\n  useEffect(() => {\n    document.title = id;\n  }, []);\n  return null;\n}\n';
    expect(await ruleIds(missing, VIEW)).toContain("react-hooks/exhaustive-deps");
  });
  test("allows complete dependencies, and does not run the React Compiler rules", async () => {
    const code =
      'import { useEffect, useState } from "react";\nexport function A({ id }: { id: string }) {\n  const [title, setTitle] = useState("");\n  useEffect(() => {\n    setTitle(id);\n    document.title = title;\n  }, [id, title]);\n  return null;\n}\n';
    expect(await ruleIds(code, VIEW)).toEqual([]);
  });
});

describe("Studio: @tanstack/query", () => {
  const options = (key: string) =>
    `import { queryOptions } from "@tanstack/react-query";\nimport type { Api } from "@/lib/api-client";\nexport const detail = (api: Api, id: string) =>\n  queryOptions({ queryKey: ${key}, queryFn: () => api.get(\`/items/\${id}\`) });\n`;
  test("refuses a query key that leaves out a value the query function uses", async () => {
    const [message] = await lint(options('["item"]'), AREAS.studioFeature);
    expect(message?.ruleId).toBe("@tanstack/query/exhaustive-deps");
    expect(message?.message).toContain("id");
  });
  test("allows a complete key, and the `api` client left out of the key", async () => {
    expect(await ruleIds(options('["item", id]'), AREAS.studioFeature)).toEqual([]);
  });
});

describe("Studio: @next/next", () => {
  test("refuses a plain img element and a variable named module", async () => {
    const img = 'export const A = () => <img src="/a.png" alt="" />;\n';
    expect(await ruleIds(img, VIEW)).toContain("@next/next/no-img-element");
    const named = "export const f = () => {\n  const module = 1;\n  return module;\n};\n";
    expect(await ruleIds(named, AREAS.studio)).toContain("@next/next/no-assign-module-variable");
  });
  test("allows next/image", async () => {
    const code =
      'import Image from "next/image";\nexport const A = () => <Image src="/a.png" alt="" width={8} height={8} />;\n';
    expect(await ruleIds(code, VIEW)).toEqual([]);
  });
});

describe("Studio: jsx-a11y", () => {
  test("refuses a label with no control and a click handler with no keyboard handler", async () => {
    const label = "export const A = () => <label>Name</label>;\n";
    expect(await ruleIds(label, VIEW)).toContain("jsx-a11y/label-has-associated-control");
    const click = "export const A = ({ go }: { go: () => void }) => <div onClick={go}>Go</div>;\n";
    expect(await ruleIds(click, VIEW)).toContain("jsx-a11y/no-static-element-interactions");
  });
  test("allows a label around the Studio's own input, and a focusable application surface", async () => {
    const label =
      'import { Input } from "@/components/ui/input";\nexport const A = () => (\n  <label>\n    Name\n    <Input />\n  </label>\n);\n';
    expect(await ruleIds(label, VIEW)).toEqual([]);
    const surface =
      'export const A = ({ key }: { key: (code: string) => void }) => (\n  <div role="application" aria-label="Map" tabIndex={0} onKeyDown={(event) => key(event.key)} />\n);\n';
    expect(await ruleIds(surface, VIEW)).toEqual([]);
  });
  test("refuses autoFocus and a focusable surface that is not an application", async () => {
    const focus = 'export const A = () => <input aria-label="Name" autoFocus />;\n';
    expect(await ruleIds(focus, VIEW)).toContain("jsx-a11y/no-autofocus");
    const surface = 'export const A = () => <div role="group" tabIndex={0} />;\n';
    expect(await ruleIds(surface, VIEW)).toContain("jsx-a11y/no-noninteractive-tabindex");
  });
});

describe("areas", () => {
  test("every area is linted with the typed rules", async () => {
    for (const file of Object.values(AREAS)) {
      expect(await ruleIds("export const a: any = 1;\n", file)).toContain("@typescript-eslint/no-explicit-any");
    }
  });
});

describe("planned quality rules", () => {
  test("are exported but not applied by the config", async () => {
    const module = (await import("../eslint.config.mjs")) as { plannedQuality: { rules: Record<string, unknown> }[] };
    const rules = Object.assign({}, ...module.plannedQuality.map((block) => block.rules));
    expect(rules["sonarjs/cognitive-complexity"]).toEqual(["error", 30]);
    expect(rules["max-lines-per-function"]).toEqual(["error", { max: 300 }]);
    expect(rules["sonarjs/no-commented-code"]).toBe("error");
    expect(rules).not.toHaveProperty("sonarjs/todo-tag");
    expect(await ruleIds("// const a = 1;\n// const b = 2;\nexport const c = 1;\n", AREAS.engine)).toEqual([]);
  });
});
