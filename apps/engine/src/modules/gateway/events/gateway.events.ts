import type {
  BedrockRuntimeStatus,
  DiagnosticsChangeResult,
  PermissionProviderStatusReport,
  StoryVariablesResetOutcome,
} from "@apeyron-engineering/shared-types";

/**
 * Domain events the link gateway announces about its own domain — facts about the socket a
 * plugin holds, emitted for whoever cares.
 *
 * ## Why events and not a call into INTENT
 *
 * The append-only intents ledger lives in `modules/intent`, and the settle-on-ack /
 * fail-on-disconnect logic must reach it. GATEWAY calling INTENT would be the wrong edge:
 * `eslint.config.mjs` lists `GATEWAY: ["CORE", "TENANCY", "MINECRAFT"]` and INTENT is not on
 * it — a server's link exists whether or not any control plane is listening, exactly as CORE's
 * `npc.events` explains for the NPC case. So GATEWAY states a fact (*a plugin reported a
 * moderation result*, *a server's link closed*) and INTENT, which is allowed to import GATEWAY,
 * decides what it means for the ledger. Delete INTENT tomorrow and GATEWAY still compiles.
 *
 * ## Why the payload carries the tenant
 *
 * The listener runs with NO request behind it — a socket callback has no ambient tenant frame —
 * so it must open its own with `runAs(tenantId, …)` before touching a tenant-scoped repository.
 * The tenant is on the event because only the gateway (which authenticated the socket) knows it;
 * a listener that re-derived it would be doing a scoped read with no scope. Same self-sufficiency
 * rule as `npc.events`.
 */

/** A plugin reported the outcome of one moderation intent (`player.moderate.result`). */
export const GATEWAY_MODERATE_RESULT = "gateway.moderate.result";

export interface GatewayModerateResultEvent {
  tenantId: string;
  serverId: string;
  intentId: string;
  ok: boolean;
  error?: string;
  outcome?: string | StoryVariablesResetOutcome;
  from?: string;
  to?: string;
}

/**
 * A Diagnostics Module reported the outcome of one approved Server File Change Intent
 * (`diagnostics.change.result`, ADR-0130). Carries no file content.
 */
export const GATEWAY_DIAGNOSTICS_CHANGE_RESULT = "gateway.diagnostics.change_result";

export interface GatewayDiagnosticsChangeResultEvent {
  tenantId: string;
  serverId: string;
  result: DiagnosticsChangeResult;
}

/**
 * A server's link CLOSED (the active one, not a superseded socket). Consumed to settle any
 * still-in-flight (`dispatched`, unacked) intent for that server as `failed` rather than
 * leaving it hanging (sprint 13 DoD: an offline/disconnected target reaches a terminal state).
 */
export const GATEWAY_SERVER_DISCONNECTED = "gateway.server.disconnected";

export interface GatewayServerDisconnectedEvent {
  tenantId: string;
  serverId: string;
}

/**
 * Emitted after every durable link, including reconnects. Listeners must be idempotent.
 */
export const GATEWAY_SERVER_LINKED = "gateway.server.linked";

export interface GatewayServerLinkedEvent {
  tenantId: string;
  serverId: string;
  installationId: string;
}

/**
 * A `link.hello` or `link.heartbeat` carried the `bedrock` module's status (ADR-0147 §5). The
 * listener turns it into Set evidence for automatic rollback; the socket path never waits on it.
 */
export const GATEWAY_BEDROCK_STATUS_REPORTED = "gateway.bedrock.status_reported";

export interface GatewayBedrockStatusReportedEvent {
  tenantId: string;
  serverId: string;
  status: BedrockRuntimeStatus;
}

/**
 * A server's durable session is open and `link.ready` has NOT been sent yet. Emitted with
 * `emitAsync` and awaited (bounded, fail-silent) so a listener can settle desired state the
 * runtime reads right after `link.ready` — pre-launch, the first-party extension installation
 * (ADR-0114). Fires on every connect and reconnect outside local development: listeners must be
 * idempotent and must not throw.
 */
export const GATEWAY_SERVER_LINK_OPENING = "gateway.server.link_opening";

export interface GatewayServerLinkOpeningEvent {
  tenantId: string;
  serverId: string;
}

export const GATEWAY_PERMISSION_PROVIDER_STATUS = "gateway.permission.provider_status";

export interface GatewayPermissionProviderStatusEvent {
  tenantId: string;
  serverId: string;
  status: PermissionProviderStatusReport;
}

export const GATEWAY_DEPLOYMENT_APPLIED = "gateway.deployment.applied";
export interface GatewayDeploymentAppliedEvent {
  tenantId: string;
  serverId: string;
  deliveryId: string;
}
export const GATEWAY_DEPLOYMENT_FAILED = "gateway.deployment.failed";
export interface GatewayDeploymentFailedEvent {
  tenantId: string;
  serverId: string;
  deliveryId: string;
  reasonCode?: string;
}

export const GATEWAY_PERMISSION_SNAPSHOT_STRUCTURAL = "gateway.permission.snapshot.structural";
export const GATEWAY_PERMISSION_SNAPSHOT_USERS = "gateway.permission.snapshot.users";
export const GATEWAY_PERMISSION_SNAPSHOT_FAILED = "gateway.permission.snapshot.failed";
export interface GatewayPermissionSnapshotStructuralEvent {
  tenantId: string;
  serverId: string;
  jobId: string;
  fingerprint: string;
  totalUsers: number;
  state: Record<string, unknown>;
}
export interface GatewayPermissionSnapshotUsersEvent {
  tenantId: string;
  serverId: string;
  jobId: string;
  cursor: string | null;
  nextCursor: string | null;
  totalUsers: number;
  complete: boolean;
  users: Array<Record<string, unknown>>;
}
export interface GatewayPermissionSnapshotFailedEvent {
  tenantId: string;
  serverId: string;
  jobId: string;
  reason: string;
}
export const GATEWAY_PERMISSION_CATALOG = "gateway.permission.catalog";
export interface GatewayPermissionCatalogEvent {
  tenantId: string;
  serverId: string;
  nonExhaustive: true;
  items: Array<Record<string, unknown>>;
}
export const GATEWAY_PERMISSION_CATALOG_MANIFEST = "gateway.permission.catalog.manifest";
export interface GatewayPermissionCatalogManifestEvent {
  tenantId: string;
  serverId: string;
  requestId: string;
  syncId: string;
  revision: string;
  totalItems: number;
  nonExhaustive: true;
}
export const GATEWAY_PERMISSION_CATALOG_PAGE = "gateway.permission.catalog.page";
export interface GatewayPermissionCatalogPageEvent {
  tenantId: string;
  serverId: string;
  syncId: string;
  revision: string;
  pageIndex: number;
  items: Array<Record<string, unknown>>;
}
