// Test helpers for the check scripts: build a folder tree from a map of files and run a check on it.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const created: string[] = [];

/** A temporary folder holding the given files, path to content. Call `removeFixtures` when done. */
export function fixtureTree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "theatron-check-"));
  created.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

export function removeFixtures(): void {
  for (const root of created.splice(0)) rmSync(root, { recursive: true, force: true });
}

export interface CheckResult {
  status: number;
  output: string;
}

/** Runs the check script next to this file with `--root` set to the fixture. */
export function runCheck(script: string, root: string, args: string[]): CheckResult {
  const result = spawnSync(
    process.execPath,
    ["--no-env-file", resolve(import.meta.dirname, script), "--root", root, ...args],
    {
      encoding: "utf8",
    },
  );
  return { status: result.status ?? 1, output: `${result.stdout}${result.stderr}` };
}
