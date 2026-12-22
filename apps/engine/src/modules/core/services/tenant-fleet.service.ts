import { Injectable } from "@nestjs/common";
import { TenantFleetRepository } from "engine/modules/core/database/repositories/tenant-fleet.repository.ts";
import { PluginReleaseRepository } from "engine/modules/core/database/repositories/plugin-release.repository.ts";
import { isConnectedServerState, type TenantFleet } from "@apeyron-engineering/shared-types";

@Injectable()
export class TenantFleetService {
  constructor(
    private readonly fleet: TenantFleetRepository,
    private readonly pluginReleases: PluginReleaseRepository,
  ) {}

  /** Per-tenant fleet summary for the admin directory; ids that match no tenant are omitted. */
  async forTenants(tenantIds: string[]): Promise<TenantFleet[]> {
    const ids = [...new Set(tenantIds)];
    const [existing, servers, oldestVersions] = await Promise.all([
      this.fleet.existing(ids),
      this.fleet.servers(ids),
      this.fleet.oldestPluginVersions(ids),
    ]);
    const outdated = await this.pluginReleases.outdatedServerIds(servers.map((server) => server.id));
    const serversByTenant = Map.groupBy(servers, (server) => server.tenantId);

    return ids
      .filter((id) => existing.has(id))
      .map((tenantId) => {
        const own = serversByTenant.get(tenantId) ?? [];
        const connected = own.filter((server) => isConnectedServerState(server.state));
        const lastSeen = own.reduce<Date | null>(
          (latest, server) =>
            server.lastSeenAt && (!latest || server.lastSeenAt > latest) ? server.lastSeenAt : latest,
          null,
        );
        return {
          tenantId,
          servers: own.map((server) => ({ id: server.id, name: server.name, state: server.state })),
          connected: connected.length,
          online: own.filter((server) => server.state === "online").length,
          lastActivityAt: lastSeen?.toISOString() ?? null,
          pluginVersion: oldestVersions.get(tenantId) ?? null,
          pluginOutdated: own.some((server) => outdated.has(server.id)),
        };
      });
  }
}
