// Refuses a test file that no suite runs: such a test passes forever because nobody runs it.
//
//   bun scripts/checks/test-wiring.ts --root . --steps scripts/gate-steps.ts --ignore node_modules
//
// The gate declares what it runs as a list of steps (the `STEPS` export of the --steps module), each
// a command and the folder it runs in. The check reads every `bun test` the steps run, directly or
// through a package.json script, and takes the paths given to it as the suite roots. Every test file
// (`*.test.ts`, `*.test.tsx` and the other JavaScript forms) must sit under a root, and every root
// must hold a test file.
//
// Options (--root defaults to the current folder; every other path is relative to it):
//   --steps <module>   a module that exports STEPS: { name, commands: string[][], cwd? }[]
//   --ignore <path>    a folder name (`fixtures`) or a path from --root (`apps/plugin`) to leave out; may repeat
import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { isTestFile, walk } from "./source-files.ts";

interface Step {
  name: string;
  commands: string[][];
  cwd?: string;
}

interface Suite {
  step: string;
  /** The folder the `bun test` ran in. */
  cwd: string;
  /** The paths it was given, as written. Empty means every test under `cwd`. */
  paths: string[];
}

const VALUE_FLAGS = new Set([
  "--timeout",
  "--rerun-each",
  "--preload",
  "-r",
  "--coverage-reporter",
  "--coverage-dir",
  "--test-name-pattern",
  "-t",
  "--env-file",
  "--tsconfig-override",
  "--define",
  "-d",
  "--conditions",
  "--max-concurrency",
  "--path-ignore-patterns",
  "--shard",
  "--reporter",
  "--reporter-outfile",
]);
const MAX_DEPTH = 5;

function words(segment: string): string[] {
  return [...segment.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((match) => match[1] ?? match[2] ?? match[3] ?? "");
}

function packageScript(dir: string, name: string): string | undefined {
  const file = join(dir, "package.json");
  if (!existsSync(file)) return undefined;
  const scripts = (JSON.parse(readFileSync(file, "utf8")) as { scripts?: Record<string, string> }).scripts;
  return scripts?.[name];
}

/** The suites a shell line runs. `cd` moves the folder for the commands after it. */
function suitesInShell(line: string, cwd: string, step: string, depth: number): Suite[] {
  let here = cwd;
  const found: Suite[] = [];
  for (const segment of line.split(/&&|;|\|\|/)) {
    const tokens = words(segment).filter((token) => !/^[A-Z_][A-Z0-9_]*=/.test(token));
    if (tokens[0] === "cd" && tokens[1]) here = resolve(here, tokens[1]);
    else found.push(...suitesInCommand(tokens, here, step, depth));
  }
  return found;
}

function suitesInCommand(tokens: string[], cwd: string, step: string, depth: number): Suite[] {
  if (tokens[0] !== "bun" || depth > MAX_DEPTH) return [];
  let i = 1;
  let here = cwd;
  while (tokens[i]?.startsWith("-")) {
    if (tokens[i] === "--cwd" && tokens[i + 1]) here = resolve(here, tokens[i + 1] ?? "");
    i += tokens[i] === "--cwd" ? 2 : 1;
  }
  const verb = tokens[i];
  if (verb === "test") return [suiteOf(tokens.slice(i + 1), here, step)];
  if (verb !== "run") return [];
  i += 1;
  while (tokens[i]?.startsWith("-")) {
    if (tokens[i] === "--cwd" && tokens[i + 1]) here = resolve(here, tokens[i + 1] ?? "");
    i += ["--cwd", "--filter"].includes(tokens[i] ?? "") ? 2 : 1;
  }
  const script = tokens[i] ? packageScript(here, tokens[i] ?? "") : undefined;
  return script === undefined ? [] : suitesInShell(script, here, step, depth + 1);
}

function suiteOf(args: string[], cwd: string, step: string): Suite {
  const paths: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (VALUE_FLAGS.has(arg)) i += 1;
    else if (!arg.startsWith("-")) paths.push(arg);
  }
  return { step, cwd, paths };
}

function covers(suite: Suite, file: string): boolean {
  if (suite.paths.length === 0) return file.startsWith(`${suite.cwd}/`);
  return suite.paths.some((path) => {
    const target = resolve(suite.cwd, path);
    if (path.includes("*")) return new Bun.Glob(target).match(file);
    return file === target || file.startsWith(`${target}/`);
  });
}

function rootsOf(suite: Suite): string[] {
  return suite.paths.length === 0 ? [suite.cwd] : suite.paths.map((path) => resolve(suite.cwd, path));
}

function isIgnored(path: string, ignore: string[]): boolean {
  const segments = path.split("/");
  return ignore.some((entry) =>
    entry.includes("/") ? path === entry || path.startsWith(`${entry}/`) : segments.includes(entry),
  );
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      root: { type: "string", default: "." },
      steps: { type: "string" },
      ignore: { type: "string", multiple: true, default: [] },
    },
  });
  const root = resolve(values.root);
  if (!values.steps) {
    process.stderr.write("test wiring: pass --steps <module that exports STEPS>\n");
    return 1;
  }
  const module = (await import(resolve(root, values.steps))) as { STEPS?: Step[] };
  if (!module.STEPS) {
    process.stderr.write(`test wiring: ${values.steps} does not export STEPS\n`);
    return 1;
  }
  const suites = module.STEPS.flatMap((step) =>
    step.commands.flatMap((command) => suitesInCommand(command, resolve(root, step.cwd ?? "."), step.name, 0)),
  );
  const tests = walk(root, isTestFile, new Set(["node_modules", ".git"])).filter(
    (file) => !isIgnored(relative(root, file).replaceAll("\\", "/"), values.ignore),
  );
  const problems: string[] = [];
  for (const file of tests) {
    if (!suites.some((suite) => covers(suite, file))) {
      const label = relative(root, file).replaceAll("\\", "/");
      problems.push(
        `${label}\n    No step of ${values.steps} runs this test. Move it under a suite root, add its folder to a test step, or delete it.`,
      );
    }
  }
  for (const suite of suites) {
    for (const path of rootsOf(suite)) {
      if (!tests.some((file) => covers({ ...suite, paths: [relative(suite.cwd, path)] }, file))) {
        problems.push(
          `step "${suite.step}" runs bun test on ${relative(root, path) || "."}, which holds no test file\n    Remove the path from the step.`,
        );
      }
    }
  }
  if (problems.length > 0) {
    process.stderr.write(`test wiring: ${problems.length} problem(s)\n\n${[...new Set(problems)].join("\n")}\n`);
    return 1;
  }
  process.stdout.write(`test wiring: ok (${tests.length} test files, ${suites.length} suites)\n`);
  return 0;
}

process.exitCode = await main();
