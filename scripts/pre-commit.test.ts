import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { executable } from "./executable.ts";

const ROOT = resolve(import.meta.dirname, "..");
const GIT = executable("git");
const HAS_GITLEAKS = spawnSync(executable("gitleaks"), ["version"], { stdio: "ignore" }).status === 0;
// Only the case that needs the real scanner is skipped without it. The other cases put a stub
// scanner that finds nothing in front of it, so they test the rest of the hook everywhere.
const withGitleaks = HAS_GITLEAKS ? test : test.skip;
if (!HAS_GITLEAKS) {
  process.stderr.write("pre-commit hook test: gitleaks is not installed, so the secret case is skipped.\n");
}
const SLOW_MS = 30_000;
// Each case runs a real commit with ESLint and Prettier, which can take longer than the default 5 s.
setDefaultTimeout(SLOW_MS * 2);

const CONFIG = `import tseslint from "typescript-eslint";
export default [{ files: ["**/*.ts"], languageOptions: { parser: tseslint.parser }, rules: { eqeqeq: "error" } }];
`;

const created: string[] = [];

// Run as part of a commit, git exports GIT_DIR and GIT_INDEX_FILE; the throwaway repositories
// must not inherit them, or their commands would act on the repository that is committing.
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

/** A directory holding a `gitleaks` that finds nothing, put first on the path. */
function stubScanner(): string {
  const dir = mkdtempSync(join(tmpdir(), "theatron-gitleaks-"));
  created.push(dir);
  writeFileSync(join(dir, "gitleaks"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  return dir;
}
const STUB_DIR = stubScanner();
const stubbedEnv = { ...baseEnv, PATH: `${STUB_DIR}:${process.env.PATH ?? ""}` };

interface Repository {
  dir: string;
  env: Record<string, string | undefined>;
}

/** A throwaway repository with the real hook, the real secret rules and a minimal lint setup. `check` is its `bun run check`. */
function repository(check = "true", scanner: "stub" | "real" = "stub"): Repository {
  const env = scanner === "stub" ? stubbedEnv : baseEnv;
  const dir = mkdtempSync(join(tmpdir(), "theatron-hook-"));
  created.push(dir);
  const git = (...args: string[]) => spawnSync(GIT, args, { cwd: dir, encoding: "utf8", env });
  git("init", "--quiet");
  git("config", "user.name", "Hook Test");
  git("config", "user.email", "hook@example.test");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", ".githooks");
  mkdirSync(join(dir, ".githooks"));
  copyFileSync(join(ROOT, ".githooks/pre-commit"), join(dir, ".githooks/pre-commit"));
  spawnSync(executable("chmod"), ["+x", join(dir, ".githooks/pre-commit")]);
  for (const file of [".gitleaks.toml", ".prettierrc.json"]) copyFileSync(join(ROOT, file), join(dir, file));
  writeFileSync(join(dir, "eslint.config.mjs"), CONFIG);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "hook-test", scripts: { check } }));
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
  return { dir, env };
}

interface Outcome {
  status: number;
  output: string;
  seconds: number;
}

/** Try to commit what is staged; the hook decides. */
function tryCommit({ dir, env }: Repository): Outcome {
  const started = performance.now();
  const result = spawnSync(GIT, ["commit", "--quiet", "-m", "test"], { cwd: dir, encoding: "utf8", env });
  return {
    status: result.status ?? 1,
    output: `${result.stdout}${result.stderr}`,
    seconds: (performance.now() - started) / 1000,
  };
}

/** Write and stage one file, then try to commit it. */
function commit(repo: Repository, file: string, content: string): Outcome {
  stage(repo, file, content);
  return tryCommit(repo);
}

function stage({ dir, env }: Repository, file: string, content: string): void {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), content);
  spawnSync(GIT, ["add", "--force", "--", file], { cwd: dir, env });
}

afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

const CLEAN = "export const answer = 42;\n";
const BAD_LINT = "export const same = (a: number, b: number) => a == b;\n";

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
    const result = commit(repository("true", "real"), "config.ts", `export const awsAccessKeyId = "${key}";\n`);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("gitleaks found a secret");
  });

  test("treats a path starting with a dash as a file, not an option", () => {
    const result = commit(repository(), "-dash.ts", CLEAN);
    expect(result.status).toBe(0);
  });

  test("refuses a staged lint error", () => {
    const result = commit(repository(), "check.ts", BAD_LINT);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("lint failed");
  });

  test("refuses a staged file that is not formatted", () => {
    const result = commit(repository(), "ugly.ts", "export const   ugly=1\n");
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("files are not formatted");
  });

  test("refuses a commit when a repository check fails", () => {
    const result = commit(repository("echo broken-check >&2; exit 1"), "answer.ts", CLEAN);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("broken-check");
    expect(result.output).toContain("a repository check failed");
  });

  test("refuses a file that is only partly staged", () => {
    const repo = repository();
    expect(commit(repo, "part.ts", CLEAN).status).toBe(0);
    // The index gets the lint error; the working tree holds the fix, so the checks would pass on it.
    stage(repo, "part.ts", BAD_LINT);
    writeFileSync(join(repo.dir, "part.ts"), "export const same = (a: number, b: number) => a === b;\n");
    const result = tryCommit(repo);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("part.ts");
    expect(result.output).toContain("only partly staged");
    expect(result.output).toContain("Stage or stash the rest");
  });

  test("checks a path with spaces and non-ASCII characters", () => {
    const repo = repository();
    const refused = commit(repo, "cartella con spazi/perché già.ts", BAD_LINT);
    expect(refused.status).not.toBe(0);
    expect(refused.output).toContain("lint failed");
    const accepted = commit(repo, "cartella con spazi/perché già.ts", CLEAN);
    expect(accepted.output).toContain("pre-commit: ok");
    expect(accepted.status).toBe(0);
  });

  test("lets the deletion of a file through", () => {
    const repo = repository();
    expect(commit(repo, "gone.ts", CLEAN).status).toBe(0);
    spawnSync(GIT, ["rm", "--quiet", "gone.ts"], { cwd: repo.dir, env: repo.env });
    const result = tryCommit(repo);
    expect(result.output).not.toContain("lint failed");
    expect(result.status).toBe(0);
  });

  test("accepts a clean file within the time budget", () => {
    const result = commit(repository(), "answer.ts", CLEAN);
    expect(result.output).toContain("pre-commit: ok");
    expect(result.status).toBe(0);
    expect(result.seconds).toBeLessThan(SLOW_MS / 1000);
  });
});
