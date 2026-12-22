import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const HAS_GITLEAKS = spawnSync("gitleaks", ["version"], { stdio: "ignore" }).status === 0;
// The secret cases run the whole hook, which refuses to go on without gitleaks.
const withGitleaks = HAS_GITLEAKS ? test : test.skip;
if (!HAS_GITLEAKS) {
  process.stderr.write("pre-commit hook test: gitleaks is not installed, so the secret and clean cases are skipped.\n");
}

const CONFIG = `import tseslint from "typescript-eslint";
export default [{ files: ["**/*.ts"], languageOptions: { parser: tseslint.parser }, rules: { eqeqeq: "error" } }];
`;

const created: string[] = [];

// Run as part of a commit, git exports GIT_DIR and GIT_INDEX_FILE; the throwaway repositories
// must not inherit them, or their commands would act on the repository that is committing.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

/** A throwaway repository with the real hook, the real secret rules and a minimal lint setup. `check` is its `bun run check`. */
function repository(check = "true"): string {
  const dir = mkdtempSync(join(tmpdir(), "theatron-hook-"));
  created.push(dir);
  const git = (...args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf8", env });
  git("init", "--quiet");
  git("config", "user.name", "Hook Test");
  git("config", "user.email", "hook@example.test");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", ".githooks");
  mkdirSync(join(dir, ".githooks"));
  copyFileSync(join(ROOT, ".githooks/pre-commit"), join(dir, ".githooks/pre-commit"));
  spawnSync("chmod", ["+x", join(dir, ".githooks/pre-commit")]);
  for (const file of [".gitleaks.toml", ".prettierrc.json"]) copyFileSync(join(ROOT, file), join(dir, file));
  writeFileSync(join(dir, "eslint.config.mjs"), CONFIG);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "hook-test", scripts: { check } }));
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
  return dir;
}

/** Stage one file and try to commit it; the hook decides. */
function commit(dir: string, file: string, content: string): { status: number; output: string } {
  writeFileSync(join(dir, file), content);
  spawnSync("git", ["add", "--force", file], { cwd: dir, env });
  const result = spawnSync("git", ["commit", "--quiet", "-m", "test"], { cwd: dir, encoding: "utf8", env });
  return { status: result.status ?? 1, output: `${result.stdout}${result.stderr}` };
}

afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

describe("pre-commit hook", () => {
  test("refuses a staged env file", () => {
    const result = commit(repository(), ".env", "DATABASE_URL=postgres://example.test/db\n");
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("an env file is staged");
  });

  test("lets .env.example through the env guard", () => {
    const result = commit(repository(), ".env.example", "DATABASE_URL=\n");
    expect(result.output).not.toContain("an env file is staged");
  });

  withGitleaks("refuses a staged secret", () => {
    // Built in pieces so this file never holds a complete key.
    const key = ["AKIA", "Z3MPLX7QWRT5UYB2"].join("");
    const result = commit(repository(), "config.ts", `export const awsAccessKeyId = "${key}";\n`);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("gitleaks found a secret");
  });

  withGitleaks("refuses a staged lint error", () => {
    const result = commit(repository(), "check.ts", "export const same = (a: number, b: number) => a == b;\n");
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("lint failed");
  });

  withGitleaks("refuses a commit when a repository check fails", () => {
    const result = commit(repository("echo broken-check >&2; exit 1"), "answer.ts", "export const answer = 42;\n");
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("broken-check");
    expect(result.output).toContain("a repository check failed");
  });

  withGitleaks("accepts a clean file", () => {
    const result = commit(repository(), "answer.ts", "export const answer = 42;\n");
    expect(result.output).toContain("pre-commit: ok");
    expect(result.status).toBe(0);
  });
});
