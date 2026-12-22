import { afterAll, describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import { engineLayers } from "./engine-layers.mjs";
import { quality } from "./quality.mjs";
import { studioGraph } from "./studio.mjs";

// With CI=true, typescript-eslint parses the file on disk instead of the text given to lintText.
process.env.TSESTREE_SINGLE_RUN = "false";

const ROOT = path.resolve(import.meta.dir, "..");
const eslint = new ESLint({ cwd: ROOT });

function areaFile(pattern: string): string {
  const [first] = [...new Glob(pattern).scanSync({ cwd: ROOT })].sort();
  if (first === undefined) throw new Error(`No file matches ${pattern}`);
  return path.join(ROOT, first);
}

const AREAS = {
  engine: areaFile("apps/engine/src/shared/**/*.ts"),
  engineTest: areaFile("apps/engine/test/*.ts"),
  engineModule: areaFile("apps/engine/src/modules/tenancy/context/*.ts"),
  engineService: path.join(ROOT, "apps/engine/src/modules/authoring/services/publish-capture.service.ts"),
  engineRepository: areaFile("apps/engine/src/modules/identity/database/repositories/*.repository.ts"),
  identityEntry: path.join(ROOT, "apps/engine/src/modules/identity/index.ts"),
  tenancyEntry: path.join(ROOT, "apps/engine/src/modules/tenancy/index.ts"),
  compositionRoot: path.join(ROOT, "apps/engine/src/registered-modules.ts"),
  studio: areaFile("apps/community-panel/studio/src/lib/*.ts"),
  studioUi: areaFile("apps/community-panel/studio/src/components/ui/*.tsx"),
  studioView: areaFile("apps/community-panel/studio/src/features/*/components/**/*.tsx"),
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

describe("no-comment-only-block", () => {
  test("refuses a catch that holds only a comment and names the fix", async () => {
    const code =
      "export function a() {\n  try {\n    run();\n  } catch {\n    // ignored\n  }\n}\nfunction run() {\n  return 1;\n}\n";
    const [message] = await lint(code, AREAS.engine);
    expect(message?.ruleId).toBe("quality/no-comment-only-block");
    expect(message?.message).toContain("named helper");
    expect(message?.message).toContain("explicit `return`");
  });
  test("refuses an if block that holds only a comment", async () => {
    const ids = await ruleIds("export function a(b: boolean) {\n  if (b) {\n    /* later */\n  }\n}\n");
    expect(ids).toContain("quality/no-comment-only-block");
  });
  test("refuses an empty block with no comment through no-empty", async () => {
    expect(await ruleIds("export function a(b: boolean) {\n  if (b) {\n  }\n}\n")).toContain("no-empty");
  });
  test("allows a catch with an explicit return and a function body with a comment", async () => {
    const code =
      "export function a(run: () => void) {\n  try {\n    run();\n  } catch {\n    return;\n  }\n}\nexport const b = () => {\n  // nothing to do\n};\n";
    expect(await ruleIds(code)).toEqual([]);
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

describe("Engine: no parent-relative imports", () => {
  const code = 'import { xactLock } from "../shared/advisory-lock.ts";\nexport const lock = xactLock;\n';
  test("refuses ../ in the engine source and names the alias", async () => {
    const [message] = await lint(code, AREAS.engine);
    expect(message?.ruleId).toBe("no-restricted-imports");
    expect(message?.message).toContain("`engine/` alias");
  });
  test("refuses ../ in the engine tests", async () => {
    expect(await ruleIds(code, AREAS.engineTest)).toContain("no-restricted-imports");
  });
  test("allows the alias, a same-folder ./ import and a ./ import of a folder below", async () => {
    const aliased =
      'import { xactLock } from "engine/shared/advisory-lock.ts";\nimport { isPng } from "./image-formats.ts";\nimport { value } from "./environment/runtime.ts";\nexport const both = [xactLock, isPng, value];\n';
    expect(await ruleIds(aliased, AREAS.engine)).not.toContain("no-restricted-imports");
  });
});

describe("Engine: a port does not import its implementation", () => {
  const port = path.join(ROOT, "apps/engine/src/modules/authoring/ports/deployment-records.ts");
  test("refuses a repository import in a port, type-only too, and says to write the signatures", async () => {
    const value =
      'import { AssetRepository } from "engine/modules/authoring/database/repositories/asset.repository.ts";\nexport type A = AssetRepository;\n';
    const type =
      'import type { AssetRepository } from "engine/modules/authoring/database/repositories/asset.repository.ts";\nexport type A = AssetRepository;\n';
    for (const code of [value, type]) {
      const [message] = (await lint(code, port)).filter((found) => found.ruleId === "no-restricted-imports");
      expect(message?.message).toContain("method signatures");
    }
  });
  test("allows an entity in a port, and a repository import outside ports", async () => {
    const entity =
      'import type { Asset } from "engine/modules/authoring/database/entities/asset.entity.ts";\nexport type A = Asset;\n';
    const repository =
      'import type { AssetRepository } from "engine/modules/authoring/database/repositories/asset.repository.ts";\nexport type A = AssetRepository;\n';
    expect(await ruleIds(entity, port)).not.toContain("no-restricted-imports");
    expect(await ruleIds(repository, AREAS.engineService)).not.toContain("no-restricted-imports");
  });
});

describe("Engine: public entry", () => {
  const deep =
    'import { AuthService } from "engine/modules/identity/services/auth.service.ts";\nexport const service = AuthService;\n';
  const entryRule = "theatron/engine-public-entry";
  test("refuses a deep import into another module and names the public entry", async () => {
    const [message] = await lint(deep, AREAS.engineModule);
    expect(message?.ruleId).toBe(entryRule);
    expect(message?.message).toContain("`engine/modules/identity`");
    expect(message?.message).toContain("modules/identity/index.ts");
  });
  test("refuses a deep import from community code and from re-exports", async () => {
    expect(await ruleIds(deep, AREAS.engine)).toContain(entryRule);
    const reexport = 'export { AuthService } from "engine/modules/identity/services/auth.service.ts";\n';
    expect(await ruleIds(reexport, AREAS.engineModule)).toContain(entryRule);
  });
  test("resolves a ./ import to its module, and only the bootstrap may reach in", async () => {
    const code =
      'import { AuthService } from "./modules/identity/services/auth.service.ts";\nexport const s = AuthService;\n';
    expect(await ruleIds(code, path.join(ROOT, "apps/engine/src/bootstrap.ts"))).not.toContain(entryRule);
    expect(await ruleIds(code, path.join(ROOT, "apps/engine/src/start-resource-pack-worker.ts"))).toContain(entryRule);
  });
  test("allows the public entry of another module, with or without index.ts", async () => {
    const entry = 'import { AuthService } from "engine/modules/identity";\nexport const service = AuthService;\n';
    const file =
      'import { AuthService } from "engine/modules/identity/index.ts";\nexport const service = AuthService;\n';
    expect(await ruleIds(entry, AREAS.engineModule)).not.toContain(entryRule);
    expect(await ruleIds(file, AREAS.engineTest)).not.toContain(entryRule);
  });
  test("allows a deep import inside the same module", async () => {
    const code =
      'import { TenantRole } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";\nexport const role = TenantRole;\n';
    expect(await ruleIds(code, AREAS.engineModule)).not.toContain(entryRule);
  });
  test("allows the composition root to import a module's files", async () => {
    expect(await ruleIds(deep, AREAS.compositionRoot)).not.toContain(entryRule);
  });
  test("allows an engine test to import a module's files", async () => {
    expect(await ruleIds(deep, AREAS.engineTest)).not.toContain(entryRule);
    const unit = path.join(ROOT, "apps/engine/src/modules/core/services/checkout-provider-pins.test.ts");
    expect(await ruleIds(deep, unit)).not.toContain(entryRule);
  });
});

describe("engine: a public entry exports no repository", () => {
  const rule = "theatron/engine-public-entry-no-repository";
  afterAll(async () => {
    for (const entry of [AREAS.identityEntry, AREAS.tenancyEntry]) {
      await lint(readFileSync(entry, "utf8"), entry);
    }
  });
  const repository =
    'export { UserRepository } from "engine/modules/identity/database/repositories/user.repository.ts";\n';
  test("refuses a re-export of a repository and names the port to expose instead", async () => {
    const [message] = (await lint(repository, AREAS.identityEntry)).filter((m) => m.ruleId === rule);
    expect(message?.message).toContain("`UserRepository`");
    expect(message?.message).toContain("port");
  });
  test("refuses a type-only re-export and a star re-export of a repository", async () => {
    const type =
      'export type { UserRepository } from "engine/modules/identity/database/repositories/user.repository.ts";\n';
    const star = 'export * from "engine/modules/identity/database/repositories/user.repository.ts";\n';
    expect(await ruleIds(type, AREAS.identityEntry)).toContain(rule);
    expect(await ruleIds(star, AREAS.identityEntry)).toContain(rule);
  });
  test("refuses a repository file outside database/repositories, and an import that is exported later", async () => {
    const named = 'export { ReportRepository } from "engine/modules/identity/services/report.repository.ts";\n';
    const later =
      'import { UserRepository } from "engine/modules/identity/database/repositories/user.repository.ts";\nexport { UserRepository };\n';
    expect(await ruleIds(named, AREAS.identityEntry)).toContain(rule);
    expect(await ruleIds(later, AREAS.identityEntry)).toContain(rule);
  });
  test("allows a service, a port and the tenant seam base class", async () => {
    const service = 'export { UserService } from "engine/modules/identity/services/user.service.ts";\n';
    const port = 'export { SupportMode } from "engine/modules/identity/ports/support-mode.ts";\n';
    const base =
      'export { TenantScopedRepository } from "engine/modules/tenancy/context/tenant-scoped-repository.ts";\n';
    expect(await ruleIds(service, AREAS.identityEntry)).not.toContain(rule);
    expect(await ruleIds(port, AREAS.identityEntry)).not.toContain(rule);
    expect(await ruleIds(base, AREAS.tenancyEntry)).not.toContain(rule);
  });
  test("refuses another repository base class beside the tenant seam", async () => {
    const other =
      'export { PagedRepository } from "engine/modules/tenancy/context/paged-repository.ts";\nexport { Other } from "engine/modules/tenancy/context/other-repository.ts";\n';
    expect((await lint(other, AREAS.tenancyEntry)).filter((m) => m.ruleId === rule)).toHaveLength(2);
    const declared = "export class OtherRepository {}\n";
    expect(await ruleIds(declared, AREAS.tenancyEntry)).toContain(rule);
  });
  test("leaves a file that is not a public entry alone", async () => {
    expect(await ruleIds(repository, AREAS.engineModule)).not.toContain(rule);
  });
});

describe("engine: no raw data access outside a repository", () => {
  const rule = "theatron/engine-no-raw-data-access";
  const raw = async (code: string, file = AREAS.engineService) =>
    (await lint(code, file)).filter((message) => message.ruleId === rule);
  const typeorm = 'import type { DataSource, EntityManager, Repository } from "typeorm";\n';
  test("refuses an injected data source, repository or manager, and names the repository", async () => {
    const source = `${typeorm}export class A {\n  constructor(private readonly data: DataSource) {}\n}\n`;
    const [message] = await raw(source);
    expect(message?.message).toContain("Injecting `DataSource`");
    expect(message?.message).toContain("repository method");
    expect(message?.message).toContain("CODING_STANDARDS.md, section Backend rules");
    const repository = `${typeorm}export class B {\n  constructor(private readonly rows: Repository<object>) {}\n}\n`;
    const manager = `${typeorm}export class C {\n  constructor(manager: EntityManager) {}\n}\n`;
    expect(await raw(repository)).toHaveLength(1);
    expect(await raw(manager)).toHaveLength(1);
  });
  test("refuses an injection decorator and a data source built in place", async () => {
    const decorated =
      'import { InjectRepository } from "@nestjs/typeorm";\nexport class A {\n  @InjectRepository(Object) private readonly rows: unknown;\n}\n';
    const built =
      'import { DataSource } from "typeorm";\nexport const open = () => new DataSource({ type: "postgres" });\n';
    expect(await raw(decorated)).toHaveLength(1);
    expect(await raw(built)).toHaveLength(1);
  });
  test("refuses a query builder, a repository taken from a manager and a raw query", async () => {
    const builder =
      "export const q = (rows: { createQueryBuilder(a: string): unknown }) => rows.createQueryBuilder('a');\n";
    const taken = `${typeorm}export const q = (manager: EntityManager) => manager.getRepository(Object);\n`;
    const query = `${typeorm}export const q = (manager: EntityManager) => manager.query("SELECT 1");\n`;
    expect(await raw(builder)).toHaveLength(1);
    expect(await raw(taken)).toHaveLength(1);
    expect(await raw(query)).toHaveLength(1);
  });
  test("refuses a find, a save and a transaction on a raw handle", async () => {
    const find = `${typeorm}export const q = (manager: EntityManager) => manager.find(Object);\n`;
    const save = `${typeorm}export const q = (manager: EntityManager) => manager.save({});\n`;
    const transaction = `${typeorm}export const q = (data: DataSource) => data.transaction(async () => 1);\n`;
    expect(await raw(find)).toHaveLength(1);
    expect(await raw(save)).toHaveLength(1);
    expect(await raw(transaction)).toHaveLength(1);
  });
  test("allows a manager passed on to a repository, and a find on something else", async () => {
    const passed = `${typeorm}export const q = (manager: EntityManager, repo: { read(m: EntityManager): unknown }) => repo.read(manager);\n`;
    const other = "export const q = (items: string[]) => items.find((item) => item === 'a');\n";
    expect(await raw(passed)).toEqual([]);
    expect(await raw(other)).toEqual([]);
  });
  test("refuses a query on a handle that may be undefined or one of several types", async () => {
    const optional = `${typeorm}export const q = (manager?: EntityManager) => manager?.find(Object);\n`;
    const orUndefined = `${typeorm}export const q = (manager: EntityManager | undefined) => manager!.save({});\n`;
    const union = `${typeorm}export const q = (handle: EntityManager | Repository<object>) => handle.delete({});\n`;
    expect(await raw(optional)).toHaveLength(1);
    expect(await raw(orUndefined)).toHaveLength(1);
    expect(await raw(union)).toHaveLength(1);
  });
  test("refuses building a repository by hand, and names the builder", async () => {
    const code =
      'import { UserRepository } from "engine/modules/identity/database/repositories/user.repository.ts";\nexport const make = (source: never) => new UserRepository(source);\n';
    const [message] = await raw(code);
    expect(message?.message).toContain("`new UserRepository(...)`");
    expect(message?.message).toContain("standalone.ts");
    expect(await raw(code, path.join(ROOT, "apps/engine/src/community/application.ts"))).toHaveLength(1);
  });
  test("allows building a repository in a module's standalone.ts", async () => {
    const code =
      'import { UserRepository } from "engine/modules/identity/database/repositories/user.repository.ts";\nexport const make = (source: never) => new UserRepository(source);\n';
    const builders = [
      "apps/engine/src/modules/identity/standalone.ts",
      "apps/engine/src/modules/core/standalone.ts",
      "apps/engine/src/community/standalone.ts",
    ];
    for (const file of builders) expect(await raw(code, path.join(ROOT, file)), file).toEqual([]);
  });
  test("refuses a generic method that a repository inherits, and asks for a named one", async () => {
    const tools =
      'import type { ToolRepository } from "engine/modules/core/database/repositories/tool.repository.ts";\n';
    const scoped =
      'import type { ServerToolRepository } from "engine/modules/core/database/repositories/server-tool.repository.ts";\n';
    const inherited = `${tools}export const q = (rows: ToolRepository) => rows.save({});\n`;
    const [message] = await raw(inherited);
    expect(message?.message).toContain("`save()`");
    expect(message?.message).toContain("method with a name");
    const seam = `${scoped}export const q = (rows: ServerToolRepository) => rows.delete({ id: "a" });\n`;
    const update = `${scoped}export const q = (rows: ServerToolRepository) => rows.update({ id: "a" }, {});\n`;
    const optional = `${scoped}export const q = (rows?: ServerToolRepository) => rows?.softDelete({ id: "a" });\n`;
    expect(await raw(seam)).toHaveLength(1);
    expect(await raw(update)).toHaveLength(1);
    expect(await raw(optional)).toHaveLength(1);
  });
  test("allows a named method of a repository and a reader the base class gives", async () => {
    const scoped =
      'import type { ServerToolRepository } from "engine/modules/core/database/repositories/server-tool.repository.ts";\n';
    const named = `${scoped}export const q = (rows: ServerToolRepository) => rows.findByServer("a");\n`;
    const grant = `${scoped}export const q = (rows: ServerToolRepository) => rows.revokeGrant("a");\n`;
    expect(await raw(named)).toEqual([]);
    expect(await raw(grant)).toEqual([]);
  });
  test("applies to the shared folder, except its named infrastructure files", async () => {
    const query = `${typeorm}export const q = (manager: EntityManager) => manager.query("SELECT 1");\n`;
    const shared = path.join(ROOT, "apps/engine/src/shared/image-formats.ts");
    expect(await raw(query, shared)).toHaveLength(1);
    expect(await raw(query, path.join(ROOT, "apps/engine/src/shared/advisory-lock.ts"))).toEqual([]);
    expect(await raw(query, path.join(ROOT, "apps/engine/src/shared/transactions.ts"))).toEqual([]);
  });
  test("allows a repository to do all of it", async () => {
    const query = `${typeorm}export const q = (manager: EntityManager) => manager.query("SELECT 1");\n`;
    const builder =
      "export const q = (rows: { createQueryBuilder(a: string): unknown }) => rows.createQueryBuilder('a');\n";
    expect(await raw(query, AREAS.engineRepository)).toEqual([]);
    expect(await raw(builder, AREAS.engineRepository)).toEqual([]);
  });
});

describe("engine: process.env", () => {
  const rule = "no-restricted-syntax";
  const read = async (code: string, file: string) =>
    (await lint(code, file)).filter((message) => message.ruleId === rule);
  const code = "export const level = process.env.LOG_LEVEL;\n";
  test("refuses process.env in a module and names the config module", async () => {
    const [message] = await read(code, AREAS.engineService);
    expect(message?.message).toContain("`apps/engine/src/shared/environment/`");
    expect(message?.message).toContain("CODING_STANDARDS.md, section Backend rules");
  });
  test("refuses process.env in the application and in shared, and a destructured env", async () => {
    const destructured = "const { env } = process;\nexport const level = env.LOG_LEVEL;\n";
    const bun = "export const level = Bun.env.LOG_LEVEL;\n";
    expect(await read(code, path.join(ROOT, "apps/engine/src/community/application.ts"))).toHaveLength(1);
    expect(await read(code, AREAS.engine)).toHaveLength(1);
    expect(await read(destructured, AREAS.engineService)).toHaveLength(1);
    expect(await read(bun, AREAS.engineService)).toHaveLength(1);
  });
  test("refuses the bracket form, globalThis and global, and an import of env", async () => {
    const forms = [
      'export const level = process["env"].LOG_LEVEL;\n',
      "export const level = globalThis.process.env.LOG_LEVEL;\n",
      'export const level = globalThis.process["env"].LOG_LEVEL;\n',
      'export const level = globalThis["process"].env.LOG_LEVEL;\n',
      "export const level = global.process.env.LOG_LEVEL;\n",
      'export const level = Bun["env"].LOG_LEVEL;\n',
      "export const level = globalThis.Bun.env.LOG_LEVEL;\n",
      "export const level = process?.env.LOG_LEVEL;\n",
      'import { env } from "node:process";\nexport const level = env.LOG_LEVEL;\n',
      'import { env as environment } from "process";\nexport const level = environment.LOG_LEVEL;\n',
      'import * as proc from "node:process";\nexport const level = proc.env.LOG_LEVEL;\n',
      'import proc from "node:process";\nexport const level = proc.env.LOG_LEVEL;\n',
      "export const level = import.meta.env.LOG_LEVEL;\n",
      'export const level = import.meta["env"].LOG_LEVEL;\n',
    ];
    for (const form of forms) expect(await read(form, AREAS.engineService), form).not.toHaveLength(0);
  });
  test("refuses every way of destructuring env", async () => {
    const forms = [
      'const { "env": values } = process;\nexport const level = values.LOG_LEVEL;\n',
      "const { env } = globalThis.process;\nexport const level = env.LOG_LEVEL;\n",
      "const { process: { env } } = globalThis;\nexport const level = env.LOG_LEVEL;\n",
      "let env: Record<string, string | undefined>;\n({ env } = process);\nexport const level = env.LOG_LEVEL;\n",
      "const { env } = Bun;\nexport const level = env.LOG_LEVEL;\n",
    ];
    for (const form of forms) expect(await read(form, AREAS.engineService), form).not.toHaveLength(0);
  });
  test("allows a default import of node:process that is only called", async () => {
    const code = 'import process from "node:process";\nexport const id = process.pid;\n';
    expect(await read(code, AREAS.engineService)).toEqual([]);
  });
  test("allows process.env in the config module, in a process entry point and in a test", async () => {
    const config = path.join(ROOT, "apps/engine/src/shared/environment/runtime.ts");
    const main = path.join(ROOT, "apps/engine/src/community/main.ts");
    expect(await read(code, config)).toEqual([]);
    expect(await read(code, main)).toEqual([]);
    expect(await read(code, CLI_ENTRY)).toEqual([]);
    expect(await read(code, AREAS.engineTest)).toEqual([]);
  });
  test("allows reading a setting through the config module", async () => {
    const through =
      'import { logLevel } from "engine/shared/environment/runtime.ts";\nexport const level = logLevel();\n';
    expect(await read(through, AREAS.engineService)).toEqual([]);
  });
});

describe("engine: layer order", () => {
  const rule = "boundaries/dependencies";
  const layered = async (code: string, file: string) =>
    (await lint(code, file)).filter((message) => message.ruleId === rule);
  const upward = 'import { CoreModule } from "engine/modules/core";\nexport const m = CoreModule;\n';
  test("refuses an import of a higher layer and names the way out", async () => {
    const [message] = await layered(upward, AREAS.engineModule);
    expect(message?.message).toContain("tenancy code");
    expect(message?.message).toContain("core code");
    expect(message?.message).toContain("port");
    expect(message?.message).toContain("event");
    expect(message?.message).toContain("ARCHITECTURE.md, section Engine layering");
  });
  test("refuses a re-export, a type import and a relative path into a higher layer", async () => {
    const reexport = 'export { CoreModule } from "engine/modules/core";\n';
    const type = 'import type { CoreModule } from "engine/modules/core";\nexport type M = typeof CoreModule;\n';
    const relative = 'import { CoreModule } from "../../core/index.ts";\nexport const m = CoreModule;\n';
    expect(await layered(reexport, AREAS.engineModule)).toHaveLength(1);
    expect(await layered(type, AREAS.engineModule)).toHaveLength(1);
    expect(await layered(relative, AREAS.engineModule)).toHaveLength(1);
  });
  test("refuses shared importing a module", async () => {
    const [message] = await layered(
      'import { IdentityModule } from "engine/modules/identity";\nexport const m = IdentityModule;\n',
      AREAS.engine,
    );
    expect(message?.message).toContain("shared code");
    expect(message?.message).toContain("bootstrap.ts");
  });
  test("refuses two peers importing each other", async () => {
    const peer = 'import { StoreModule } from "engine/modules/store";\nexport const m = StoreModule;\n';
    const file = path.join(ROOT, "apps/engine/src/modules/extension/extension.module.ts");
    expect(await layered(peer, file)).toHaveLength(1);
  });
  test("allows a lower layer, shared and the module's own files", async () => {
    const lower = 'import { IdentityModule } from "engine/modules/identity";\nexport const m = IdentityModule;\n';
    const shared =
      'import { isUniqueViolation } from "engine/shared/pg-errors.ts";\nexport const check = isUniqueViolation;\n';
    const own =
      'import { TenantRole } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";\nexport const role = TenantRole;\n';
    expect(await layered(lower, AREAS.engineModule)).toEqual([]);
    expect(await layered(shared, AREAS.engineModule)).toEqual([]);
    expect(await layered(shared, AREAS.engine)).toEqual([]);
    expect(await layered(own, AREAS.engineModule)).toEqual([]);
  });
  test("allows the application layer and the composition root to import any module", async () => {
    expect(await layered(upward, AREAS.compositionRoot)).toEqual([]);
    expect(await layered(upward, CLI_ENTRY)).toEqual([]);
  });
  test("refuses a module importing the application layer", async () => {
    const code =
      'import { CommunityApplication } from "engine/community/application.ts";\nexport const a = CommunityApplication;\n';
    expect(await layered(code, AREAS.engineModule)).toHaveLength(1);
  });
});

describe("engine: every source folder has a layer", () => {
  const layers = new ESLint({
    cwd: ROOT,
    overrideConfigFile: true,
    overrideConfig: [
      { files: ["apps/engine/src/**/*.ts"], languageOptions: { parser: tseslint.parser } },
      engineLayers(),
    ],
  });
  const unknown = async (code: string, file: string, rule: string) => {
    const [result] = await layers.lintText(code, { filePath: path.join(ROOT, file) });
    return (result?.messages ?? []).filter((message) => message.ruleId === rule);
  };
  const code = "export const a = 1;\n";
  test("refuses a file in a module folder that is not in the layer order", async () => {
    expect(
      await unknown(code, "apps/engine/src/modules/unlisted/unlisted.ts", "boundaries/no-unknown-files"),
    ).toHaveLength(1);
  });
  test("refuses a file in a new folder beside modules and community", async () => {
    expect(await unknown(code, "apps/engine/src/extras/helper.ts", "boundaries/no-unknown-files")).toHaveLength(1);
  });
  test("refuses an import of a file in a folder that is not in the layer order", async () => {
    const config = engineLayers();
    const all = config.settings?.["boundaries/elements"];
    if (!Array.isArray(all)) throw new Error("engineLayers() defines no boundaries/elements");
    const elements = all.filter((element) => element.type !== "core");
    const without = new ESLint({
      cwd: ROOT,
      overrideConfigFile: true,
      overrideConfig: [
        { files: ["apps/engine/src/**/*.ts"], languageOptions: { parser: tseslint.parser } },
        { ...config, settings: { ...config.settings, "boundaries/elements": elements } },
      ],
    });
    const importing = 'import { value } from "engine/modules/core/index.ts";\nexport const copy = value;\n';
    const filePath = path.join(ROOT, "apps/engine/src/modules/s3/s3.module.ts");
    const [result] = await without.lintText(importing, { filePath });
    expect(result?.messages.filter((message) => message.ruleId === "boundaries/no-unknown")).toHaveLength(1);
  });
  test("allows a file in each mapped place", async () => {
    for (const file of [
      "apps/engine/src/shared/helper.ts",
      "apps/engine/src/modules/core/helper.ts",
      "apps/engine/src/community/helper.ts",
      "apps/engine/src/bootstrap.ts",
    ]) {
      expect(await unknown(code, file, "boundaries/no-unknown-files"), file).toEqual([]);
    }
  });
});

describe("Studio: no-cycle", () => {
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
  test("allows the alias, a same-folder ./ import and a ./ import of a folder below", async () => {
    const code =
      'import { queryKeys } from "@/lib/query-keys";\nimport { studioKeys } from "./sibling";\nimport { below } from "./below/file";\nexport const keys = [queryKeys, studioKeys, below];\n';
    expect(await ruleIds(code, AREAS.studioWorld)).not.toContain("no-restricted-imports");
  });
});

describe("Studio: no useEffectEvent", () => {
  const code =
    'import { useEffect, useEffectEvent } from "react";\nexport const hooks = [useEffect, useEffectEvent];\n';
  for (const [name, file] of [
    ["a data file", AREAS.studioWorld],
    ["a view component", AREAS.studioView],
    ["a UI wrapper", AREAS.studioUi],
  ] as const) {
    test(`refuses the import in ${name} and names the replacement`, async () => {
      const message = (await lint(code, file)).find((found) => found.ruleId === "no-restricted-syntax");
      expect(message?.message).toContain("Next's bundled React has no `useEffectEvent`");
      expect(message?.message).toContain("useLatestCallback");
    });
  }
  test("refuses the hook read from a namespace import", async () => {
    const code = 'import * as React from "react";\nexport const hook = React.useEffectEvent;\n';
    const message = (await lint(code, AREAS.studioWorld)).find((found) => found.ruleId === "no-restricted-syntax");
    expect(message?.message).toContain("useLatestCallback");
  });
  test("allows the other React hooks", async () => {
    const code = 'import { useEffect } from "react";\nexport const hook = useEffect;\n';
    expect(await ruleIds(code, AREAS.studioWorld)).toEqual([]);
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

describe("quality rules", () => {
  test("hold the limits and leave out the four rules that duplicate other checks", async () => {
    const rules: Record<string, unknown> = Object.assign({}, ...quality.map((block) => block.rules));
    expect(rules["sonarjs/cognitive-complexity"]).toEqual(["error", 30]);
    expect(rules["max-lines-per-function"]).toEqual(["error", { max: 300 }]);
    expect(rules["sonarjs/no-commented-code"]).toBe("error");
    for (const name of ["todo-tag", "fixme-tag", "null-dereference", "argument-type"]) {
      expect(rules).not.toHaveProperty(`sonarjs/${name}`);
    }
    expect(rules["sonarjs/prefer-read-only-props"]).toBeDefined();
    expect(rules["sonarjs/no-nested-conditional"]).toBeDefined();
    expect(rules["@typescript-eslint/no-non-null-assertion"]).toBe("error");
  });

  test("are applied to the engine, the Studio, the packages and the scripts", async () => {
    const commented = "// const a = 1;\n// const b = 2;\nexport const c = 1;\n";
    for (const file of [AREAS.engine, AREAS.engineTest, AREAS.studio, AREAS.packages, AREAS.scripts]) {
      expect(await ruleIds(commented, file)).toContain("sonarjs/no-commented-code");
    }
  });

  test("refuse a default sort of strings and accept a comparator", async () => {
    expect(await ruleIds("export const a = (list: string[]) => list.sort();\n", AREAS.scripts)).toContain(
      "sonarjs/no-alphabetical-sort",
    );
    expect(
      await ruleIds(
        "export const a = (list: string[]) => [...list].sort((x, y) => x.localeCompare(y));\n",
        AREAS.scripts,
      ),
    ).toEqual([]);
  });
});
