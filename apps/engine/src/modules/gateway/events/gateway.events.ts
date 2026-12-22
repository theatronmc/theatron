import type {
  BedrockRuntimeStatus,
  DiagnosticsChangeResult,
  PermissionProviderStatusReport,
  StoryVariablesResetOutcome,
} from "@apeyron-engineering/shared-types";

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

export const GATEWAY_DIAGNOSTICS_CHANGE_RESULT = "gateway.diagnostics.change_result";

export interface GatewayDiagnosticsChangeResultEvent {
  tenantId: string;
  serverId: string;
  result: DiagnosticsChangeResult;
}

export const GATEWAY_SERVER_DISCONNECTED = "gateway.server.disconnected";

export interface GatewayServerDisconnectedEvent {
  tenantId: string;
  serverId: string;
}

export const GATEWAY_SERVER_LINKED = "gateway.server.linked";

export interface GatewayServerLinkedEvent {
  tenantId: string;
  serverId: string;
  installationId: string;
}

export const GATEWAY_BEDROCK_STATUS_REPORTED = "gateway.bedrock.status_reported";

export interface GatewayBedrockStatusReportedEvent {
  tenantId: string;
  serverId: string;
  status: BedrockRuntimeStatus;
}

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
