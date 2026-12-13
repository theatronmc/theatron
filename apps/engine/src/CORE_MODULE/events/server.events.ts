/**
 * Domain events about a server's reachability (ADR-0035). Emitted by CORE, consumed by GATEWAY
 * — which may import CORE, never the reverse (`eslint.config.mjs`: `GATEWAY: ["CORE", …]`), the
 * same producer-defines-the-event direction as `npc.events`. CORE states a fact about its own
 * domain — "this server is no longer reachable" — and does not know a socket exists; GATEWAY
 * decides that fact means dropping a link. Delete GATEWAY tomorrow and CORE still compiles.
 *
 * The payload is self-sufficient (a listener never re-reads the row) for the reasons `npc.events`
 * spells out: the emit may become `emitAsync`/queued and lose the tenant frame, and the row may
 * already be gone (this fires on soft-delete too).
 */

/**
 * A server became UNREACHABLE — deactivated (a manual suspend, or trimmed to a plan's active
 * cap on downgrade) or soft-removed. The gateway force-closes its live link so an over-cap or
 * suspended server does not keep serving until its plugin happens to disconnect.
 */
export const SERVER_DEACTIVATED = "core.server.deactivated";

export interface ServerDeactivatedEvent {
  tenantId: string;
  serverId: string;
}
