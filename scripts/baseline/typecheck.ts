import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { TypecheckName, TypecheckResult } from "./types.ts";

const TSC_ERROR_LINE = /: error TS\d+:/;

interface TypecheckTarget {
  project: string;
  extraFlags: string[];
}

export const TYPECHECK_TARGETS: Record<TypecheckName, TypecheckTarget> = {
  engine: {
    project: "apps/engine/tsconfig.json",
    extraFlags: ["--lib", "esnext,dom,dom.iterable"],
  },
  studio: {
    project: "apps/community-panel/studio/tsconfig.json",
    extraFlags: [],
  },
};

async function countErrors(
  root: string,
  target: TypecheckTarget,
  strictFlags: string[],
): Promise<number | null> {
  const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
  const args = [
    "--noEmit",
    "--pretty",
    "false",
    "--incremental",
    "false",
    "-p",
    target.project,
    ...target.extraFlags,
    ...strictFlags,
  ];
  const child = Bun.spawn([process.execPath, tsc, ...args], {
    cwd: root,
    stdout: "pipe",
    stderr: "ignore",
  });
  const [output, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  const errors = output
    .split("\n")
    .filter((line) => TSC_ERROR_LINE.test(line)).length;
  return exitCode !== 0 && errors === 0 ? null : errors;
}

async function runTarget(
  root: string,
  target: TypecheckTarget,
): Promise<TypecheckResult> {
  if (!existsSync(join(root, target.project))) {
    return {
      project: target.project,
      errors: null,
      errorsWithNoUncheckedIndexedAccess: null,
    };
  }
  const [errors, strictErrors] = await Promise.all([
    countErrors(root, target, []),
    countErrors(root, target, ["--noUncheckedIndexedAccess"]),
  ]);
  return {
    project: target.project,
    errors,
    errorsWithNoUncheckedIndexedAccess: strictErrors,
  };
}

export async function measureTypecheck(
  root: string,
): Promise<Record<TypecheckName, TypecheckResult>> {
  const [engine, studio] = await Promise.all([
    runTarget(root, TYPECHECK_TARGETS.engine),
    runTarget(root, TYPECHECK_TARGETS.studio),
  ]);
  return { engine, studio };
}
