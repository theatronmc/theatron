// The full local check: everything CI runs plus the lint, format and dead-code checks, in order.
// Stops at the first failure and prints how long each step took.
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { STEPS } from "./gate-steps.ts";

const ROOT = resolve(import.meta.dirname, "..");

const MISSING_SERVER = `The engine tests need a PostgreSQL server, and COMMUNITY_TEST_SERVER is not set.
Point it at a loopback server whose user can create a temporary database, then run the gate again:

  COMMUNITY_TEST_SERVER=postgres://postgres:postgres@127.0.0.1:5432/postgres bun run gate

Start a throwaway server with Docker if you have none:

  docker run --rm -d -p 127.0.0.1:5432:5432 -e POSTGRES_PASSWORD=postgres postgres:16-alpine
`;

function run(command: string[], cwd: string): Promise<number> {
  return new Promise((done) => {
    const [program, ...args] = command;
    if (!program) {
      done(127);
      return;
    }
    const child = spawn(program, args, { cwd, stdio: "inherit", env: process.env });
    child.on("error", () => done(127));
    child.on("close", (code) => done(code ?? 1));
  });
}

function seconds(from: number): string {
  return `${((performance.now() - from) / 1000).toFixed(1)}s`;
}

async function main(): Promise<number> {
  if (!process.env.COMMUNITY_TEST_SERVER) {
    process.stderr.write(MISSING_SERVER);
    return 1;
  }
  const started = performance.now();
  const timings: string[] = [];
  for (const step of STEPS) {
    process.stdout.write(`\n==> ${step.name}\n`);
    const stepStarted = performance.now();
    for (const command of step.commands) {
      const code = await run(command, resolve(ROOT, step.cwd ?? "."));
      if (code !== 0) {
        process.stderr.write(`\ngate failed at "${step.name}" after ${seconds(stepStarted)}: ${command.join(" ")}\n`);
        return code;
      }
    }
    timings.push(`${step.name.padEnd(14)} ${seconds(stepStarted)}`);
  }
  process.stdout.write(`\n${timings.join("\n")}\n${"total".padEnd(14)} ${seconds(started)}\n`);
  return 0;
}

process.exitCode = await main();
