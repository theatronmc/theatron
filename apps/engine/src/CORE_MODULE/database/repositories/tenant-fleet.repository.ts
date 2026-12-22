import { Injectable } from "@nestjs/common";
import { EntityManager } from "typeorm";
import type { ServerState } from "@apeyron-engineering/shared-types";
import { SERVER_FLEET_STATES } from "./server-fleet-state.sql.ts";

export interface TenantFleetServerRow {
  id: string;
  tenantId: string;
  name: string;
  state: ServerState;
  lastSeenAt: Date | null;
}

@Injectable()
export class TenantFleetRepository {
  constructor(private readonly manager: EntityManager) {}

  /** The subset of `tenantIds` that exist — unknown ids are simply absent from the directory. */
  async existing(tenantIds: string[]): Promise<Set<string>> {
    const rows = await this.manager.query<Array<{ id: string }>>("SELECT id FROM tenants WHERE id = ANY($1::uuid[])", [
      tenantIds,
    ]);
    return new Set(rows.map((row) => row.id));
  }

  /** Servers of the given tenants in creation order. */
  servers(tenantIds: string[]): Promise<TenantFleetServerRow[]> {
    return this.manager.query<TenantFleetServerRow[]>(
      `
      WITH fleet AS (${SERVER_FLEET_STATES})
      SELECT fleet.id,
             fleet.tenant_id AS "tenantId",
             fleet.name,
             fleet.state,
             fleet.last_seen_at AS "lastSeenAt"
      FROM fleet
      WHERE fleet.tenant_id = ANY($1::uuid[])
      ORDER BY fleet.created_at, fleet.id
    `,
      [tenantIds],
    );
  }

  /**
   * Each tenant's oldest plugin build among its connected servers, in `theatron_semver_key` order —
   * the ordering the fleet's outdated rule uses. Builds that are not valid semver sort last.
   * A tenant with no connected build is absent.
   */
  async oldestPluginVersions(tenantIds: string[]): Promise<Map<string, string>> {
    const rows = await this.manager.query<Array<{ tenantId: string; version: string }>>(
      `
      WITH fleet AS (${SERVER_FLEET_STATES})
      SELECT DISTINCT ON (fleet.tenant_id) fleet.tenant_id AS "tenantId", fleet.plugin_version AS version
      FROM fleet
      WHERE fleet.tenant_id = ANY($1::uuid[])
        AND fleet.state <> 'never'
        AND fleet.plugin_version IS NOT NULL
      ORDER BY fleet.tenant_id, theatron_semver_key(fleet.plugin_version) ASC NULLS LAST, fleet.plugin_version
    `,
      [tenantIds],
    );
    return new Map(rows.map((row) => [row.tenantId, row.version]));
  }
}
