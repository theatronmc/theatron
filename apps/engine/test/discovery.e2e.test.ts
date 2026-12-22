import { expect, test } from "bun:test";
import { DataSource } from "typeorm";
import { GATEWAY_PROTOCOL_VERSION } from "@apeyron-engineering/shared-types";
import { PluginReleaseService } from "../src/CORE_MODULE/services/plugin-release.service.ts";
import { DeploymentTrust } from "../src/GATEWAY_MODULE/ports/deployment-trust.ts";
import { withCommunity } from "./community.ts";

async function seedCatalog(db: DataSource) {
  await db.query(
    `
    WITH builds AS (
      INSERT INTO plugin_releases (version, channel, min_protocol, max_protocol, released_at)
      SELECT version, CASE WHEN version = '2.0.0' THEN 'beta' ELSE 'release' END,
             CASE WHEN version = '3.0.0' THEN $1::int + 1 ELSE 1 END, $1::int + 1, now()
      FROM unnest(ARRAY['1.9.0','1.10.0','2.0.0','3.0.0','4.0.0','5.0.0']) AS version
      RETURNING id, version
    )
    INSERT INTO plugin_release_targets (
      release_id, target, minecraft_version, required_java_version, paper_api_coordinate,
      paper_build, paper_server_sha256, source_commit, jvm_source_sha256, kernel_key,
      kernel_sha256, kernel_size, certification_kind, withdrawn_at
    )
    SELECT id, 'paper-1.21.4', '1.21.4', 21, 'paper-api', '232', repeat('a',64),
           repeat('b',40), repeat('c',64), 'plugin.jar', repeat('d',64), 100,
           CASE WHEN version = '4.0.0' THEN 'legacy-declared' ELSE 'verified' END,
           CASE WHEN version = '5.0.0' THEN now() END
    FROM builds
  `,
    [GATEWAY_PROTOCOL_VERSION],
  );
}

test("discovery uses configured origins and advertises the latest compatible verified release", () =>
  withCommunity(async (app) => {
    const url = (await app.getUrl()) + "/.well-known/theatron-instance";
    const response = await fetch(url, { headers: { "x-forwarded-host": "unexpected.example.test" } });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const document = await response.json();
    const { certificate } = await app.get(DeploymentTrust).currentSigningKeys();
    expect(document).toEqual({
      schemaVersion: "instance-discovery.v1",
      instanceId: expect.stringMatching(/^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/),
      panelOrigin: "https://panel.example.test",
      apiOrigin: "https://api.example.test",
      launcherProtocol: { current: 1, minimum: 1 },
      plugin: { targets: [] },
      trust: { rootFingerprint: certificate.issuerKeyId },
      capabilities: { onlineSharing: null },
    });
    await seedCatalog(app.get(DataSource));
    expect(await (await fetch(url)).json()).toEqual({
      ...document,
      plugin: { targets: [{ minecraftVersion: "1.21.4", pluginVersion: "1.10.0" }] },
    });
    const downloads = await app.get(PluginReleaseService).listDownloads();
    expect(downloads.find((row) => row.version === "4.0.0")?.certificationKind).toBe("legacy-declared");
  }));
