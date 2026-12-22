import { HEARTBEAT_DEADLINE_MS, RECENT_SERVER_DAYS } from "@apeyron-engineering/shared-types";

/**
 * Every non-deleted server with its fleet state: `online` is an open link session with a live
 * heartbeat (the same deadline the gateway applies), the rest split on `last_seen_at`.
 * Used as `WITH fleet AS (...)` by the overview and the tenant directory so both read one definition.
 */
export const SERVER_FLEET_STATES = `
  SELECT server.id,
         server.tenant_id,
         server.name,
         server.active,
         server.created_at,
         server.last_seen_at,
         server.plugin_version,
         CASE
           WHEN EXISTS (
             SELECT 1 FROM server_sessions link
             WHERE link.server_id = server.id
               AND link.disconnected_at IS NULL
               AND link.last_heartbeat_at > clock_timestamp() - interval '${HEARTBEAT_DEADLINE_MS} milliseconds'
           ) THEN 'online'
           WHEN server.last_seen_at IS NULL THEN 'never'
           WHEN server.last_seen_at >= now() - interval '${RECENT_SERVER_DAYS} days' THEN 'recent'
           ELSE 'silent'
         END AS state
  FROM servers server
  WHERE server.deleted_at IS NULL
`;

/**
 * The moment each non-deleted server first linked. Used as `WITH first_link AS (...)`:
 * `server_id`, `first_at`.
 */
export const FIRST_SERVER_LINK = `
  SELECT link.server_id, MIN(link.connected_at) AS first_at
  FROM server_sessions link
  INNER JOIN servers server ON server.id = link.server_id AND server.deleted_at IS NULL
  GROUP BY link.server_id
`;
