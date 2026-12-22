import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { localServices } from "./dev-services.ts";
import { storeAddress } from "./dev-store.ts";
import { buildCompiler, configurePacks, flowStorage } from "./dev-packs.ts";

const state = resolve(".local");
const api = "http://127.0.0.1:3390";
const studio = "http://127.0.0.1:3391";
const email = "owner@example.test";
const host = { PATH: process.env.PATH, HOME: process.env.HOME };

function initialize() {
  const temp = mkdtempSync(state + "-");
  try {
    generateCredentials(temp);
    renameSync(temp, state);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function generateCredentials(directory: string) {
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const create = (file: string, value: string | Buffer) =>
    writeFileSync(resolve(directory, file), value, { mode: 0o600, flag: "wx" });
  create("db", randomBytes(24).toString("hex"));
  create("owner", randomBytes(18).toString("base64url") + "\n");
  create("jwt.key", keys.privateKey.export({ type: "pkcs8", format: "pem" }));
  create("jwt.pub", keys.publicKey.export({ type: "spki", format: "pem" }));
  execFileSync(process.execPath, ["--no-env-file", "src/community/trust-setup.ts"], {
    cwd: "apps/engine",
    stdio: "inherit",
    env: { ...host, COMMUNITY_TRUST_OUTPUT: resolve(directory, "trust"), COMMUNITY_ENGINE_ORIGIN: api },
  });
}

function apiEnvironment(services: ReturnType<typeof localServices>) {
  return {
    ...host,
    NODE_ENV: "development",
    LOG_LEVEL: "warn",
    PORT: "3390",
    COMMUNITY_DATABASE_URI: services.database,
    COMMUNITY_ENGINE_ORIGIN: api,
    COMMUNITY_PANEL_ORIGIN: studio,
    COMMUNITY_STORE_URL: storeAddress(),
    COMMUNITY_TRUST_DIR: resolve(state, "trust/runtime"),
    JWT_PRIVATE_KEY_FILE: resolve(state, "jwt.key"),
    JWT_PUBLIC_KEY_FILE: resolve(state, "jwt.pub"),
  };
}

function recoverOwner() {
  const services = localServices(state);
  services.start(false);
  const next = resolve(state, "owner.next");
  writeFileSync(next, randomBytes(18).toString("base64url") + "\n", { mode: 0o600, flag: "wx" });
  execFileSync(process.execPath, ["--no-env-file", "src/community/setup.ts", "--recover-owner"], {
    cwd: "apps/engine",
    stdio: "inherit",
    env: {
      ...host,
      COMMUNITY_DATABASE_URI: services.database,
      COMMUNITY_OWNER_EMAIL: email,
      COMMUNITY_OWNER_PASSWORD_FILE: next,
    },
  });
  renameSync(next, resolve(state, "owner"));
}

function installFlow() {
  if (
    !existsSync(resolve(state, "author.json")) ||
    !existsSync(resolve(state, "paper/plugins/Theatron/installation.json"))
  ) {
    throw new Error("Run bun run dev:packs and link your local Paper server before selecting Flow extensions.");
  }
  const services = localServices(state);
  execFileSync(process.execPath, ["--no-env-file", "dev-flow.ts"], {
    cwd: "apps/engine",
    stdio: "inherit",
    env: { ...apiEnvironment(services), ...flowStorage(services) },
  });
}

async function start(packs: boolean) {
  const services = localServices(state);
  if (packs) buildCompiler();
  services.start(packs);
  const env = apiEnvironment(services);
  execFileSync(process.execPath, ["--no-env-file", "src/community/setup.ts"], {
    cwd: "apps/engine",
    stdio: "inherit",
    env: {
      ...env,
      COMMUNITY_OWNER_EMAIL: email,
      COMMUNITY_OWNER_NAME: "Owner",
      COMMUNITY_WORKSPACE: "Local workspace",
      COMMUNITY_OWNER_PASSWORD_FILE: resolve(state, "owner"),
    },
  });
  const storage = packs ? await configurePacks(services) : null;
  const children: Bun.Subprocess[] = [];
  const stop = () => {
    for (const child of children) if (child.exitCode === null) child.kill();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    children.push(
      Bun.spawn([process.execPath, "--no-env-file", "src/community/main.ts"], {
        cwd: "apps/engine",
        env: { ...env, ...storage?.api },
        stdout: "inherit",
        stderr: "inherit",
      }),
    );
    if (storage) {
      children.push(
        Bun.spawn([process.execPath, "--no-env-file", "src/community/resource-pack-worker.ts"], {
          cwd: "apps/engine",
          env: { ...host, ...storage.worker },
          stdout: "inherit",
          stderr: "inherit",
        }),
      );
    }
    children.push(
      Bun.spawn(["node", resolve("node_modules/next/dist/bin/next"), "dev", "-H", "127.0.0.1", "-p", "3391"], {
        cwd: "apps/community-panel/studio",
        stdout: "inherit",
        stderr: "inherit",
        env: { ...host, NEXT_PUBLIC_API_URL: api, NEXT_TELEMETRY_DISABLED: "1" },
      }),
    );
    console.log("Studio", studio, "·", email, "· Password in .local/owner");
    process.exitCode = await Promise.race(children.map((child) => child.exited));
  } finally {
    stop();
    await Promise.all(children.map((child) => child.exited));
  }
}

if (process.argv[2] === "recover-owner") {
  recoverOwner();
} else if (process.argv[2] === "flow") {
  installFlow();
} else if (process.argv[2] === "stop") {
  if (existsSync(state)) localServices(state).stop();
} else {
  if (!existsSync(state)) initialize();
  await start(process.argv[2] === "packs");
}
