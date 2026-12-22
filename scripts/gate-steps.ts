// What the gate runs, in order. `scripts/checks/test-wiring.ts` reads the test steps to find the suites.

export interface Step {
  name: string;
  /** Each command runs in order inside `cwd`; the step fails when one does. */
  commands: string[][];
  cwd?: string;
}

export const STEPS: Step[] = [
  { name: "format", commands: [["bun", "run", "format:check"]] },
  { name: "lint", commands: [["bun", "run", "lint"]] },
  {
    name: "typecheck",
    commands: [
      ["bun", "run", "typecheck"],
      ["bun", "run", "--cwd", "apps/community-panel", "typecheck"],
    ],
  },
  { name: "knip", commands: [["bun", "run", "knip"]] },
  { name: "repository checks", commands: [["bun", "run", "check"]] },
  { name: "scripts tests", commands: [["bun", "run", "test:scripts"]] },
  { name: "package tests", commands: [["bun", "run", "test:packages"]] },
  { name: "studio tests", commands: [["bun", "run", "--cwd", "apps/community-panel", "test"]] },
  {
    name: "engine tests",
    cwd: "apps/engine",
    commands: [["bun", "--no-env-file", "test", "--timeout", "60000", "./test"]],
  },
  { name: "studio build", commands: [["bun", "run", "build:studio"]] },
];
