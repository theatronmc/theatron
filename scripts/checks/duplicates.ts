// Options (--root defaults to the current folder):
//   --root <dir>   the folder to scan; its `.jscpd.json` holds the threshold and the ignore globs
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

interface Place {
  name: string;
  startLoc: { line: number };
  endLoc: { line: number };
}

interface Clone {
  lines: number;
  tokens: number;
  firstFile: Place;
  secondFile: Place;
}

const JSCPD = resolve(import.meta.dirname, "../../node_modules/.bin/jscpd");

const FIX = `How to fix: move the shared code into one function, component or module, import it from both places, and delete the copy.
Do not widen the ignore list or lower the threshold: the copy has to go. CODING_STANDARDS.md, section Quality rules, explains the threshold.`;

function describe(place: Place): string {
  return `${place.name}:${place.startLoc.line}-${place.endLoc.line}`;
}

function scan(root: string, output: string): Clone[] {
  const result = spawnSync(
    JSCPD,
    ["--config", join(root, ".jscpd.json"), "--reporters", "json", "--output", output, "--silent", "--no-tips"],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
  const report = join(output, "jscpd-report.json");
  if (!existsSync(report)) {
    throw new Error(`jscpd wrote no report (exit ${result.status ?? "none"}).\n${result.stdout}${result.stderr}`);
  }
  return (JSON.parse(readFileSync(report, "utf8")) as { duplicates: Clone[] }).duplicates;
}

function main(): number {
  const { values } = parseArgs({ options: { root: { type: "string", default: "." } } });
  const root = resolve(values.root);
  if (!existsSync(join(root, ".jscpd.json"))) {
    process.stderr.write(
      `duplicates: ${join(root, ".jscpd.json")} is missing. Copy the config of the shared quality rules into the repository root.\n`,
    );
    return 1;
  }
  const output = mkdtempSync(join(tmpdir(), "theatron-jscpd-"));
  try {
    const clones = scan(root, output);
    if (clones.length === 0) {
      process.stdout.write("duplicates: ok (no copied code above the threshold)\n");
      return 0;
    }
    const lines = clones.map(
      (clone) =>
        `  ${describe(clone.firstFile)}\n  ${describe(clone.secondFile)}\n  the same ${clone.lines} lines (${clone.tokens} tokens)\n`,
    );
    process.stderr.write(`duplicates: ${clones.length} copied block(s)\n\n${lines.join("\n")}\n${FIX}\n`);
    return 1;
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

process.exitCode = main();
