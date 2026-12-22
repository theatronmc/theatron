import "reflect-metadata";
import { SQL } from "bun";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DataSource } from "typeorm";
import { configureApp } from "engine/bootstrap.ts";
import { CommunityApplication } from "engine/community/application.ts";
import { initializeCommunity } from "engine/community/initialize.ts";
import { provisionTrust } from "engine/community/provision-trust.ts";
import { installationTrust } from "engine/community/trust.ts";
import type { StoreClient, StoreSource } from "engine/modules/store";

const defaults = { panel: "https://panel.example.test", api: "https://api.example.test", port: 0 };
export const owner = { email: "owner@example.test", password: crypto.randomUUID() };

export async function ownerSession(app: NestExpressApplication, origin = defaults.panel) {
  const url = await app.getUrl();
  const [workspace] = await app.get(DataSource).query<Array<{ id: string }>>("SELECT id FROM tenants");
  if (!workspace) throw new Error("The community has no workspace");
  const login = await fetch(url + "/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(owner),
  });
  if (!login.ok) throw new Error(`Owner login answered ${login.status}`);
  const cookie = login.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  return { url, tenantId: workspace.id, headers: { origin, cookie, "x-tenant-id": workspace.id } };
}

async function start(
  url: string,
  dir: string,
  origins: typeof defaults,
  store?: StoreSource,
  storeClient?: StoreClient,
) {
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.JWT_PRIVATE_KEY_FILE = join(dir, "test.key");
  process.env.JWT_PUBLIC_KEY_FILE = join(dir, "test.pub");
  process.env.COMMUNITY_REPORTING = "off";
  process.env.LOG_LEVEL = "silent";
  await writeFile(process.env.JWT_PRIVATE_KEY_FILE, keys.privateKey.export({ format: "pem", type: "pkcs8" }));
  await writeFile(process.env.JWT_PUBLIC_KEY_FILE, keys.publicKey.export({ format: "pem", type: "spki" }));
  await provisionTrust(join(dir, "trust"), origins.api);
  const trust = await installationTrust(join(dir, "trust/runtime"));
  await initializeCommunity(url, { ...owner, name: "Owner", workspace: "Studio" });
  const app = await NestFactory.create<NestExpressApplication>(
    CommunityApplication.forRoot({
      url,
      panelOrigin: origins.panel,
      trust,
      apiOrigin: origins.api,
      store,
      storeClient,
    }),
    { logger: false, abortOnError: false },
  );
  try {
    configureApp(app, app.get(ConfigService), { isProd: true });
    await app.listen(origins.port, "127.0.0.1");
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}

export async function withCommunity(
  check: (app: NestExpressApplication) => Promise<void>,
  origins = defaults,
  store?: StoreSource,
  storeClient?: StoreClient,
) {
  const address = process.env.COMMUNITY_TEST_SERVER;
  if (!address) throw new Error("Set COMMUNITY_TEST_SERVER to a local Postgres address");
  const server = new URL(address);
  if (server.hostname !== "127.0.0.1" || server.search || server.hash) throw new Error("Use local Postgres");
  const settings = ["JWT_PRIVATE_KEY_FILE", "JWT_PUBLIC_KEY_FILE", "COMMUNITY_REPORTING", "LOG_LEVEL"];
  const previous = new Map(settings.map((key) => [key, process.env[key]]));
  const admin = new SQL(server.href);
  const name = "community_test_" + randomBytes(8).toString("hex");
  const dir = await mkdtemp(join(tmpdir(), "community-test-"));
  try {
    await admin.unsafe("CREATE DATABASE " + name);
    try {
      server.pathname = "/" + name;
      const app = await start(server.href, dir, origins, store, storeClient);
      try {
        await check(app);
      } finally {
        await app.close();
      }
    } finally {
      await admin.unsafe("DROP DATABASE " + name + " WITH (FORCE)");
    }
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await admin.close();
    await rm(dir, { recursive: true, force: true });
  }
}
