import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { CommunityApplication } from "engine/community/application.ts";
import { communityEnvironment } from "engine/community/environment.ts";
import { installationTrust } from "engine/community/trust.ts";
import { ExtensionCatalogService, ExtensionInstallationService, PLATFORM_ACTOR_ID } from "engine/modules/extension";
import { TenantContextService } from "engine/modules/tenancy";
import { plugins, target } from "repo/scripts/paper-inputs.ts";

const env = communityEnvironment(process.env);
const storageEndpoint = process.env.S3_ENDPOINT;
if (
  env.NODE_ENV !== "development" ||
  new URL(env.COMMUNITY_DATABASE_URI).hostname !== "127.0.0.1" ||
  !storageEndpoint ||
  new URL(storageEndpoint).hostname !== "127.0.0.1"
) {
  throw new Error("Use the local workspace started with bun run dev:packs.");
}
const identity = z.object({ tenantId: z.uuid(), serverId: z.uuid() });
const { tenantId, serverId } = identity.parse(
  JSON.parse(readFileSync(resolve(plugins, "Theatron/installation.json"), "utf8")),
);

async function install(catalog: ExtensionCatalogService, installations: ExtensionInstallationService) {
  const { desired } = await installations.get(serverId);
  const names = ["gameplay", "player", "text", "logic"];
  const roots = new Set(desired?.lock.roots);
  for (const pin of desired?.lock.releases ?? []) {
    if (names.some((name) => pin.extensionId === "theatron:" + name)) roots.delete(pin.releaseId);
  }
  for (const name of names) {
    const file = resolve(
      "../plugin/build/targets",
      target,
      "projects/extensions",
      name,
      "libs",
      "theatron-" + name + "-" + target,
    );
    const release = JSON.parse(readFileSync(file + ".release.json", "utf8"));
    if (release.target !== target || release.extension.id !== "theatron:" + name)
      throw new Error("Unexpected release for " + name);
    const row = await catalog.admit({
      title: name,
      description: "Local Studio development",
      release,
      bytes: readFileSync(file + ".jar"),
    });
    roots.add(row.id);
  }
  await installations.writeLock(serverId, desired?.generation ?? 0, [...roots], PLATFORM_ACTOR_ID);
}

const trust = await installationTrust(env.COMMUNITY_TRUST_DIR);
const app = await NestFactory.create(
  CommunityApplication.forRoot({ url: env.COMMUNITY_DATABASE_URI, panelOrigin: env.COMMUNITY_PANEL_ORIGIN, trust }),
  {
    logger: ["error"],
    abortOnError: false,
  },
);
try {
  await app
    .get(TenantContextService)
    .runAs(tenantId, undefined, () => install(app.get(ExtensionCatalogService), app.get(ExtensionInstallationService)));
  console.log("Flow extensions selected. Restart Paper to load them.");
} finally {
  await app.close();
}
