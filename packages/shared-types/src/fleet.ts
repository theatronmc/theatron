/**
 * Where a server is in its life, healthiest first:
 *
 *   online   an open link session with a live heartbeat
 *   recent   not online, seen within the last {@link RECENT_SERVER_DAYS} days
 *   silent   not online, last seen longer ago
 *   never    created in Theatron, the plugin never linked
 *
 * The first three are "connected": the plugin linked at least once.
 */
export const SERVER_STATES = ["online", "recent", "silent", "never"] as const;
export type ServerState = (typeof SERVER_STATES)[number];

/** A server not online and not seen for longer than this is silent. */
export const RECENT_SERVER_DAYS = 7;

export function isConnectedServerState(state: ServerState): boolean {
  return state !== "never";
}

export interface FleetOverview {
  /** Non-deleted servers. */
  created: number;
  /** online + recent + silent: every server that has ever linked. */
  connected: number;
  online: number;
  /** Not online, last seen within {@link RECENT_SERVER_DAYS} days. */
  recent: number;
  /** Not online, last seen longer ago. */
  silent: number;
  never: number;
  /** Servers whose first link session falls in the reporting window. */
  newConnectedInWindow: number;
  /** The last 30 days, Europe/Rome; `connected` is the cumulative count of servers first linked by that day's end. */
  connectedSeries: Array<{ day: string; connected: number }>;
}

export interface ActivationOverview {
  /** Active tenants today. */
  tenants: number;
  withServer: number;
  connected: number;
  onlineLast7Days: number;
}

/** A to-do list that shows at most a page of names but always the real total. */
export interface AttentionList<T> {
  total: number;
  items: T[];
}

export interface FleetAttention {
  /** Active tenants created more than 48 hours ago with no connected server. */
  neverConnected: AttentionList<{ tenantId: string; tenantName: string }>;
  silentServers: AttentionList<{ serverId: string; serverName: string; tenantName: string }>;
}

export interface TenantFleet {
  tenantId: string;
  /** In creation order. */
  servers: Array<{ id: string; name: string; state: ServerState }>;
  connected: number;
  online: number;
  /** The newest `last_seen_at` of the tenant's servers. */
  lastActivityAt: string | null;
  /** The oldest plugin version among its connected servers. */
  pluginVersion: string | null;
  pluginOutdated: boolean;
}
