import { execFileSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { executable } from "./executable.ts";

function localSocket() {
  const { DOCKER_CONTEXT, DOCKER_HOST } = process.env;
  const endpoint =
    (!DOCKER_CONTEXT && DOCKER_HOST) ||
    execFileSync(executable("docker"), ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], {
      encoding: "utf8",
    }).trim();
  if (!endpoint.startsWith("unix:///")) throw new Error("Select a local Docker socket before running the workspace.");
  return endpoint;
}

export function localServices(state: string) {
  const key = readFileSync(resolve(state, "jwt.pub"));
  const project = "theatron-" + createHash("sha256").update(key).digest("hex").slice(0, 12);
  const password = readFileSync(resolve(state, "db"), "utf8");
  const secret = (scope: string) => createHmac("sha256", password).update(scope).digest("hex");
  const socket = localSocket();
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    COMMUNITY_DEV_PASSWORD: password,
    DEV_STORAGE_KEY: secret("storage"),
    DEV_QUEUE_KEY: secret("queue"),
  };
  const compose = ["--host", socket, "compose", "--env-file", "/dev/null", "-p", project, "-f", "compose.yaml"];
  const run = (...args: string[]) =>
    execFileSync(executable("docker"), [...compose, ...args], { stdio: "inherit", env });

  return {
    state,
    secret,
    database: "postgres://postgres:" + password + "@127.0.0.1:54329/community",
    start(packs: boolean) {
      run("up", "-d", "--wait", "db", ...(packs ? ["queue", "storage"] : []));
    },
    stop() {
      run("--profile", "packs", "stop");
    },
    provision(service: string, args: string[], input: string) {
      const result = Bun.spawnSync(["docker", ...compose, ...args], { env, stdin: Buffer.from(input) });
      if (!result.success) throw new Error("Cannot provision local " + service + " service");
      return result.stdout.toString();
    },
  };
}

export type LocalServices = ReturnType<typeof localServices>;
