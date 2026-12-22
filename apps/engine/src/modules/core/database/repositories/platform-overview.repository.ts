import { Injectable } from "@nestjs/common";
import { EntityManager } from "typeorm";
import type { FleetAttention } from "@apeyron-engineering/shared-types";
import type {
  GrowthBucket,
  ReportingWindow,
  SharedOverview,
} from "engine/modules/core/platform-overview/platform-overview.types.ts";
import {
  ATTENTION_LIMIT,
  attentionList,
  comparison,
  count,
  type AggregateRow,
} from "engine/modules/core/platform-overview/aggregates.ts";
import type { PlatformOverview } from "engine/modules/core/ports/platform-overview.ts";
import { FIRST_SERVER_LINK, SERVER_FLEET_STATES } from "./server-fleet-state.sql.ts";

const NEVER_CONNECTED_AFTER_HOURS = 48;

@Injectable()
export class PlatformOverviewRepository implements PlatformOverview {
  constructor(private readonly manager: EntityManager) {}

  async shared(window: ReportingWindow): Promise<SharedOverview> {
    const parameters = [window.start, window.endExclusive, window.previousStart];
    const [totalsRows, growthRows, adoptionRows, fleetRows, seriesRows, activationRows] = await Promise.all([
      this.manager.query<AggregateRow[]>(
        `
        SELECT
          COUNT(*) FILTER (WHERE tenant.active)::int AS "activeTenants",
          COUNT(*) FILTER (WHERE NOT tenant.active)::int AS "suspendedTenants",
          COUNT(*)::int AS "totalTenants",
          COUNT(*) FILTER (WHERE tenant.created_at >= $1 AND tenant.created_at < $2)::int AS "newTenants",
          COUNT(*) FILTER (WHERE tenant.created_at >= $3 AND tenant.created_at < $1)::int AS "previousTenants",
          (SELECT COUNT(*)::int FROM servers WHERE deleted_at IS NULL) AS "totalServers",
          (SELECT COUNT(*)::int FROM servers WHERE deleted_at IS NULL AND active) AS "activeServers",
          (SELECT COUNT(*)::int FROM servers WHERE deleted_at IS NULL AND NOT active) AS "deactivatedServers",
          (SELECT COUNT(*)::int FROM servers WHERE deleted_at IS NULL AND created_at >= $1 AND created_at < $2) AS "newServers",
          (SELECT COUNT(*)::int FROM servers WHERE deleted_at IS NULL AND created_at >= $3 AND created_at < $1) AS "previousServers"
        FROM tenants tenant
      `,
        parameters,
      ),
      this.manager.query<AggregateRow[]>(
        `
        WITH buckets AS (
          SELECT generate_series(
            date_trunc($3, $1::timestamptz AT TIME ZONE 'Europe/Rome'),
            date_trunc($3, ($2::timestamptz - interval '1 microsecond') AT TIME ZONE 'Europe/Rome'),
            CASE WHEN $3 = 'day' THEN interval '1 day' ELSE interval '1 week' END
          ) AS bucket
        ), tenant_counts AS (
          SELECT date_trunc($3, created_at AT TIME ZONE 'Europe/Rome') AS bucket, COUNT(*)::int AS count
          FROM tenants WHERE created_at >= $1 AND created_at < $2 GROUP BY 1
        ), server_counts AS (
          SELECT date_trunc($3, created_at AT TIME ZONE 'Europe/Rome') AS bucket, COUNT(*)::int AS count
          FROM servers
          WHERE deleted_at IS NULL AND created_at >= $1 AND created_at < $2
          GROUP BY 1
        )
        SELECT to_char(buckets.bucket, 'YYYY-MM-DD') AS bucket,
               COALESCE(tenant_counts.count, 0)::int AS tenants,
               COALESCE(server_counts.count, 0)::int AS servers
        FROM buckets
        LEFT JOIN tenant_counts USING (bucket)
        LEFT JOIN server_counts USING (bucket)
        ORDER BY buckets.bucket
      `,
        [window.start, window.endExclusive, window.granularity],
      ),
      this.manager.query<AggregateRow[]>(
        `
        WITH cohort AS (
          SELECT tenant.id,
                 EXISTS (SELECT 1 FROM servers server WHERE server.tenant_id = tenant.id AND server.deleted_at IS NULL) AS has_server,
                 EXISTS (SELECT 1 FROM servers server WHERE server.tenant_id = tenant.id AND server.deleted_at IS NULL AND server.last_seen_at IS NOT NULL) AS linked
          FROM tenants tenant
          WHERE tenant.created_at >= $1 AND tenant.created_at < $2
        )
        SELECT
          (SELECT COUNT(*)::int FROM cohort) AS "cohortTenants",
          (SELECT COUNT(*)::int FROM cohort WHERE has_server) AS "cohortWithServer",
          (SELECT COUNT(*)::int FROM cohort WHERE linked) AS "cohortLinked"
      `,
        parameters.slice(0, 2),
      ),
      this.manager.query<AggregateRow[]>(
        `
        WITH fleet AS (${SERVER_FLEET_STATES}), first_link AS (${FIRST_SERVER_LINK})
        SELECT
          COUNT(*)::int AS created,
          COUNT(*) FILTER (WHERE state = 'online')::int AS online,
          COUNT(*) FILTER (WHERE state = 'recent')::int AS recent,
          COUNT(*) FILTER (WHERE state = 'silent')::int AS silent,
          COUNT(*) FILTER (WHERE state = 'never')::int AS never,
          (SELECT COUNT(*)::int FROM first_link WHERE first_at >= $1 AND first_at < $2) AS "newConnected"
        FROM fleet
      `,
        parameters.slice(0, 2),
      ),
      this.manager.query<AggregateRow[]>(`
        WITH first_link AS (${FIRST_SERVER_LINK}), days AS (
          SELECT (now() AT TIME ZONE 'Europe/Rome')::date - (29 - step) AS day
          FROM generate_series(0, 29) AS step
        )
        SELECT to_char(days.day, 'YYYY-MM-DD') AS day,
               (SELECT COUNT(*)::int FROM first_link
                WHERE first_at < ((days.day + 1)::timestamp AT TIME ZONE 'Europe/Rome')) AS connected
        FROM days
        ORDER BY days.day
      `),
      this.manager.query<AggregateRow[]>(`
        WITH fleet AS (${SERVER_FLEET_STATES}), per_tenant AS (
          SELECT tenant.id,
                 COUNT(fleet.id) AS servers,
                 COUNT(fleet.id) FILTER (WHERE fleet.state <> 'never') AS connected,
                 COUNT(fleet.id) FILTER (WHERE fleet.state IN ('online', 'recent')) AS live
          FROM tenants tenant
          LEFT JOIN fleet ON fleet.tenant_id = tenant.id
          WHERE tenant.active
          GROUP BY tenant.id
        )
        SELECT COUNT(*)::int AS tenants,
               COUNT(*) FILTER (WHERE servers > 0)::int AS "withServer",
               COUNT(*) FILTER (WHERE connected > 0)::int AS connected,
               COUNT(*) FILTER (WHERE live > 0)::int AS "onlineLast7Days"
        FROM per_tenant
      `),
    ]);

    const totals = totalsRows[0] ?? {};
    const fleet = fleetRows[0] ?? {};
    const activation = activationRows[0] ?? {};
    const online = count(fleet.online);
    const recentServers = count(fleet.recent);
    const silent = count(fleet.silent);
    const adoption = adoptionRows[0] ?? {};
    const cohortTenants = count(adoption.cohortTenants);
    const withServer = count(adoption.cohortWithServer);
    const linked = count(adoption.cohortLinked);
    const newTenants = count(totals.newTenants);
    const newServers = count(totals.newServers);

    return {
      tenants: {
        active: count(totals.activeTenants),
        suspended: count(totals.suspendedTenants),
        total: count(totals.totalTenants),
        newInWindow: newTenants,
      },
      servers: {
        active: count(totals.activeServers),
        deactivated: count(totals.deactivatedServers),
        total: count(totals.totalServers),
        newInWindow: newServers,
      },
      comparisons: {
        tenants: comparison(newTenants, count(totals.previousTenants)),
        servers: comparison(newServers, count(totals.previousServers)),
      },
      growth: growthRows.map((row): GrowthBucket => ({
        bucket: String(row.bucket),
        tenants: count(row.tenants),
        servers: count(row.servers),
      })),
      fleet: {
        created: count(fleet.created),
        connected: online + recentServers + silent,
        online,
        recent: recentServers,
        silent,
        never: count(fleet.never),
        newConnectedInWindow: count(fleet.newConnected),
        connectedSeries: seriesRows.map((row) => ({ day: String(row.day), connected: count(row.connected) })),
      },
      activation: {
        tenants: count(activation.tenants),
        withServer: count(activation.withServer),
        connected: count(activation.connected),
        onlineLast7Days: count(activation.onlineLast7Days),
      },
      cohort: {
        tenants: cohortTenants,
        withServer,
        linked,
        withServerRate: cohortTenants === 0 ? null : (withServer / cohortTenants) * 100,
        linkedRate: cohortTenants === 0 ? null : (linked / cohortTenants) * 100,
      },
    };
  }

  async attention(): Promise<FleetAttention> {
    const [neverConnectedRows, silentRows] = await Promise.all([
      this.manager.query<AggregateRow[]>(`
        WITH fleet AS (${SERVER_FLEET_STATES})
        SELECT tenant.id AS "tenantId", tenant.name AS "tenantName", COUNT(*) OVER ()::int AS total
        FROM tenants tenant
        WHERE tenant.active
          AND tenant.created_at < now() - interval '${NEVER_CONNECTED_AFTER_HOURS} hours'
          AND NOT EXISTS (SELECT 1 FROM fleet WHERE fleet.tenant_id = tenant.id AND fleet.state <> 'never')
        ORDER BY tenant.created_at, tenant.id
        LIMIT ${ATTENTION_LIMIT}
      `),
      this.manager.query<AggregateRow[]>(`
        WITH fleet AS (${SERVER_FLEET_STATES})
        SELECT fleet.id AS "serverId", fleet.name AS "serverName", tenant.name AS "tenantName", COUNT(*) OVER ()::int AS total
        FROM fleet
        INNER JOIN tenants tenant ON tenant.id = fleet.tenant_id AND tenant.active
        WHERE fleet.state = 'silent' AND fleet.active
        ORDER BY fleet.last_seen_at DESC, fleet.id
        LIMIT ${ATTENTION_LIMIT}
      `),
    ]);
    return {
      neverConnected: attentionList(neverConnectedRows, (row) => ({
        tenantId: String(row.tenantId),
        tenantName: String(row.tenantName),
      })),
      silentServers: attentionList(silentRows, (row) => ({
        serverId: String(row.serverId),
        serverName: String(row.serverName),
        tenantName: String(row.tenantName),
      })),
    };
  }
}
