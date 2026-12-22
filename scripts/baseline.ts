import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { runBaseline } from "./baseline/run.ts";
import { renderReport } from "./baseline/table.ts";

const REPOSITORY_ROOT = resolve(import.meta.dirname, "..");
const USAGE = "Usage: bun scripts/baseline.ts [--root <dir>] [--out <file>] [--skip-tsc] [--skip-lint]";

interface CliOptions {
  root: string;
  out: string;
  skipTypecheck: boolean;
  skipLint: boolean;
}

function parseArgs(args: string[]): CliOptions {
  let root = REPOSITORY_ROOT;
  let out: string | null = null;
  let skipTypecheck = false;
  let skipLint = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args.at(index);
    if (arg === "--skip-tsc") skipTypecheck = true;
    else if (arg === "--skip-lint") skipLint = true;
    else if (arg === "--root" || arg === "--out") {
      index += 1;
      const value = args.at(index);
      if (value === undefined) throw new Error(`${arg} needs a value. ${USAGE}`);
      if (arg === "--root") root = resolve(value);
      else out = resolve(value);
    } else throw new Error(`Unknown argument ${String(arg)}. ${USAGE}`);
  }
  return {
    root,
    out: out ?? join(root, ".baseline", "baseline.json"),
    skipTypecheck,
    skipLint,
  };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const report = await runBaseline(options);
  mkdirSync(dirname(options.out), { recursive: true });
  writeFileSync(options.out, `${JSON.stringify(report, null, 2)}\n`);
  console.log(renderReport(report));
  console.log(`\nJSON written to ${options.out}`);
}

await main();
